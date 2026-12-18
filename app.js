"use strict";
/* Booked — simple booking app. Plain JS.
   Bookings sync through a Google Sheets backend (Apps Script) when
   API_URL is set; otherwise everything stays in localStorage.
   Public clients only see busy slots + public settings. Owner views
   need the owner token (set in Apps Script, entered once here).
   All times are America/Toronto ("Eastern"). See README.md. */
const API_URL = "https://script.google.com/macros/s/AKfycbyMragTjUcuP8aCXVloFOiKZMpoTYUjpbid1e5Vkcez1bhDWkWgToRPvMMQfHWZDTsR/exec"; // PASTE YOUR APPS SCRIPT WEB APP URL HERE
const KEY = "booked-v1";
const OWNER_TOKEN_KEY = "booked-owner-token";
const TZ = "America/Toronto";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const DEFAULTS = {
  settings: {
    businessName: "Booked",
    tagline: "Book in under a minute",
    timezone: TZ,
    slotMinutes: 30,
    bufferMinutes: 0,
    daysOff: [],
    hours: {
      0: null,
      1: { open: "09:00", close: "17:00" },
      2: { open: "09:00", close: "17:00" },
      3: { open: "09:00", close: "17:00" },
      4: { open: "09:00", close: "17:00" },
      5: { open: "09:00", close: "17:00" },
      6: null
    },
    leadTimeHours: 2,
    bookingWindowDays: 60,
    autoConfirm: false,
    cancelCutoffHours: 24,
    policyText: "Please give at least 24 hours notice to cancel or reschedule.",
    ownerEmail: "",
    calendarId: ""
  },
  services: [
    { id: "svc1", name: "Quick visit", duration: 30, price: 40 },
    { id: "svc2", name: "Standard appointment", duration: 60, price: 75 },
    { id: "svc3", name: "Full session", duration: 90, price: 110 }
  ],
  bookings: []
};

let db = load();
let sel = { service: null, date: null, time: null };
let weekOffset = 0;
let bookingFilter = "today";
let busySlots = [];        // public taken slots from the sheet
let ownerMode = !!localStorage.getItem(OWNER_TOKEN_KEY);
let managed = null;        // booking found via Manage booking
let posting = false;

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const out = structuredClone(DEFAULTS);
      out.settings = Object.assign(out.settings, parsed.settings || {});
      if (Array.isArray(parsed.services) && parsed.services.length) out.services = parsed.services;
      if (Array.isArray(parsed.bookings)) out.bookings = parsed.bookings;
      return out;
    }
  } catch (e) { /* fall through */ }
  return structuredClone(DEFAULTS);
}
function save() {
  const data = API_URL
    ? { settings: db.settings, services: db.services, bookings: [] }
    : db;
  localStorage.setItem(KEY, JSON.stringify(data));
}

/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Number(n || 0).toFixed(2).replace(/\.00$/, "");
const pad = (n) => String(n).padStart(2, "0");
const toMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + (m || 0); };
const toTime = (min) => pad(Math.floor(min / 60)) + ":" + pad(min % 60);
function fmtTime(t) {
  const mins = toMin(t);
  let h = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return h + ":" + pad(m) + " " + ampm;
}
const fmtTimeET = (t) => fmtTime(t) + " Eastern";
function fmtDate(isoStr) {
  const [y, m, d] = isoStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-CA",
    { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });
}
function addDaysIso(isoStr, days) {
  const [y, m, d] = isoStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12));
  return dt.getUTCFullYear() + "-" + pad(dt.getUTCMonth() + 1) + "-" + pad(dt.getUTCDate());
}
function dowOf(isoStr) {
  const [y, m, d] = isoStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}
