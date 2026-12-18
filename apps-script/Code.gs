/**
 * Booked — Google Sheets backend (Google Apps Script web app)
 * P0+P1: privacy, settings sync, validation, notifications, reminders,
 * calendar, client cancel/reschedule, backup.
 *
 * SETUP (in the copy pasted into Apps Script ONLY — never commit secrets):
 *   1. Set OWNER_TOKEN below to a long random secret.
 *      (Or set Script Property OWNER_TOKEN — that wins over the constant.)
 *   2. Set OWNER_EMAIL below (or Script Property OWNER_EMAIL, or the
 *      owner-email field in the app Setup — Setup value is stored in the
 *      sheet and never sent to the public).
 *   3. Deploy > Manage deployments > edit > Version: New version >
 *      Execute as: Me, Who has access: Anyone > Deploy.
 *   4. Run setupTriggers() once from the editor (hourly reminders +
 *      weekly backup) and authorize Mail/Calendar/Drive when asked.
 *
 * API:
 *   GET  ?action=busy            public: taken date/time/duration only
 *   GET  ?action=settings        public: business/services/hours/policy
 *                                (owner email/calendar id stripped)
 *   GET  ?action=bookings&token= owner only: full bookings + settings
 *   POST {action:"create", booking:{service,date,time,name,phone,email,
 *          notes,website(honeypot)}}  -> server sets code/price/duration/
 *          status; {ok:true,code,status} | {ok:false,error}
 *   POST {action:"status", code, status, owner_token}        owner only
 *   POST {action:"settings", settings, services, owner_token} owner only
 *   POST {action:"manage_lookup", code, contact}  client, code+contact
 *   POST {action:"manage_cancel", code, contact}  client, cutoff applies
 *   POST {action:"manage_reschedule", code, contact, date, time}
 *
 * POST bodies are text/plain JSON (Apps Script can't answer CORS preflight).
 * All booking times are America/Toronto wall-clock ("Eastern").
 */

var OWNER_TOKEN = "CHANGE_ME_TO_A_LONG_RANDOM_SECRET";
var OWNER_EMAIL = ""; // e.g. "you@example.com" — or set in app Setup
var SHEET_ID = "1fB7oGBmvRNWSqE_9YtL8yZ8QrU8Ds3usFYM9s1isHuk";
var TAB_NAME = "Bookings";
var SETTINGS_TAB = "Settings";
var TZ = "America/Toronto";
var HEADERS = ["code", "created_at", "service", "date", "time",
  "duration_min", "price", "name", "phone", "email", "notes", "status",
  "calendar_event_id", "reminder_sent"];
var STATUSES = ["pending", "confirmed", "declined", "cancelled", "completed"];

var DEFAULT_SETTINGS = {
  businessName: "Booked",
  tagline: "Book in under a minute",
  timezone: TZ,
  slotMinutes: 30,
  bufferMinutes: 0,
  daysOff: [],
  hours: {
    "0": null,
    "1": { open: "09:00", close: "17:00" },
    "2": { open: "09:00", close: "17:00" },
    "3": { open: "09:00", close: "17:00" },
    "4": { open: "09:00", close: "17:00" },
    "5": { open: "09:00", close: "17:00" },
    "6": null
  },
  leadTimeHours: 2,
  bookingWindowDays: 60,
  autoConfirm: false,
  cancelCutoffHours: 24,
  policyText: "Please give at least 24 hours notice to cancel or reschedule.",
  ownerEmail: "",
  calendarId: ""
};
var DEFAULT_SERVICES = [
  { id: "svc1", name: "Quick visit", duration: 30, price: 40 },
  { id: "svc2", name: "Standard appointment", duration: 60, price: 75 },
  { id: "svc3", name: "Full session", duration: 90, price: 110 }
];

/* ---------- config / auth ---------- */
function prop_(key) {
  try { return PropertiesService.getScriptProperties().getProperty(key) || ""; }
  catch (e) { return ""; }
}
function ownerToken_() { return prop_("OWNER_TOKEN") || OWNER_TOKEN; }
function isOwner_(token) {
  var t = ownerToken_();
  return !!token && t && t !== "CHANGE_ME_TO_A_LONG_RANDOM_SECRET" &&
    String(token) === t;
}
function ownerEmail_(settings) {
  return prop_("OWNER_EMAIL") || OWNER_EMAIL ||
    (settings && settings.ownerEmail) || "";
}

