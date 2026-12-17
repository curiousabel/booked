"use strict";
/* Booked — simple booking app. Plain JS.
   Bookings sync through a Google Sheets backend (Apps Script) when
   API_URL is set; otherwise everything stays in localStorage.
   Settings/services always stay local. See README.md. */
const API_URL = "https://script.google.com/macros/s/AKfycbyMragTjUcuP8aCXVloFOiKZMpoTYUjpbid1e5Vkcez1bhDWkWgToRPvMMQfHWZDTsR/exec"; // PASTE YOUR APPS SCRIPT WEB APP URL HERE
const KEY = "booked-v1";
const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

const DEFAULTS = {
  settings: {
    businessName: "Booked",
    tagline: "Book in under a minute",
    slotMinutes: 30,
    bufferMinutes: 0,
    daysOff: [],
    hours: { // 0=Sun … 6=Sat; null = closed
      0: null,
      1: { open: "09:00", close: "17:00" },
      2: { open: "09:00", close: "17:00" },
      3: { open: "09:00", close: "17:00" },
      4: { open: "09:00", close: "17:00" },
      5: { open: "09:00", close: "17:00" },
      6: null
    }
  },
  services: [
    { id: "svc1", name: "Quick visit", duration: 30, price: 40 },
    { id: "svc2", name: "Standard appointment", duration: 60, price: 75 },
    { id: "svc3", name: "Full session", duration: 90, price: 110 }
  ],
  bookings: [] // {id,code,serviceId,serviceName,duration,price,date,time,name,contact,notes,status,createdAt}
};

let db = load();
let sel = { service: null, date: null, time: null };
let weekOffset = 0;
let bookingFilter = "today";

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return Object.assign(structuredClone(DEFAULTS), JSON.parse(raw));
  } catch (e) { /* fall through */ }
  return structuredClone(DEFAULTS);
}
function save() {
  // With a backend, bookings live in the sheet — only persist
  // settings/services locally so stale copies can't shadow the sheet.
  const data = API_URL ? { settings: db.settings, services: db.services, bookings: [] } : db;
  localStorage.setItem(KEY, JSON.stringify(data));
}