function dayDiff(fromIso, toIso) {
  const utc = (s) => { const p = s.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); };
  return Math.round((utc(toIso) - utc(fromIso)) / 86400000);
}
/* Current date/time in Toronto, regardless of the device timezone. */
function nowToronto() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const get = (t) => parts.find(p => p.type === t).value;
  return {
    date: get("year") + "-" + get("month") + "-" + get("day"),
    minutes: Number(get("hour")) * 60 + Number(get("minute"))
  };
}
const todayIso = () => nowToronto().date;
function hoursUntil(date, time) {
  const now = nowToronto();
  return dayDiff(now.date, date) * 24 + (toMin(time) - now.minutes) / 60;
}
let toastTimer = null;
function toast(msg, retryFn) {
  const t = $("#toast");
  t.innerHTML = esc(msg) + (retryFn
    ? ' <button class="toast-retry" id="toastRetry">Retry</button>' : "");
  t.classList.remove("hidden");
  if (retryFn) $("#toastRetry").onclick = () => { t.classList.add("hidden"); retryFn(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), retryFn ? 6000 : 3000);
}
function setLoading(on, label) {
  const el = $("#loading");
  el.classList.toggle("hidden", !on);
  if (label) $("#loadingText").textContent = label;
}
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || "").trim());
const validPhone = (v) => {
  const s = String(v || "").trim();
  if (!/^\+?[0-9\s().-]+$/.test(s)) return false;
  const digits = s.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
};
const ERROR_TEXT = {
  slot_taken: "That slot was just taken — pick another time.",
  too_soon: "That time is too soon — please pick a later slot.",
  outside_booking_window: "That date is too far ahead to book yet.",
  date_in_past: "That date has passed.",
  closed_that_day: "We're closed that day.",
  outside_hours: "That time is outside opening hours.",
  unknown_service: "That service is no longer available — pick another.",
  invalid_email: "That email doesn't look right.",
  invalid_phone: "That phone number doesn't look right.",
  contact_required: "Please enter a phone number or email.",
  name_required: "Please enter your name.",
  too_many_bookings: "Too many bookings that day for this contact.",
  too_late_to_cancel: "Too late to cancel online — please contact us.",
  too_late_to_reschedule: "Too late to reschedule online — please contact us.",
  not_found: "No booking found with that code and contact.",
  too_many_attempts: "Too many tries — wait an hour and try again.",
  unauthorized: "Wrong owner token."
};
const errText = (code) => ERROR_TEXT[code] || ("Something went wrong (" + code + ") — try again.");

/* ---------- API ---------- */
function ownerToken() { return localStorage.getItem(OWNER_TOKEN_KEY) || ""; }
async function apiGet(action, extra) {
  const res = await fetch(API_URL + "?action=" + action + (extra || ""));
  return res.json();
}
async function apiPost(payload) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  return res.json();
}
function fromSheet(r) {
  return {
    id: r.code, code: r.code, serviceId: "", serviceName: r.service,
    duration: Number(r.duration_min) || 30, price: Number(r.price) || 0,
    date: String(r.date), time: String(r.time).slice(0, 5),
    name: r.name, contact: r.phone || r.email || "",
    email: r.email || "", phone: r.phone || "",
    notes: r.notes || "", status: r.status || "pending",
    createdAt: r.created_at || ""
  };
}
async function refreshSettings() {
  if (!API_URL) return false;
  try {
    const data = await apiGet("settings");
    if (!data.ok) return false;
    const keep = { ownerEmail: db.settings.ownerEmail, calendarId: db.settings.calendarId };
    db.settings = Object.assign(structuredClone(DEFAULTS.settings), data.settings, keep);
    if (Array.isArray(data.services) && data.services.length) db.services = data.services;
    save(); applyBrand(); renderServices();
    return true;
  } catch (e) { return false; }
}
async function refreshBusy() {
  if (!API_URL) return false;
  try {
    const data = await apiGet("busy");
    if (!data.ok) throw new Error(data.error || "api error");
    busySlots = data.busy.map(r => ({
      date: String(r.date), time: String(r.time).slice(0, 5),
      duration: Number(r.duration_min) || 30, status: r.status || "pending"
    }));
    return true;
  } catch (e) {
    toast("Couldn't load availability — check your connection", refreshBusy);
    return false;
  }
}
async function refreshOwnerData() {
  if (!API_URL) return false;
  setLoading(true, "Loading bookings…");
  try {
    const data = await apiGet("bookings", "&token=" + encodeURIComponent(ownerToken()));
    if (!data.ok) {
      if (data.error === "unauthorized") {
        localStorage.removeItem(OWNER_TOKEN_KEY);
        setOwnerMode(false);
        toast("Wrong owner token — tap Owner to try again");
      } else toast(errText(data.error));
      return false;
    }
    db.bookings = data.bookings.map(fromSheet);
    if (data.settings) {
      db.settings = Object.assign(structuredClone(DEFAULTS.settings), data.settings);
    }
    if (Array.isArray(data.services) && data.services.length) db.services = data.services;
    save(); applyBrand();
    return true;
  } catch (e) {
    toast("Couldn't reach the booking sheet", refreshOwnerData);
    return false;
  } finally { setLoading(false); }
}