/* ---------- sheet helpers ---------- */
function ss_() { return SpreadsheetApp.openById(SHEET_ID); }
function getSheet_() {
  var ss = ss_();
  var sheet = ss.getSheetByName(TAB_NAME);
  if (!sheet) { sheet = ss.insertSheet(TAB_NAME); sheet.appendRow(HEADERS); }
  ensureHeaders_(sheet);
  return sheet;
}
function ensureHeaders_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var row = sheet.getRange(1, 1, 1, lastCol).getValues()[0]
    .map(function (h) { return String(h).trim(); });
  HEADERS.forEach(function (h, i) {
    if (row[i] !== h) sheet.getRange(1, i + 1).setValue(h);
  });
  try { sheet.setFrozenRows(1); } catch (e) {}
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
function readBookings_() {
  var sheet = getSheet_();
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (!row[0] && !row[3]) continue;
    var obj = { _row: r + 1 };
    for (var c = 0; c < headers.length; c++) {
      var v = row[c];
      if (v instanceof Date) {
        var key = headers[c];
        if (key === "date") v = Utilities.formatDate(v, TZ, "yyyy-MM-dd");
        else if (key === "time") v = Utilities.formatDate(v, TZ, "HH:mm");
        else v = v.toISOString();
      }
      obj[headers[c]] = v;
    }
    out.push(obj);
  }
  return out;
}
function setCell_(row, header, value) {
  getSheet_().getRange(row, HEADERS.indexOf(header) + 1).setValue(value);
}
function publicBooking_(b) {
  var copy = {};
  HEADERS.forEach(function (h) { copy[h] = b[h] == null ? "" : b[h]; });
  return copy;
}

/* ---------- settings ---------- */
function readSettings_() {
  var settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  var services = JSON.parse(JSON.stringify(DEFAULT_SERVICES));
  try {
    var sheet = ss_().getSheetByName(SETTINGS_TAB);
    if (sheet) {
      var raw = sheet.getRange("B1").getValue();
      if (raw) {
        var parsed = JSON.parse(String(raw));
        if (parsed.settings) settings = mergeSettings_(settings, parsed.settings);
        if (parsed.services && parsed.services.length) {
          services = sanitizeServices_(parsed.services);
        }
      }
    }
  } catch (e) { /* fall back to defaults */ }
  settings.timezone = TZ;
  return { settings: settings, services: services };
}
function mergeSettings_(base, over) {
  Object.keys(base).forEach(function (k) {
    if (over[k] !== undefined && over[k] !== null) base[k] = over[k];
  });
  return base;
}
function sanitizeServices_(list) {
  return (list || []).slice(0, 50).map(function (s, i) {
    return {
      id: clean_(s.id, 40) || ("svc" + (i + 1)),
      name: clean_(s.name, 80) || "Service",
      duration: clamp_(Number(s.duration) || 30, 5, 480),
      price: clamp_(Number(s.price) || 0, 0, 100000)
    };
  }).filter(function (s) { return s.name; });
}
function sanitizeSettings_(s) {
  var base = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  s = s || {};
  base.businessName = clean_(s.businessName, 80) || "Booked";
  base.tagline = clean_(s.tagline, 120);
  base.slotMinutes = clamp_(Number(s.slotMinutes) || 30, 5, 240);
  base.bufferMinutes = clamp_(Number(s.bufferMinutes) || 0, 0, 240);
  base.daysOff = (Array.isArray(s.daysOff) ? s.daysOff : [])
    .filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d)); })
    .slice(0, 365);
  for (var d = 0; d < 7; d++) {
    var h = s.hours && (s.hours[d] || s.hours[String(d)]);
    base.hours[String(d)] = (h && /^\d{2}:\d{2}$/.test(h.open || "") &&
      /^\d{2}:\d{2}$/.test(h.close || "") && toMin_(h.open) < toMin_(h.close))
      ? { open: h.open, close: h.close } : null;
  }
  base.leadTimeHours = clamp_(Number(s.leadTimeHours), 0, 168, 2);
  base.bookingWindowDays = clamp_(Number(s.bookingWindowDays) || 60, 1, 365);
  base.autoConfirm = !!s.autoConfirm;
  base.cancelCutoffHours = clamp_(Number(s.cancelCutoffHours), 0, 168, 24);
  base.policyText = clean_(s.policyText, 500);
  base.ownerEmail = validEmail_(s.ownerEmail) ? String(s.ownerEmail).trim() : "";
  base.calendarId = clean_(s.calendarId, 200);
  base.timezone = TZ;
  return base;
}
function saveSettings_(settings, services) {
  var ss = ss_();
  var sheet = ss.getSheetByName(SETTINGS_TAB) || ss.insertSheet(SETTINGS_TAB);
  sheet.getRange("A1").setValue("settings_json");
  sheet.getRange("B1").setValue(JSON.stringify({
    settings: sanitizeSettings_(settings),
    services: sanitizeServices_(services)
  }));
}
function publicSettings_(cfg) {
  var s = JSON.parse(JSON.stringify(cfg.settings));
  delete s.ownerEmail;
  delete s.calendarId;
  return { settings: s, services: cfg.services };
}