/* ---------- Google Sheets backend (Apps Script) ---------- */
// Sheet row -> app booking shape. The sheet splits contact into
// phone/email; the app uses one "contact" field.
function fromSheet(r) {
  return {
    id: r.code, code: r.code,
    serviceId: "", serviceName: r.service,
    duration: Number(r.duration_min) || 30, price: Number(r.price) || 0,
    date: String(r.date), time: String(r.time).slice(0, 5),
    name: r.name, contact: r.phone || r.email || "",
    notes: r.notes || "", status: r.status || "pending",
    createdAt: r.created_at || ""
  };
}
function toSheet(b) {
  const isEmail = /@/.test(b.contact);
  return {
    code: b.code, created_at: b.createdAt, service: b.serviceName,
    date: b.date, time: b.time, duration_min: b.duration, price: b.price,
    name: b.name, phone: isEmail ? "" : b.contact,
    email: isEmail ? b.contact : "", notes: b.notes, status: b.status,
    buffer_min: Number(db.settings.bufferMinutes) || 0
  };
}
async function apiFetchBookings() {
  const res = await fetch(API_URL + "?action=bookings");
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "api error");
  return data.bookings.map(fromSheet);
}
async function apiPost(payload) {
  // text/plain avoids a CORS preflight, which Apps Script can't answer.
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  return res.json();
}
// Pull the latest bookings from the sheet into db. Returns true on success.
async function refreshBookings() {
  if (!API_URL) return false;
  try {
    db.bookings = await apiFetchBookings();
    return true;
  } catch (e) {
    toast("Couldn't reach the booking sheet — showing local data");
    return false;
  }
}
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = (n) => "$" + Number(n || 0).toFixed(2).replace(/\.00$/, "");
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const todayIso = () => iso(new Date());
function fmtDate(isoStr) {
  return new Date(isoStr + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}
function fmtTime(t) {
  const [h, m] = t.split(":").map(Number);
  const d = new Date(); d.setHours(h, m);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const toTime = (min) => pad(Math.floor(min / 60)) + ":" + pad(min % 60);
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden");
  setTimeout(() => t.classList.add("hidden"), 2600);
}

/* ---------- availability ---------- */
function isOpenDay(dateIso) {
  const dow = new Date(dateIso + "T12:00:00").getDay();
  return !!db.settings.hours[dow] && !db.settings.daysOff.includes(dateIso);
}
function activeBookings(dateIso) {
  return db.bookings.filter(b => b.date === dateIso && ["pending", "confirmed"].includes(b.status));
}
function slotsFor(dateIso, service) {
  if (!isOpenDay(dateIso) || !service) return [];
  const dow = new Date(dateIso + "T12:00:00").getDay();
  const { open, close } = db.settings.hours[dow];
  const step = Math.max(5, Number(db.settings.slotMinutes) || 30);
  const buf = Number(db.settings.bufferMinutes) || 0;
  const taken = activeBookings(dateIso).map(b => [toMin(b.time), toMin(b.time) + b.duration + buf]);
  const now = new Date();
  const out = [];
  for (let start = toMin(open); start + service.duration <= toMin(close); start += step) {
    const end = start + service.duration;
    const overlaps = taken.some(([a, b]) => start < b && a < end + buf);
    const past = dateIso === todayIso() && start <= now.getHours() * 60 + now.getMinutes();
    out.push({ time: toTime(start), available: !overlaps && !past });
  }
  return out;
}
function slotTaken(dateIso, time, duration) {
  const buf = Number(db.settings.bufferMinutes) || 0;
  const start = toMin(time), end = start + duration;
  return activeBookings(dateIso).some(b => {
    const a = toMin(b.time), z = a + b.duration + buf;
    return start < z && a < end + buf;
  });
}

/* ---------- booking flow ---------- */
function showStep(n) {
  [1, 2, 3, 4].forEach(i => $("#step" + i).classList.toggle("hidden", i !== n));
  $$(".step").forEach(el => el.classList.toggle("on", Number(el.dataset.step) === n));
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function renderServices() {
  $("#serviceList").innerHTML = db.services.length ? db.services.map(s => `
    <button class="card" data-service="${s.id}">
      <b>${esc(s.name)}</b>
      <div class="meta">${s.duration} min · <span class="price">${money(s.price)}</span></div>
    </button>`).join("") : `<p class="empty">No services yet — add some in Setup.</p>`;
  $$("[data-service]").forEach(btn => btn.onclick = () => {
    sel.service = db.services.find(s => s.id === btn.dataset.service);
    sel.date = null; sel.time = null;
    renderDates(); showStep(2);
  });
}
function renderDates() {
  const start = new Date(); start.setDate(start.getDate() + weekOffset * 7);
  $("#weekLabel").textContent = start.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  $("#prevWeek").disabled = weekOffset <= 0;
  let html = "";
  for (let i = 0; i < 14; i++) {
    const d = new Date(start); d.setDate(d.getDate() + i);
    const di = iso(d);
    const open = isOpenDay(di) && slotsFor(di, sel.service).some(s => s.available);
    html += `<button class="date ${sel.date === di ? "sel" : ""}" data-date="${di}" ${open ? "" : "disabled"}>
      <small>${DAYS[d.getDay()]}</small>${d.getDate()}<small>${d.toLocaleDateString(undefined,{month:"short"})}</small></button>`;
  }
  $("#dateList").innerHTML = html;
  $$("[data-date]").forEach(btn => btn.onclick = () => {
    sel.date = btn.dataset.date; sel.time = null;
    renderSlots(); showStep(3);
  });
}
function renderSlots() {
  $("#timeSummary").textContent = `${sel.service.name} · ${fmtDate(sel.date)} · ${sel.service.duration} min`;
  const slots = slotsFor(sel.date, sel.service);
  $("#noSlots").classList.toggle("hidden", slots.some(s => s.available));
  $("#slotList").innerHTML = slots.map(s =>
    `<button class="slot" data-time="${s.time}" ${s.available ? "" : "disabled"}>${fmtTime(s.time)}</button>`).join("");
  $$("[data-time]").forEach(btn => btn.onclick = () => {
    sel.time = btn.dataset.time;
    $("#detailSummary").innerHTML =
      `<b>${esc(sel.service.name)}</b> · ${money(sel.service.price)}<br>${fmtDate(sel.date)} at ${fmtTime(sel.time)} (${sel.service.duration} min)`;
    showStep(4);
  });
}
function makeCode() {
  let code;
  do { code = "BK-" + Array.from({length: 6}, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join(""); }
  while (db.bookings.some(b => b.code === code));
  return code;
}
async function confirmBooking() {
  const name = $("#fName").value.trim();
  const contact = $("#fContact").value.trim();
  const err = $("#formError");
  const fail = (m) => { err.textContent = m; err.classList.remove("hidden"); };
  err.classList.add("hidden");
  if (!sel.service || !sel.date || !sel.time) return fail("Pick a service, date and time first.");
  if (!name) return fail("Please enter your name.");
  if (!contact) return fail("Please enter a phone number or email.");
  if (API_URL) {
    await refreshBookings(); // latest from the sheet before checking
  } else {
    db = load(); // re-read in case another tab booked
  }
  if (slotTaken(sel.date, sel.time, sel.service.duration)) {
    renderSlots(); showStep(3);
    return toast("That slot was just taken — pick another time.");
  }
  const booking = {
    id: "b" + Date.now(), code: makeCode(),
    serviceId: sel.service.id, serviceName: sel.service.name,
    duration: sel.service.duration, price: sel.service.price,
    date: sel.date, time: sel.time, name, contact,
    notes: $("#fNotes").value.trim(), status: "pending",
    createdAt: new Date().toISOString()
  };
  if (API_URL) {
    try {
      const res = await apiPost({ action: "create", booking: toSheet(booking) });
      if (!res.ok) {
        if (res.error === "slot_taken") {
          await refreshBookings();
          renderSlots(); showStep(3);
          return toast("That slot was just taken — pick another time.");
        }
        return fail("Booking failed (" + (res.error || "unknown") + ") — try again.");
      }
      booking.code = res.code || booking.code;
      booking.id = booking.code;
    } catch (e) {
      return fail("Couldn't reach the booking sheet — check your connection and try again.");
    }
  }
  db.bookings.push(booking); save();
  $("#bookFlow").classList.add("hidden");
  $("#confirmation").classList.remove("hidden");
  $("#confCode").textContent = booking.code;
  $("#confSummary").innerHTML =
    `<b>${esc(booking.serviceName)}</b> · ${money(booking.price)}<br>${fmtDate(booking.date)} at ${fmtTime(booking.time)}<br>${esc(booking.name)} · ${esc(booking.contact)}<br><span class="muted">Status: pending confirmation</span>`;
}

/* ---------- owner: bookings ---------- */
function renderBookings() {
  const q = $("#bookingSearch").value.trim().toLowerCase();
  let list = [...db.bookings].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (bookingFilter === "today") list = list.filter(b => b.date === todayIso());
  if (bookingFilter === "upcoming") list = list.filter(b => b.date >= todayIso() && ["pending","confirmed"].includes(b.status));
  if (q) list = list.filter(b => [b.name, b.contact, b.serviceName, b.code].join(" ").toLowerCase().includes(q));
  $("#bookingList").innerHTML = list.length ? list.map(b => `
    <div class="booking">
      <div class="top"><b>${esc(b.serviceName)}</b><span class="pill ${b.status}">${b.status}</span></div>
      <div class="muted">${fmtDate(b.date)} · ${fmtTime(b.time)} · ${b.duration} min · ${money(b.price)} · ${esc(b.code)}</div>
      <div>${esc(b.name)} · ${esc(b.contact)}</div>
      ${b.notes ? `<div class="muted">${esc(b.notes)}</div>` : ""}
      <div class="actions">
        ${b.status === "pending" ? `<button class="btn" data-act="confirmed" data-id="${b.id}">Confirm</button><button class="btn" data-act="declined" data-id="${b.id}">Decline</button>` : ""}
        ${b.status === "confirmed" ? `<button class="btn" data-act="completed" data-id="${b.id}">Complete</button><button class="btn" data-act="cancelled" data-id="${b.id}">Cancel</button>` : ""}
        <button class="btn" data-remind="${b.id}">Copy reminder</button>
      </div>
    </div>`).join("") : `<p class="empty">No bookings here yet.</p>`;
  $$("[data-act]").forEach(btn => btn.onclick = async () => {
    const b = db.bookings.find(x => x.id === btn.dataset.id);
    if (!b) return;
    const prev = b.status;
    b.status = btn.dataset.act;
    if (API_URL) {
      try {
        const res = await apiPost({ action: "status", code: b.code, status: b.status });
        if (!res.ok) throw new Error(res.error || "api error");
      } catch (e) {
        b.status = prev;
        renderBookings();
        return toast("Couldn't update the sheet — try again");
      }
    }
    save(); renderBookings(); toast("Booking " + b.status);
  });
  $$("[data-remind]").forEach(btn => btn.onclick = async () => {
    const b = db.bookings.find(x => x.id === btn.dataset.remind);
    const msg = `Hi ${b.name}, reminder: ${b.serviceName} at ${db.settings.businessName} on ${fmtDate(b.date)} at ${fmtTime(b.time)}. Code ${b.code}. Reply to reschedule.`;
    try { await navigator.clipboard.writeText(msg); toast("Reminder copied"); }
    catch (e) { prompt("Copy reminder:", msg); }
  });
}

/* ---------- owner: clients ---------- */
function renderClients() {
  const q = $("#clientSearch").value.trim().toLowerCase();
  const map = new Map();
  for (const b of db.bookings) {
    const k = b.contact.toLowerCase();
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
  $("#sBizName").value = db.settings.businessName;
  $("#sTagline").value = db.settings.tagline;
  $("#sSlot").value = db.settings.slotMinutes;
  $("#sBuffer").value = db.settings.bufferMinutes;
  $("#sDaysOff").value = db.settings.daysOff.join(", ");
  $("#setupServices").innerHTML = db.services.map((s, i) => `
    <div class="svcrow" data-i="${i}">
      <input class="svc-name" value="${esc(s.name)}" placeholder="Service name">
      <input class="svc-dur" type="number" min="5" step="5" value="${s.duration}" title="Minutes">
      <input class="svc-price" type="number" min="0" step="1" value="${s.price}" title="Price">
      <button class="btn danger-btn svc-del">✕</button>
    </div>`).join("");
  $$(".svc-del").forEach(btn => btn.onclick = () => { btn.closest(".svcrow").remove(); });
  $("#setupDays").innerHTML = DAYS.map((d, i) => {
    const h = db.settings.hours[i];
    return `<div class="dayrow" data-day="${i}">
      <b>${d}</b>
      <input type="time" class="day-open" value="${h ? h.open : "09:00"}" ${h ? "" : "disabled"}>
      <label style="margin:0"><input type="checkbox" class="day-on" ${h ? "checked" : ""} style="width:auto"> Open</label>
      <input type="time" class="day-close" value="${h ? h.close : "17:00"}" ${h ? "" : "disabled"}>
    </div>`;
  }).join("");
  $$(".day-on").forEach(cb => cb.onchange = () => {
    const row = cb.closest(".dayrow");
    row.querySelector(".day-open").disabled = !cb.checked;
    row.querySelector(".day-close").disabled = !cb.checked;
  });
}
function saveSetup() {
  db.settings.businessName = $("#sBizName").value.trim() || "Booked";
  db.settings.tagline = $("#sTagline").value.trim();
  db.settings.slotMinutes = Math.max(5, Number($("#sSlot").value) || 30);
  db.settings.bufferMinutes = Math.max(0, Number($("#sBuffer").value) || 0);
  db.settings.daysOff = $("#sDaysOff").value.split(",").map(s => s.trim()).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s));
  db.services = $$(".svcrow").map((row, i) => ({
    id: db.services[i]?.id || "svc" + Date.now() + i,
    name: row.querySelector(".svc-name").value.trim() || "Service",
    duration: Math.max(5, Number(row.querySelector(".svc-dur").value) || 30),
    price: Math.max(0, Number(row.querySelector(".svc-price").value) || 0)
  }));
  $$(".dayrow").forEach(row => {
    const i = row.dataset.day;
    db.settings.hours[i] = row.querySelector(".day-on").checked
      ? { open: row.querySelector(".day-open").value || "09:00", close: row.querySelector(".day-close").value || "17:00" }
      : null;
  });
  save(); applyBrand(); renderServices();
  $("#saveMsg").textContent = "Saved ✓";
  toast("Setup saved");
}
function applyBrand() {
  $("#brandName").textContent = db.settings.businessName;
  $("#brandTagline").textContent = db.settings.tagline;
  document.title = db.settings.businessName + " — Book";
}

/* ---------- nav & wiring ---------- */
async function showView(name) {
  $$(".view").forEach(v => v.classList.toggle("active", v.id === "view-" + name));
  $$(".bottomnav button").forEach(b => b.classList.toggle("on", b.dataset.view === name));
  if (API_URL && ["book", "bookings", "clients"].includes(name)) await refreshBookings();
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
$("#exportBtn").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: "application/json" }));
  a.download = "booked-backup.json"; a.click();
};
$("#importFile").onchange = async (e) => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    if (!data.settings || !Array.isArray(data.bookings)) throw new Error("bad file");
    db = Object.assign(structuredClone(DEFAULTS), data); save();
    applyBrand(); renderServices(); renderSetup(); toast("Backup imported");
  } catch (err) { toast("Could not import that file"); }
};
$("#resetBtn").onclick = () => {
  if (confirm("Delete all bookings, clients and setup in this browser?")) {
    localStorage.removeItem(KEY); db = load();
    applyBrand(); renderServices(); renderSetup(); toast("Reset done");
  }
};

applyBrand();
renderServices();
if (API_URL) refreshBookings().then(() => renderServices());