/* ---------- availability (Toronto time) ---------- */
function isOpenDay(dateIso) {
  return !!db.settings.hours[dowOf(dateIso)] &&
    !db.settings.daysOff.includes(dateIso);
}
function takenRanges(dateIso) {
  const buf = Number(db.settings.bufferMinutes) || 0;
  const source = API_URL ? busySlots
    : db.bookings.filter(b => ["pending", "confirmed"].includes(b.status));
  return source
    .filter(b => b.date === dateIso)
    .map(b => [toMin(b.time), toMin(b.time) + b.duration + buf]);
}
function slotsFor(dateIso, service, exclude) {
  if (!isOpenDay(dateIso) || !service) return [];
  const diff = dayDiff(todayIso(), dateIso);
  if (diff < 0 || diff > db.settings.bookingWindowDays) return [];
  const { open, close } = db.settings.hours[dowOf(dateIso)];
  const step = Math.max(5, Number(db.settings.slotMinutes) || 30);
  const buf = Number(db.settings.bufferMinutes) || 0;
  let taken = takenRanges(dateIso);
  if (exclude) { // rescheduling own booking: ignore its current slot
    taken = taken.filter(([a]) => !(dateIso === exclude.date && a === toMin(exclude.time)));
  }
  const out = [];
  for (let start = toMin(open); start + service.duration <= toMin(close); start += step) {
    const end = start + service.duration;
    const overlaps = taken.some(([a, b]) => start < b && a < end + buf);
    const tooSoon = hoursUntil(dateIso, toTime(start)) < db.settings.leadTimeHours;
    out.push({ time: toTime(start), available: !overlaps && !tooSoon });
  }
  return out;
}
function slotTaken(dateIso, time, duration) {
  const buf = Number(db.settings.bufferMinutes) || 0;
  const start = toMin(time), end = start + duration;
  return takenRanges(dateIso).some(([a, b]) => start < b && a < end + buf);
}