/* ---------- validation helpers ---------- */
function clamp_(n, lo, hi, dflt) {
  if (isNaN(n)) n = (dflt === undefined ? lo : dflt);
  return Math.min(hi, Math.max(lo, n));
}
function clean_(v, max) {
  var s = String(v == null ? "" : v).trim().slice(0, max || 200);
  while (/^[=+\-@\t\r]/.test(s)) s = s.slice(1).trim();
  return s;
}
function validEmail_(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || "").trim());
}
function validPhone_(v) {
  var s = String(v || "").trim();
  if (!/^\+?[0-9\s().-]+$/.test(s)) return false;
  var digits = s.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}
function toMin_(t) {
  var p = String(t).split(":");
  return Number(p[0]) * 60 + Number(p[1] || 0);
}
function nowToronto_() {
  var now = new Date();
  return {
    date: Utilities.formatDate(now, TZ, "yyyy-MM-dd"),
    minutes: Number(Utilities.formatDate(now, TZ, "HH")) * 60 +
      Number(Utilities.formatDate(now, TZ, "mm"))
  };
}
function dayDiff_(fromIso, toIso) {
  function utc(s) { var p = s.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  return Math.round((utc(toIso) - utc(fromIso)) / 86400000);
}
function dowOf_(iso) {
  var p = iso.split("-");
  return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)).getUTCDay();
}
function hoursUntil_(date, time) {
  var now = nowToronto_();
  return dayDiff_(now.date, date) * 24 + (toMin_(time) - now.minutes) / 60;
}
function validateSlot_(cfg, date, time, duration, ignoreLead) {
  var s = cfg.settings;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return "invalid_date_time";
  }
  var now = nowToronto_();
  var diff = dayDiff_(now.date, date);
  if (diff < 0) return "date_in_past";
  if (diff > s.bookingWindowDays) return "outside_booking_window";
  if (!ignoreLead && hoursUntil_(date, time) < s.leadTimeHours) {
    return "too_soon";
  }
  if (s.daysOff.indexOf(date) !== -1) return "closed_that_day";
  var h = s.hours[String(dowOf_(date))];
  if (!h) return "closed_that_day";
  var start = toMin_(time);
  if (start < toMin_(h.open) || start + duration > toMin_(h.close)) {
    return "outside_hours";
  }
  return null;
}
function overlaps_(bookings, date, start, duration, buffer, excludeCode) {
  var end = start + duration;
  for (var i = 0; i < bookings.length; i++) {
    var x = bookings[i];
    if (String(x.date) !== date) continue;
    if (excludeCode && String(x.code) === String(excludeCode)) continue;
    var st = String(x.status || "").toLowerCase();
    if (st === "cancelled" || st === "declined" || st === "completed") continue;
    var a = toMin_(x.time);
    var z = a + (Number(x.duration_min) || 30) + buffer;
    if (start < z && a < end + buffer) return true;
  }
  return false;
}
function makeCode_(existing) {
  var alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  for (var tries = 0; tries < 50; tries++) {
    var code = "BK-";
    for (var i = 0; i < 6; i++) {
      code += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    var clash = existing.some(function (b) { return String(b.code) === code; });
    if (!clash) return code;
  }
  return "BK-" + Date.now().toString(36).toUpperCase().slice(-6);
}

/* ---------- email / calendar ---------- */
function fmtWhen_(b) { return b.date + " at " + b.time + " Eastern"; }
function sendMail_(to, subject, body) {
  if (!to || !validEmail_(to)) return;
  try { MailApp.sendEmail(to, subject, body); } catch (e) {}
}
function notifyCreated_(cfg, b) {
  var biz = cfg.settings.businessName;
  sendMail_(ownerEmail_(cfg.settings),
    "New booking " + b.code + " — " + b.service + " " + fmtWhen_(b),
    b.name + " booked " + b.service + " on " + fmtWhen_(b) +
    " (" + b.duration_min + " min, $" + b.price + ").\n" +
    "Contact: " + (b.phone || b.email) + "\nStatus: " + b.status +
    (b.notes ? "\nNotes: " + b.notes : "") + "\nCode: " + b.code);
  if (b.email) {
    sendMail_(b.email,
      (b.status === "confirmed" ? "You're booked" : "Booking received") +
        " — " + biz + " " + b.code,
      "Hi " + b.name + ",\n\n" +
      (b.status === "confirmed" ? "You're booked for "
        : "We received your booking request for ") +
      b.service + " on " + fmtWhen_(b) + " (" + b.duration_min +
      " min, $" + b.price + ").\nYour code: " + b.code + "\n" +
      (cfg.settings.policyText ? cfg.settings.policyText + "\n" : "") +
      "To cancel or reschedule, use Manage booking on the booking page " +
      "with your code and this email.\n\n— " + biz);
  }
}
function calendarFor_(cfg) {
  try {
    if (cfg.settings.calendarId) {
      var cal = CalendarApp.getCalendarById(cfg.settings.calendarId);
      if (cal) return cal;
    }
    return CalendarApp.getDefaultCalendar();
  } catch (e) { return null; }
}
function torontoDate_(date, time) {
  var guess = new Date(date + "T" + time + ":00Z");
  var shown = Utilities.formatDate(guess, TZ, "yyyy-MM-dd HH:mm");
  var want = date + " " + time;
  var diffMin = (Date.parse(want.replace(" ", "T") + ":00Z") -
    Date.parse(shown.replace(" ", "T") + ":00Z")) / 60000;
  return new Date(guess.getTime() + diffMin * 60000);
}
function calendarCreate_(cfg, b) {
  var cal = calendarFor_(cfg);
  if (!cal) return "";
  try {
    var start = torontoDate_(String(b.date), String(b.time).slice(0, 5));
    var end = new Date(start.getTime() + (Number(b.duration_min) || 30) * 60000);
    var ev = cal.createEvent(
      b.service + " — " + b.name + " (" + b.code + ")", start, end,
      { description: "Booked via Booked.\nContact: " +
          (b.phone || b.email || "") +
          (b.notes ? "\nNotes: " + b.notes : "") });
    return ev.getId();
  } catch (e) { return ""; }
}
function calendarDelete_(cfg, b) {
  if (!b.calendar_event_id) return;
  var cal = calendarFor_(cfg);
  if (!cal) return;
  try {
    var ev = cal.getEventById(String(b.calendar_event_id));
    if (ev) ev.deleteEvent();
  } catch (e) {}
}

/* ---------- HTTP ---------- */
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "busy";
  var cfg = readSettings_();
  if (action === "busy") {
    var busy = readBookings_()
      .filter(function (b) {
        var st = String(b.status || "").toLowerCase();
        return st === "pending" || st === "confirmed";
      })
      .map(function (b) {
        return { date: b.date, time: String(b.time).slice(0, 5),
          duration_min: Number(b.duration_min) || 30, status: b.status };
      });
    return json_({ ok: true, busy: busy });
  }
  if (action === "settings") {
    var pub = publicSettings_(cfg);
    return json_({ ok: true, settings: pub.settings, services: pub.services });
  }
  if (action === "bookings") {
    if (!isOwner_(e && e.parameter && e.parameter.token)) {
      return json_({ ok: false, error: "unauthorized" });
    }
    return json_({ ok: true,
      bookings: readBookings_().map(publicBooking_),
      settings: cfg.settings, services: cfg.services });
  }
  return json_({ ok: false, error: "unknown_action" });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.action === "create") return createBooking_(body.booking || {});
    if (body.action === "status") {
      if (!isOwner_(body.owner_token)) {
        return json_({ ok: false, error: "unauthorized" });
      }
      return updateStatus_(body.code, body.status);
    }
    if (body.action === "settings") {
      if (!isOwner_(body.owner_token)) {
        return json_({ ok: false, error: "unauthorized" });
      }
      saveSettings_(body.settings, body.services);
      var cfg = readSettings_();
      return json_({ ok: true, settings: cfg.settings, services: cfg.services });
    }
    if (body.action === "manage_lookup") return manageLookup_(body);
    if (body.action === "manage_cancel") return manageCancel_(body);
    if (body.action === "manage_reschedule") return manageReschedule_(body);
    return json_({ ok: false, error: "unknown_action" });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function createBooking_(b) {
  if (b.website) return json_({ ok: false, error: "invalid" });
  var cfg = readSettings_();
  var service = null;
  for (var i = 0; i < cfg.services.length; i++) {
    if (cfg.services[i].name === clean_(b.service, 80) ||
        cfg.services[i].id === clean_(b.service_id, 40)) {
      service = cfg.services[i]; break;
    }
  }
  if (!service) return json_({ ok: false, error: "unknown_service" });
  var name = clean_(b.name, 80);
  var phone = clean_(b.phone, 30);
  var email = clean_(b.email, 120).toLowerCase();
  var notes = clean_(b.notes, 500);
  var date = String(b.date || "");
  var time = String(b.time || "").slice(0, 5);
  if (!name) return json_({ ok: false, error: "name_required" });
  if (email && !validEmail_(email)) return json_({ ok: false, error: "invalid_email" });
  if (phone && !validPhone_(phone)) return json_({ ok: false, error: "invalid_phone" });
  if (!email && !phone) return json_({ ok: false, error: "contact_required" });
  var slotErr = validateSlot_(cfg, date, time, service.duration, false);
  if (slotErr) return json_({ ok: false, error: slotErr });
  var existing = readBookings_();
  var contact = email || phone.replace(/\D/g, "");
  var sameDay = existing.filter(function (x) {
    var st = String(x.status || "").toLowerCase();
    if (st !== "pending" && st !== "confirmed") return false;
    if (String(x.date) !== date) return false;
    var xc = String(x.email || "").toLowerCase() ||
      String(x.phone || "").replace(/\D/g, "");
    return xc === contact;
  }).length;
  if (sameDay >= 3) return json_({ ok: false, error: "too_many_bookings" });
  if (overlaps_(existing, date, toMin_(time), service.duration,
      cfg.settings.bufferMinutes, null)) {
    return json_({ ok: false, error: "slot_taken" });
  }
  var booking = {
    code: makeCode_(existing),
    created_at: new Date().toISOString(),
    service: service.name, date: date, time: time,
    duration_min: service.duration, price: service.price,
    name: name, phone: phone, email: email, notes: notes,
    status: cfg.settings.autoConfirm ? "confirmed" : "pending",
    calendar_event_id: "", reminder_sent: ""
  };
  if (booking.status === "confirmed") {
    booking.calendar_event_id = calendarCreate_(cfg, booking);
  }
  getSheet_().appendRow(HEADERS.map(function (h) { return booking[h]; }));
  notifyCreated_(cfg, booking);
  return json_({ ok: true, code: booking.code, status: booking.status,
    price: booking.price, duration_min: booking.duration_min });
}

