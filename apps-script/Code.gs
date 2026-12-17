/**
 * Booked — Google Sheets backend (Google Apps Script web app)
 *
 * Sheet: "Booked Bookings"
 * Tab:   "Bookings"
 * Headers (row 1): code, created_at, service, date, time, duration_min,
 *                  price, name, phone, email, notes, status
 *
 * Deploy: Extensions > Apps Script > paste this file >
 *         Deploy > New deployment > Web app >
 *         Execute as: Me, Who has access: Anyone.
 * Copy the web app URL into API_URL at the top of app.js.
 *
 * API:
 *   GET  ?action=bookings           -> { ok:true, bookings:[ {...}, ... ] }
 *   POST { action:"create", booking:{ code, service, date, time,
 *          duration_min, price, name, phone, email, notes, status,
 *          buffer_min } }
 *        -> { ok:true, code }  or  { ok:false, error:"slot_taken" }
 *   POST { action:"status", code, status }
 *        -> { ok:true }  or  { ok:false, error:"not_found" }
 *
 * The client sends POST bodies as text/plain JSON to avoid a CORS
 * preflight (Apps Script web apps don't answer OPTIONS requests).
 */

var SHEET_ID = "1fB7oGBmvRNWSqE_9YtL8yZ8QrU8Ds3usFYM9s1isHuk";
var TAB_NAME = "Bookings";
var HEADERS = ["code", "created_at", "service", "date", "time",
  "duration_min", "price", "name", "phone", "email", "notes", "status"];

function getSheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sheet = ss.getSheetByName(TAB_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(TAB_NAME);
    sheet.appendRow(HEADERS);
  }
  return sheet;
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/** Read every booking row as an object keyed by the header names. */
function readBookings_() {
  var sheet = getSheet_();
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (!row[0] && !row[3]) continue; // skip blank rows
    var obj = { _row: r + 1 }; // 1-based sheet row, for status updates
    for (var c = 0; c < headers.length; c++) {
      var v = row[c];
      // Sheets may hand back Date objects for date/time cells; normalize.
      if (v instanceof Date) {
        var key = headers[c];
        if (key === "date") {
          v = Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
        } else if (key === "time") {
          v = Utilities.formatDate(v, Session.getScriptTimeZone(), "HH:mm");
        } else {
          v = v.toISOString();
        }
      }
      obj[headers[c]] = v;
    }
    out.push(obj);
  }
  return out;
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || "bookings";
  if (action === "bookings") {
    var bookings = readBookings_().map(function (b) {
      var copy = {};
      HEADERS.forEach(function (h) { copy[h] = b[h]; });
      return copy;
    });
    return json_({ ok: true, bookings: bookings });
  }
  return json_({ ok: false, error: "unknown_action" });
}

function toMin_(t) {
  var parts = String(t).split(":");
  return Number(parts[0]) * 60 + Number(parts[1] || 0);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.action === "create") return createBooking_(body.booking || {});
    if (body.action === "status") return updateStatus_(body.code, body.status);
    return json_({ ok: false, error: "unknown_action" });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function createBooking_(b) {
  var date = String(b.date || "");
  var time = String(b.time || "");
  var duration = Number(b.duration_min) || 30;
  var buffer = Number(b.buffer_min) || 0;
  if (!date || !time) return json_({ ok: false, error: "missing_date_time" });

  var start = toMin_(time);
  var end = start + duration;

  var existing = readBookings_();
  for (var i = 0; i < existing.length; i++) {
    var x = existing[i];
    if (String(x.date) !== date) continue;
    var st = String(x.status || "").toLowerCase();
    if (st === "cancelled" || st === "declined") continue;
    var a = toMin_(x.time);
    var z = a + (Number(x.duration_min) || 30) + buffer;
    if (start < z && a < end + buffer) {
      return json_({ ok: false, error: "slot_taken" });
    }
  }

  var code = String(b.code || "");
  if (!code) {
    code = "BK-" + Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  getSheet_().appendRow([
    code,
    b.created_at || new Date().toISOString(),
    b.service || "",
    date,
    time,
    duration,
    Number(b.price) || 0,
    b.name || "",
    b.phone || "",
    b.email || "",
    b.notes || "",
    b.status || "pending"
  ]);
  return json_({ ok: true, code: code });
}

function updateStatus_(code, status) {
  var bookings = readBookings_();
  for (var i = 0; i < bookings.length; i++) {
    if (String(bookings[i].code) === String(code)) {
      var statusCol = HEADERS.indexOf("status") + 1; // 1-based
      getSheet_().getRange(bookings[i]._row, statusCol).setValue(status);
      return json_({ ok: true, code: code, status: status });
    }
  }
  return json_({ ok: false, error: "not_found" });
}