/* ---------- booking flow ---------- */
function showStep(n) {
  [1, 2, 3, 4].forEach(i => $("#step" + i).classList.toggle("hidden", i !== n));
  $$(".step").forEach(el => el.classList.toggle("on", Number(el.dataset.step) === n));
  const heading = $("#step" + n + " h2");
  if (heading) heading.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function renderServices() {
  $("#serviceList").innerHTML = db.services.length ? db.services.map(s => `
    <button class="card" data-service="${esc(s.id)}">
      <b>${esc(s.name)}</b>
      <div class="meta">${s.duration} min · <span class="price">${money(s.price)}</span></div>
    </button>`).join("")
    : `<p class="empty">No services available right now.</p>`;
  $$("[data-service]").forEach(btn => btn.onclick = async () => {
    sel.service = db.services.find(s => s.id === btn.dataset.service);
    sel.date = null; sel.time = null; weekOffset = 0;
    setLoading(true, "Loading availability…");
    await refreshBusy();
    setLoading(false);
    renderDates(); showStep(2);
  });
  $("#policyLine").textContent = db.settings.policyText || "";
}
function renderDates() {
  const startIso = addDaysIso(todayIso(), weekOffset * 7);
  const [y, m] = startIso.split("-").map(Number);
  $("#weekLabel").textContent = new Date(Date.UTC(y, m - 1, 1, 12))
    .toLocaleDateString("en-CA", { timeZone: "UTC", month: "long", year: "numeric" });
  $("#prevWeek").disabled = weekOffset <= 0;
  $("#nextWeek").disabled =
    dayDiff(todayIso(), addDaysIso(startIso, 14)) > db.settings.bookingWindowDays;
  let html = "";
  for (let i = 0; i < 14; i++) {
    const di = addDaysIso(startIso, i);
    const open = isOpenDay(di) && slotsFor(di, sel.service).some(s => s.available);
    const [dy, dm, d] = di.split("-").map(Number);
    const month = new Date(Date.UTC(dy, dm - 1, 1, 12))
      .toLocaleDateString("en-CA", { timeZone: "UTC", month: "short" });
    html += `<button class="date ${sel.date === di ? "sel" : ""}" data-date="${di}"
      ${open ? "" : "disabled"} aria-label="${fmtDate(di)}${open ? "" : " (unavailable)"}">
      <small>${DAYS[dowOf(di)]}</small>${d}<small>${month}</small></button>`;
  }
  $("#dateList").innerHTML = html;
  $$("[data-date]").forEach(btn => btn.onclick = async () => {
    sel.date = btn.dataset.date; sel.time = null;
    setLoading(true, "Loading times…");
    await refreshBusy();
    setLoading(false);
    renderSlots(); showStep(3);
  });
}
function renderSlots() {
  $("#timeSummary").textContent =
    `${sel.service.name} · ${fmtDate(sel.date)} · ${sel.service.duration} min · times Eastern`;
  const slots = slotsFor(sel.date, sel.service);
  $("#noSlots").classList.toggle("hidden", slots.some(s => s.available));
  $("#slotList").innerHTML = slots.map(s =>
    `<button class="slot" data-time="${s.time}" ${s.available ? "" : "disabled"}
      aria-label="${fmtTimeET(s.time)}${s.available ? "" : " (taken)"}">${fmtTime(s.time)}</button>`).join("");
  $$("[data-time]").forEach(btn => btn.onclick = () => {
    sel.time = btn.dataset.time;
    $("#detailSummary").innerHTML =
      `<b>${esc(sel.service.name)}</b> · ${money(sel.service.price)}<br>` +
      `${fmtDate(sel.date)} at ${fmtTimeET(sel.time)} (${sel.service.duration} min)` +
      (db.settings.policyText
        ? `<br><span class="muted">${esc(db.settings.policyText)}</span>` : "");
    showStep(4);
  });
}
function makeCode() {
  let code;
  do {
    code = "BK-" + Array.from({ length: 6 },
      () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");
  } while (db.bookings.some(b => b.code === code));
  return code;
}
function calendarLinks(b) {
  const start = b.date.replace(/-/g, "") + "T" + b.time.replace(":", "") + "00";
  const endMin = toMin(b.time) + b.duration;
  const end = b.date.replace(/-/g, "") + "T" + toTime(endMin).replace(":", "") + "00";
  const title = encodeURIComponent(b.serviceName + " — " + db.settings.businessName);
  const details = encodeURIComponent("Booking code " + b.code);
  const google = "https://calendar.google.com/calendar/render?action=TEMPLATE" +
    "&text=" + title + "&dates=" + start + "/" + end +
    "&ctz=" + TZ + "&details=" + details;
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT",
    "UID:" + b.code + "@booked", "DTSTART;TZID=" + TZ + ":" + start,
    "DTEND;TZID=" + TZ + ":" + end,
    "SUMMARY:" + b.serviceName + " — " + db.settings.businessName,
    "DESCRIPTION:Booking code " + b.code, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return { google, ics };
}
async function confirmBooking() {
  if (posting) return;
  const name = $("#fName").value.trim().slice(0, 80);
  const contact = $("#fContact").value.trim();
  const err = $("#formError");
  const fail = (m) => { err.textContent = m; err.classList.remove("hidden"); };
  err.classList.add("hidden");
  if (!sel.service || !sel.date || !sel.time) return fail("Pick a service, date and time first.");
  if (!name) return fail("Please enter your name.");
  const isEmail = contact.includes("@");
  if (isEmail && !validEmail(contact)) return fail("That email doesn't look right.");
  if (!isEmail && !validPhone(contact)) {
    return fail("Enter a valid phone number or email.");
  }
  posting = true;
  const btn = $("#confirmBtn");
  btn.disabled = true; btn.textContent = "Booking…";
  try {
    if (API_URL) await refreshBusy();
    else db = load();
    if (slotTaken(sel.date, sel.time, sel.service.duration)) {
      renderSlots(); showStep(3);
      return toast(errText("slot_taken"));
    }
    const booking = {
      id: "b" + Date.now(), code: makeCode(),
      serviceId: sel.service.id, serviceName: sel.service.name,
      duration: sel.service.duration, price: sel.service.price,
      date: sel.date, time: sel.time, name, contact,
      notes: $("#fNotes").value.trim().slice(0, 500),
      status: db.settings.autoConfirm ? "confirmed" : "pending",
      createdAt: new Date().toISOString()
    };
    if (API_URL) {
      const res = await apiPost({ action: "create", booking: {
        service: booking.serviceName, service_id: booking.serviceId,
        date: booking.date, time: booking.time, name,
        phone: isEmail ? "" : contact, email: isEmail ? contact : "",
        notes: booking.notes, website: $("#fWebsite").value
      }});
      if (!res.ok) {
        if (res.error === "slot_taken") {
          await refreshBusy(); renderSlots(); showStep(3);
        }
        return fail(errText(res.error));
      }
      booking.code = res.code; booking.id = res.code;
      booking.status = res.status || booking.status;
      if (res.price !== undefined) booking.price = res.price;
      if (res.duration_min) booking.duration = res.duration_min;
      await refreshBusy();
    } else {
      db.bookings.push(booking); save();
    }
    $("#bookFlow").classList.add("hidden");
    $("#managePanel").classList.add("hidden");
    $("#confirmation").classList.remove("hidden");
    $("#confCode").textContent = booking.code;
    $("#confSummary").innerHTML =
      `<b>${esc(booking.serviceName)}</b> · ${money(booking.price)}<br>` +
      `${fmtDate(booking.date)} at ${fmtTimeET(booking.time)}<br>` +
      `${esc(booking.name)} · ${esc(booking.contact)}<br>` +
      `<span class="muted">Status: ${booking.status === "confirmed"
        ? "confirmed" : "pending confirmation"}` +
      (isEmail ? " · confirmation emailed" : "") + `</span>` +
      (db.settings.policyText
        ? `<br><span class="muted">${esc(db.settings.policyText)}</span>` : "");
    const links = calendarLinks(booking);
    $("#calGoogle").href = links.google;
    $("#calIcs").onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([links.ics], { type: "text/calendar" }));
      a.download = "booking-" + booking.code + ".ics"; a.click();
    };
    $("#confirmation h2").focus({ preventScroll: true });
  } catch (e) {
    fail("Couldn't reach the booking sheet — check your connection and try again.");
  } finally {
    posting = false;
    btn.disabled = false; btn.textContent = "Confirm booking";
  }
}