function findBooking_(code) {
  var bookings = readBookings_();
  for (var i = 0; i < bookings.length; i++) {
    if (String(bookings[i].code) === String(code)) return bookings[i];
  }
  return null;
}
function updateStatus_(code, status) {
  status = String(status || "").toLowerCase();
  if (STATUSES.indexOf(status) === -1) {
    return json_({ ok: false, error: "invalid_status" });
  }
  var b = findBooking_(code);
  if (!b) return json_({ ok: false, error: "not_found" });
  var cfg = readSettings_();
  setCell_(b._row, "status", status);
  if (status === "confirmed" && !b.calendar_event_id) {
    setCell_(b._row, "calendar_event_id", calendarCreate_(cfg, b));
  }
  if ((status === "cancelled" || status === "declined") && b.calendar_event_id) {
    calendarDelete_(cfg, b);
    setCell_(b._row, "calendar_event_id", "");
  }
  if (b.email && (status === "confirmed" || status === "declined" ||
      status === "cancelled")) {
    sendMail_(b.email,
      "Booking " + status + " — " + cfg.settings.businessName + " " + b.code,
      "Hi " + b.name + ", your " + b.service + " on " + fmtWhen_(b) +
      " is " + status + ". Code: " + b.code + "\n\n— " +
      cfg.settings.businessName);
  }
  return json_({ ok: true, code: code, status: status });
}