/* ---------- manage booking (client) ---------- */
function manageError(msg) {
  const el = $("#manageError");
  el.textContent = msg || "";
  el.classList.toggle("hidden", !msg);
}
async function manageLookup() {
  manageError("");
  const code = $("#mCode").value.trim().toUpperCase();
  const contact = $("#mContact").value.trim();
  if (!code || !contact) return manageError("Enter your code and the phone/email you booked with.");
  if (!API_URL) {
    const b = db.bookings.find(x => x.code === code &&
      x.contact.toLowerCase() === contact.toLowerCase());
    if (!b) return manageError(errText("not_found"));
    managed = { code: b.code, service: b.serviceName, date: b.date, time: b.time,
      duration_min: b.duration, price: b.price, name: b.name, status: b.status };
    return renderManaged();
  }
  setLoading(true, "Finding your booking…");
  try {
    const res = await apiPost({ action: "manage_lookup", code, contact });
    if (!res.ok) return manageError(errText(res.error));
    managed = res.booking;
    await refreshBusy();
    renderManaged();
  } catch (e) { manageError("Couldn't reach the booking sheet — try again."); }
  finally { setLoading(false); }
}
function renderManaged() {
  const b = managed;
  $("#manageResult").classList.remove("hidden");
  $("#manageSummary").innerHTML =
    `<b>${esc(b.service)}</b> · ${money(b.price)}<br>` +
    `${fmtDate(b.date)} at ${fmtTimeET(b.time)} (${b.duration_min} min)<br>` +
    `${esc(b.name)} · ${esc(b.code)} · <span class="pill ${esc(b.status)}">${esc(b.status)}</span>`;
  const active = ["pending", "confirmed"].includes(b.status);
  $("#manageActions").classList.toggle("hidden", !active);
  $("#rescheduleBox").classList.add("hidden");
  if (active) {
    const svc = { duration: Number(b.duration_min) || 30 };
    const dateInput = $("#rDate");
    dateInput.min = todayIso();
    dateInput.max = addDaysIso(todayIso(), db.settings.bookingWindowDays);
    dateInput.value = b.date;
    renderRescheduleSlots(svc);
    dateInput.onchange = () => renderRescheduleSlots(svc);
  }
}
function renderRescheduleSlots(svc) {
  const date = $("#rDate").value;
  const slots = date ? slotsFor(date, svc, managed) : [];
  $("#rSlots").innerHTML = slots.filter(s => s.available).map(s =>
    `<button class="slot" data-rtime="${s.time}">${fmtTime(s.time)}</button>`).join("")
    || `<p class="muted">No times available that day.</p>`;
  $$("[data-rtime]").forEach(btn => btn.onclick = () => {
    $$("[data-rtime]").forEach(x => x.classList.toggle("sel", x === btn));
    $("#rTime").value = btn.dataset.rtime;
  });
}
async function manageCancel() {
  if (!managed || !confirm("Cancel this booking?")) return;
  const code = $("#mCode").value.trim().toUpperCase();
  const contact = $("#mContact").value.trim();
  if (!API_URL) {
    if (hoursUntil(managed.date, managed.time) < db.settings.cancelCutoffHours) {
      return manageError(errText("too_late_to_cancel"));
    }
    const b = db.bookings.find(x => x.code === code);
    if (b) { b.status = "cancelled"; save(); }
    managed.status = "cancelled"; renderManaged();
    return toast("Booking cancelled");
  }
  setLoading(true, "Cancelling…");
  try {
    const res = await apiPost({ action: "manage_cancel", code, contact });
    if (!res.ok) return manageError(errText(res.error));
    managed.status = "cancelled";
    await refreshBusy();
    renderManaged(); toast("Booking cancelled");
  } catch (e) { manageError("Couldn't reach the booking sheet — try again."); }
  finally { setLoading(false); }
}
async function manageReschedule() {
  if (!managed) return;
  const date = $("#rDate").value, time = $("#rTime").value;
  if (!date || !time) return manageError("Pick a new date and time.");
  const code = $("#mCode").value.trim().toUpperCase();
  const contact = $("#mContact").value.trim();
  if (!API_URL) {
    if (hoursUntil(managed.date, managed.time) < db.settings.cancelCutoffHours) {
      return manageError(errText("too_late_to_reschedule"));
    }
    if (slotTaken(date, time, managed.duration_min)) {
      return manageError(errText("slot_taken"));
    }
    const b = db.bookings.find(x => x.code === code);
    if (b) { b.date = date; b.time = time; save(); }
    managed.date = date; managed.time = time;
    renderManaged();
    return toast("Booking rescheduled");
  }
  setLoading(true, "Rescheduling…");
  try {
    const res = await apiPost({ action: "manage_reschedule", code, contact, date, time });
    if (!res.ok) return manageError(errText(res.error));
    managed = res.booking;
    await refreshBusy();
    renderManaged(); toast("Booking rescheduled");
  } catch (e) { manageError("Couldn't reach the booking sheet — try again."); }
  finally { setLoading(false); }
}

/* ---------- owner mode ---------- */
function setOwnerMode(on) {
  ownerMode = on;
  $$(".owner-nav").forEach(b => b.classList.toggle("hidden", !on));
  document.body.classList.toggle("owner", on);
  $("#ownerBtn").textContent = on ? "Owner ✓" : "Owner";
  if (!on) showView("book");
}
async function unlockOwner() {
  if (ownerMode) { showView("bookings"); return; }
  const token = (prompt("Owner token (the secret you set in Apps Script):") || "").trim();
  if (!token) return;
  localStorage.setItem(OWNER_TOKEN_KEY, token);
  setOwnerMode(true);
  if (API_URL) {
    const ok = await refreshOwnerData();
    if (ok) { toast("Owner mode on"); showView("bookings"); }
  } else {
    toast("Owner mode on (local only)");
    showView("bookings");
  }
}
function lockOwner() {
  localStorage.removeItem(OWNER_TOKEN_KEY);
  setOwnerMode(false);
  toast("Owner mode off");
}

/* ---------- owner: bookings ---------- */
function renderBookings() {
  const q = $("#bookingSearch").value.trim().toLowerCase();
  let list = [...db.bookings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (bookingFilter === "today") list = list.filter(b => b.date === todayIso());
  if (bookingFilter === "upcoming") {
    list = list.filter(b => b.date >= todayIso() &&
      ["pending", "confirmed"].includes(b.status));
  }
  if (q) list = list.filter(b =>
    [b.name, b.contact, b.serviceName, b.code].join(" ").toLowerCase().includes(q));
  $("#bookingList").innerHTML = list.length ? list.map(b => `
    <div class="booking">
      <div class="top"><b>${esc(b.serviceName)}</b><span class="pill ${esc(b.status)}">${esc(b.status)}</span></div>
      <div class="muted">${fmtDate(b.date)} · ${fmtTimeET(b.time)} · ${b.duration} min · ${money(b.price)} · ${esc(b.code)}</div>
      <div>${esc(b.name)} · ${esc(b.contact)}</div>
      ${b.notes ? `<div class="muted">${esc(b.notes)}</div>` : ""}
      <div class="actions">
        ${b.status === "pending" ? `<button class="btn" data-act="confirmed" data-id="${esc(b.id)}">Confirm</button><button class="btn" data-act="declined" data-id="${esc(b.id)}">Decline</button>` : ""}
        ${b.status === "confirmed" ? `<button class="btn" data-act="completed" data-id="${esc(b.id)}">Complete</button><button class="btn" data-act="cancelled" data-id="${esc(b.id)}">Cancel</button>` : ""}
        <button class="btn" data-remind="${esc(b.id)}">Copy reminder</button>
      </div>
    </div>`).join("") : `<p class="empty">No bookings here yet.</p>`;
  $$("[data-act]").forEach(btn => btn.onclick = async () => {
    const b = db.bookings.find(x => x.id === btn.dataset.id);
    if (!b) return;
    const prev = b.status;
    b.status = btn.dataset.act;
    btn.disabled = true;
    if (API_URL) {
      try {
        const res = await apiPost({ action: "status", code: b.code,
          status: b.status, owner_token: ownerToken() });
        if (!res.ok) throw new Error(res.error || "api error");
        await refreshBusy();
      } catch (e) {
        b.status = prev; renderBookings();
        return toast(errText(e.message));
      }
    }
    save(); renderBookings(); toast("Booking " + b.status);
  });
  $$("[data-remind]").forEach(btn => btn.onclick = async () => {
    const b = db.bookings.find(x => x.id === btn.dataset.remind);
    const msg = `Hi ${b.name}, reminder: ${b.serviceName} at ${db.settings.businessName} on ${fmtDate(b.date)} at ${fmtTimeET(b.time)}. Code ${b.code}. Reply to reschedule.`;
    try { await navigator.clipboard.writeText(msg); toast("Reminder copied"); }
    catch (e) { prompt("Copy reminder:", msg); }
  });
}

/* ---------- owner: clients ---------- */
function renderClients() {
  const q = $("#clientSearch").value.trim().toLowerCase();
  const map = new Map();
  for (const b of db.bookings) {
    const k = (b.contact || "").toLowerCase();
    if (!k) continue;
    if (!map.has(k)) map.set(k, { name: b.name, contact: b.contact, count: 0, spent: 0, last: "" });
    const c = map.get(k);
    c.name = b.name; c.count++;
    if (["confirmed", "completed"].includes(b.status)) c.spent += Number(b.price) || 0;
    if (b.date > c.last) c.last = b.date;
  }
  let list = [...map.values()].sort((a, b) => b.last.localeCompare(a.last));
  if (q) list = list.filter(c => (c.name + " " + c.contact).toLowerCase().includes(q));
  $("#clientList").innerHTML = list.length ? list.map(c => `
    <div class="booking"><div class="top"><b>${esc(c.name)}</b><span class="pill">${c.count} booking${c.count === 1 ? "" : "s"}</span></div>
    <div class="muted">${esc(c.contact)} · last ${fmtDate(c.last)} · ${money(c.spent)} confirmed</div></div>`).join("")
    : `<p class="empty">Clients appear here after their first booking.</p>`;
}

/* ---------- owner: setup ---------- */
function renderSetup() {
  const s = db.settings;
  $("#sBizName").value = s.businessName;
  $("#sTagline").value = s.tagline;
  $("#sSlot").value = s.slotMinutes;
  $("#sBuffer").value = s.bufferMinutes;
  $("#sDaysOff").value = s.daysOff.join(", ");
  $("#sLead").value = s.leadTimeHours;
  $("#sWindow").value = s.bookingWindowDays;
  $("#sCutoff").value = s.cancelCutoffHours;
  $("#sAutoConfirm").checked = !!s.autoConfirm;
  $("#sPolicy").value = s.policyText || "";
  $("#sOwnerEmail").value = s.ownerEmail || "";
  $("#sCalendarId").value = s.calendarId || "";
  $("#setupServices").innerHTML = db.services.map((svc, i) => `
    <div class="svcrow" data-i="${i}">
      <input class="svc-name" value="${esc(svc.name)}" placeholder="Service name"
        aria-label="Service ${i + 1} name">
      <input class="svc-dur" type="number" min="5" step="5" value="${svc.duration}"
        aria-label="Service ${i + 1} duration in minutes" title="Minutes">
      <input class="svc-price" type="number" min="0" step="1" value="${svc.price}"
        aria-label="Service ${i + 1} price" title="Price">
      <button class="btn danger-btn svc-del" aria-label="Delete service ${i + 1}">✕</button>
    </div>`).join("");
  $$(".svc-del").forEach(btn => btn.onclick = () => btn.closest(".svcrow").remove());
  $("#setupDays").innerHTML = DAYS.map((d, i) => {
    const h = s.hours[i];
    return `<div class="dayrow" data-day="${i}">
      <b>${d}</b>
      <input type="time" class="day-open" value="${h ? h.open : "09:00"}" ${h ? "" : "disabled"}
        aria-label="${d} opening time">
      <label style="margin:0"><input type="checkbox" class="day-on" ${h ? "checked" : ""}
        style="width:auto" aria-label="${d} open"> Open</label>
      <input type="time" class="day-close" value="${h ? h.close : "17:00"}" ${h ? "" : "disabled"}
        aria-label="${d} closing time">
    </div>`;
  }).join("");
  $$(".day-on").forEach(cb => cb.onchange = () => {
    const row = cb.closest(".dayrow");
    row.querySelector(".day-open").disabled = !cb.checked;
    row.querySelector(".day-close").disabled = !cb.checked;
  });
}
async function saveSetup() {
  const s = db.settings;
  s.businessName = $("#sBizName").value.trim() || "Booked";
  s.tagline = $("#sTagline").value.trim();
  s.slotMinutes = Math.max(5, Number($("#sSlot").value) || 30);
  s.bufferMinutes = Math.max(0, Number($("#sBuffer").value) || 0);
  s.daysOff = $("#sDaysOff").value.split(",").map(x => x.trim())
    .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x));
  s.leadTimeHours = Math.min(168, Math.max(0, Number($("#sLead").value) || 0));
  s.bookingWindowDays = Math.min(365, Math.max(1, Number($("#sWindow").value) || 60));
  s.cancelCutoffHours = Math.min(168, Math.max(0, Number($("#sCutoff").value) || 0));
  s.autoConfirm = $("#sAutoConfirm").checked;
  s.policyText = $("#sPolicy").value.trim().slice(0, 500);
  s.ownerEmail = $("#sOwnerEmail").value.trim();
  s.calendarId = $("#sCalendarId").value.trim();
  if (s.ownerEmail && !validEmail(s.ownerEmail)) {
    return toast("Owner email doesn't look right");
  }
  const oldIds = db.services.map(x => x.id);
  db.services = $$(".svcrow").map((row, i) => ({
    id: oldIds[i] || "svc" + Date.now() + i,
    name: row.querySelector(".svc-name").value.trim() || "Service",
    duration: Math.max(5, Number(row.querySelector(".svc-dur").value) || 30),
    price: Math.max(0, Number(row.querySelector(".svc-price").value) || 0)
  }));
  $$(".dayrow").forEach(row => {
    s.hours[row.dataset.day] = row.querySelector(".day-on").checked
      ? { open: row.querySelector(".day-open").value || "09:00",
          close: row.querySelector(".day-close").value || "17:00" }
      : null;
  });
  save(); applyBrand(); renderServices();
  if (API_URL) {
    setLoading(true, "Saving setup to sheet…");
    try {
      const res = await apiPost({ action: "settings", settings: s,
        services: db.services, owner_token: ownerToken() });
      if (!res.ok) throw new Error(res.error || "api error");
      $("#saveMsg").textContent = "Saved to sheet ✓ Clients see this now.";
      toast("Setup saved — clients see it now");
    } catch (e) {
      $("#saveMsg").textContent = "Saved on this device only — sheet save failed.";
      toast(errText(e.message));
    } finally { setLoading(false); }
  } else {
    $("#saveMsg").textContent = "Saved ✓ (this browser only)";
    toast("Setup saved");
  }
}
function applyBrand() {
  $("#brandName").textContent = db.settings.businessName;
  $("#brandTagline").textContent = db.settings.tagline;
  document.title = db.settings.businessName + " — Book";
}