/* ---------- client manage (code + contact) ---------- */
function manageAuth_(body) {
  var code = clean_(body.code, 20).toUpperCase();
  var contact = String(body.contact || "").trim().toLowerCase();
  try {
    var cache = CacheService.getScriptCache();
    var key = "manage_" + code;
    var n = Number(cache.get(key) || 0);
    if (n >= 10) return { error: "too_many_attempts" };
    cache.put(key, String(n + 1), 3600);
  } catch (e) {}
  var b = findBooking_(code);
  if (!b) return { error: "not_found" };
  var email = String(b.email || "").toLowerCase();
  var phoneDigits = String(b.phone || "").replace(/\D/g, "");
  var givenDigits = contact.replace(/\D/g, "");
  var match = (email && contact === email) ||
    (phoneDigits && givenDigits && phoneDigits === givenDigits);
  if (!match) return { error: "not_found" };
  return { booking: b };
}
function manageSummary_(b) {
  return { code: b.code, service: b.service, date: b.date,
    time: String(b.time).slice(0, 5), duration_min: b.duration_min,
    price: b.price, name: b.name, status: b.status };
}
function manageLookup_(body) {
  var auth = manageAuth_(body);
  if (auth.error) return json_({ ok: false, error: auth.error });
  return json_({ ok: true, booking: manageSummary_(auth.booking) });
}
function cutoffOk_(cfg, b) {
  return hoursUntil_(String(b.date), String(b.time).slice(0, 5)) >=
    cfg.settings.cancelCutoffHours;
}
function manageCancel_(body) {
  var auth = manageAuth_(body);
  if (auth.error) return json_({ ok: false, error: auth.error });
  var b = auth.booking, cfg = readSettings_();
  if (["cancelled", "declined", "completed"].indexOf(
      String(b.status).toLowerCase()) !== -1) {
    return json_({ ok: false, error: "already_" + b.status });
  }
  if (!cutoffOk_(cfg, b)) return json_({ ok: false, error: "too_late_to_cancel" });
  setCell_(b._row, "status", "cancelled");
  if (b.calendar_event_id) {
    calendarDelete_(cfg, b);
    setCell_(b._row, "calendar_event_id", "");
  }
  sendMail_(ownerEmail_(cfg.settings),
    "Booking cancelled " + b.code + " — " + b.service + " " + fmtWhen_(b),
    b.name + " cancelled " + b.service + " on " + fmtWhen_(b) + ".");
  if (b.email) {
    sendMail_(b.email, "Booking cancelled — " + b.code,
      "Hi " + b.name + ", your " + b.service + " on " + fmtWhen_(b) +
      " has been cancelled.\n\n— " + cfg.settings.businessName);
  }
  return json_({ ok: true, code: b.code, status: "cancelled" });
}
function manageReschedule_(body) {
  var auth = manageAuth_(body);
  if (auth.error) return json_({ ok: false, error: auth.error });
  var b = auth.booking, cfg = readSettings_();
  if (["cancelled", "declined", "completed"].indexOf(
      String(b.status).toLowerCase()) !== -1) {
    return json_({ ok: false, error: "already_" + b.status });
  }
  if (!cutoffOk_(cfg, b)) {
    return json_({ ok: false, error: "too_late_to_reschedule" });
  }
  var date = String(body.date || "");
  var time = String(body.time || "").slice(0, 5);
  var duration = Number(b.duration_min) || 30;
  var slotErr = validateSlot_(cfg, date, time, duration, false);
  if (slotErr) return json_({ ok: false, error: slotErr });
  if (overlaps_(readBookings_(), date, toMin_(time), duration,
      cfg.settings.bufferMinutes, b.code)) {
    return json_({ ok: false, error: "slot_taken" });
  }
  setCell_(b._row, "date", date);
  setCell_(b._row, "time", time);
  setCell_(b._row, "reminder_sent", "");
  var moved = { code: b.code, service: b.service, date: date, time: time,
    duration_min: duration, price: b.price, name: b.name,
    phone: b.phone, email: b.email, notes: b.notes, status: b.status };
  if (b.calendar_event_id) {
    calendarDelete_(cfg, b);
    setCell_(b._row, "calendar_event_id",
      String(b.status).toLowerCase() === "confirmed"
        ? calendarCreate_(cfg, moved) : "");
  }
  sendMail_(ownerEmail_(cfg.settings),
    "Booking rescheduled " + b.code + " — now " + fmtWhen_(moved),
    b.name + " moved " + b.service + " to " + fmtWhen_(moved) + ".");
  if (b.email) {
    sendMail_(b.email, "Booking rescheduled — " + b.code,
      "Hi " + b.name + ", your " + b.service + " is now on " +
      fmtWhen_(moved) + ". Code: " + b.code + "\n\n— " +
      cfg.settings.businessName);
  }
  return json_({ ok: true, booking: manageSummary_(moved) });
}