/* ---------- nav & wiring ---------- */
async function showView(name) {
  if (name !== "book" && !ownerMode) return unlockOwner();
  $$(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + name));
  $$(".bottomnav button").forEach(b => b.classList.toggle("on", b.dataset.view === name));
  if (API_URL && name === "book") { await refreshSettings(); await refreshBusy(); }
  if (API_URL && ["bookings", "clients", "setup"].includes(name)) {
    await refreshOwnerData();
  }
  if (name === "bookings") renderBookings();
  if (name === "clients") renderClients();
  if (name === "setup") renderSetup();
  if (name === "book") renderServices();
  window.scrollTo({ top: 0 });
}
$$(".bottomnav button").forEach(b => b.onclick = () => showView(b.dataset.view));
$$("[data-back]").forEach(b => b.onclick = () => showStep(Number(b.dataset.back)));
$("#prevWeek").onclick = () => { if (weekOffset > 0) { weekOffset--; renderDates(); } };
$("#nextWeek").onclick = () => { weekOffset++; renderDates(); };
$("#confirmBtn").onclick = confirmBooking;
$("#againBtn").onclick = () => {
  sel = { service: null, date: null, time: null }; weekOffset = 0;
  $("#confirmation").classList.add("hidden");
  $("#bookFlow").classList.remove("hidden");
  renderServices(); showStep(1);
};
$("#manageToggle").onclick = () => {
  $("#managePanel").classList.toggle("hidden");
  $("#mCode").focus();
};
$("#manageLookupBtn").onclick = manageLookup;
$("#manageCancelBtn").onclick = manageCancel;
$("#manageReschedBtn").onclick = () =>
  $("#rescheduleBox").classList.toggle("hidden");