/* ---------- reminders, backup, triggers ---------- */
function sendReminders() {
  var cfg = readSettings_();
  var now = nowToronto_();
  var tomorrow = Utilities.formatDate(
    new Date(Date.parse(now.date + "T12:00:00Z") + 86400000),
    "UTC", "yyyy-MM-dd");
  var bookings = readBookings_();
  bookings.forEach(function (b) {
    var st = String(b.status || "").toLowerCase();
    if ((st === "confirmed" || st === "pending") &&
        String(b.date) === tomorrow && b.email &&
        String(b.reminder_sent || "") !== tomorrow) {
      sendMail_(b.email,
        "Reminder: " + b.service + " tomorrow — " + cfg.settings.businessName,
        "Hi " + b.name + ", reminder: " + b.service + " tomorrow, " +
        fmtWhen_(b) + ". Code: " + b.code + "\n" +
        (cfg.settings.policyText || "") + "\n\n— " + cfg.settings.businessName);
      setCell_(b._row, "reminder_sent", tomorrow);
    }
  });
  var props = PropertiesService.getScriptProperties();
  if (now.minutes >= 7 * 60 &&
      props.getProperty("lastDigestDate") !== now.date) {
    props.setProperty("lastDigestDate", now.date);
    var lines = bookings.filter(function (b) {
      var st = String(b.status || "").toLowerCase();
      return (st === "pending" || st === "confirmed") &&
        (String(b.date) === now.date || String(b.date) === tomorrow);
    }).sort(function (a, b2) {
      return (a.date + a.time).localeCompare(b2.date + b2.time);
    }).map(function (b) {
      return b.date + " " + String(b.time).slice(0, 5) + " — " + b.service +
        " — " + b.name + " (" + (b.phone || b.email) + ") [" + b.status +
        "] " + b.code;
    });
    if (lines.length) {
      sendMail_(ownerEmail_(cfg.settings),
        cfg.settings.businessName + " — today/tomorrow (" + lines.length + ")",
        lines.join("\n"));
    }
  }
}
function backupSheet() {
  var stamp = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
  DriveApp.getFileById(SHEET_ID).makeCopy("Booked Bookings backup " + stamp);
}
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (["sendReminders", "backupSheet"].indexOf(t.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger("sendReminders").timeBased().everyHours(1).create();
  ScriptApp.newTrigger("backupSheet").timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(3).create();
}