$("#manageReschedConfirm").onclick = manageReschedule;
$("#ownerBtn").onclick = unlockOwner;
$("#lockBtn").onclick = lockOwner;
$$("#bookingTabs button").forEach(b => b.onclick = () => {
  bookingFilter = b.dataset.filter;
  $$("#bookingTabs button").forEach(x => x.classList.toggle("on", x === b));
  renderBookings();
});
$("#bookingSearch").oninput = renderBookings;
$("#clientSearch").oninput = renderClients;
$("#addService").onclick = () => {
  db.services.push({ id: "svc" + Date.now(), name: "New service", duration: 30, price: 50 });
  renderSetup();
};
$("#saveSetup").onclick = saveSetup;
$("#exportBtn").onclick = async () => {
  if (API_URL) await refreshOwnerData(); // export full sheet data, not local shell
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(
    [JSON.stringify({ settings: db.settings, services: db.services,
      bookings: db.bookings }, null, 2)], { type: "application/json" }));
  a.download = "booked-backup.json"; a.click();
  toast("Backup exported");
};
$("#importFile").onchange = async (e) => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    if (!data.settings || !Array.isArray(data.bookings)) throw new Error("bad file");
    if (!confirm("Import replaces setup on this device. Sheet bookings are not changed. Continue?")) return;
    db.settings = Object.assign(structuredClone(DEFAULTS.settings), data.settings);
    if (Array.isArray(data.services)) db.services = data.services;
    if (!API_URL) db.bookings = data.bookings;
    save(); applyBrand(); renderServices(); renderSetup();
    toast(API_URL ? "Setup imported — tap Save setup to push to sheet" : "Backup imported");
  } catch (err) { toast("Could not import that file"); }
};
$("#resetBtn").onclick = () => {
  if (confirm("Reset setup in this browser? Sheet bookings are NOT deleted.")) {
    localStorage.removeItem(KEY); db = load();
    applyBrand(); renderServices(); renderSetup(); toast("Reset done");
  }
};

/* ---------- init ---------- */
applyBrand();
setOwnerMode(ownerMode);
renderServices();
if (new URLSearchParams(location.search).get("owner") === "1" && !ownerMode) {
  unlockOwner();
}
if (API_URL) {
  setLoading(true, "Loading…");
  Promise.all([refreshSettings(), refreshBusy()])
    .then(() => renderServices())
    .finally(() => setLoading(false));
}
