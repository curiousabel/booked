# Booked — Simple Booking App

A small booking app for any business. Plain HTML/CSS/JavaScript, no build step, no dependencies. Bookings can sync through a **Google Sheet** (free backend), so clients booking on their phones show up for you and double-booking is blocked across devices.

## Run it

Double-click **`index.html`** — that's it.

Or serve it locally (nicer for testing on your phone on the same Wi-Fi):

```bash
cd booked-code
python3 -m http.server 8000
# open http://localhost:8000
```

For a public link, host the files on GitHub Pages (Settings → Pages → deploy from `main`).

## Connect the Google Sheets backend (recommended)

Without this, bookings only live in each visitor's own browser. With it, every booking lands in your Google Sheet and everyone sees the same taken slots.

Sheet: **Booked Bookings** — https://docs.google.com/spreadsheets/d/1fB7oGBmvRNWSqE_9YtL8yZ8QrU8Ds3usFYM9s1isHuk/edit
(tab `Bookings`, headers: `code, created_at, service, date, time, duration_min, price, name, phone, email, notes, status`)

1. Open the sheet above.
2. **Extensions → Apps Script**.
3. Delete any starter code, paste in everything from **`apps-script/Code.gs`**, and save.
4. **Deploy → New deployment → Web app**.
   - **Execute as:** Me
   - **Who has access:** Anyone
5. Authorize when Google asks, then **copy the web app URL** (ends in `/exec`).
6. Open **`app.js`** and paste the URL into the first line:
   ```js
   const API_URL = "https://script.google.com/macros/s/…/exec";
   ```
7. Commit/push to GitHub — GitHub Pages updates the live site automatically.

Test it: book a slot from your phone, then check the sheet — a new row appears. Try booking the same slot again; it should be blocked. Confirm/decline/cancel in the Bookings tab updates the `status` column.

> After editing `Code.gs` later, deploy a **new version** (Deploy → Manage deployments → edit → Version: New version), or the live URL keeps running the old code.

### Security note — read this

The Apps Script URL is not a password. **Anyone who has the link can book and can read the full bookings list** (names, phone numbers/emails, notes), and the owner tabs (Bookings / Clients / Setup) in the app are **not password-protected yet**. That's fine for getting started, but don't put anything sensitive in notes, and add owner login before using it for a real business with real client data. Settings and services still live in each browser's localStorage, so set them up on the device you manage from — clients see the defaults unless you edit the defaults in `app.js`.

## Features

**Clients (Book tab)** — under a minute, no account:
1. Pick a service (price + duration shown)
2. Pick a date (closed days, days off, and fully-booked days are disabled)
3. Pick an available time slot (taken/past slots disabled)
4. Name + phone/email, optional notes → confirmation with a booking code (e.g. `BK-7K2QX9`)

**Owner:**
- **Bookings** — Today / Upcoming / All, search, confirm / decline / cancel / complete, copy-ready reminder message
- **Clients** — auto-built from bookings: count, last visit, confirmed spend
- **Setup** — business name + tagline, services (name / duration / price), working days & hours, days off, slot length, buffer between bookings
- **Backup** — export/import all data as JSON, or reset

Double-booking the same slot is blocked (including overlaps from longer services and buffer time) — locally, and again on the server when the Sheets backend is connected. Sample services and Mon–Fri 9–5 hours are included — edit them in Setup.

## Files

| File | What |
|---|---|
| `index.html` | Page structure |
| `styles.css` | Modern minimal white design, mobile-first, bottom nav |
| `app.js` | All logic (availability, booking, owner views, setup) + `API_URL` |
| `apps-script/Code.gs` | Google Apps Script backend: reads/writes the Bookings sheet |

## How the backend works

- `GET ?action=bookings` returns all bookings as JSON — the app uses them for slot blocking and the owner Bookings/Clients views.
- `POST {action:"create", booking:{…}}` appends a row after checking for overlaps (lock-protected); returns `slot_taken` on conflict.
- `POST {action:"status", code, status}` updates a booking's status.
- If `API_URL` is empty, the app falls back to localStorage-only mode. If the sheet is unreachable, it toasts and keeps showing local data.

## Limits

- No accounts, payments, or email/SMS reminders yet.
- Owner view is not password-protected (see security note above).
- Settings/services are per-browser, not synced.
- Google Sheets is great for low volume; a busy business will outgrow it.

## Next steps

1. **Owner login** before exposing Bookings/Setup publicly.
2. **Reminders** via email/SMS on confirm + day-before.
3. **Payments/deposits** via Stripe if you want to charge at booking.
4. Or skip building: Square Appointments / Google Calendar booking page / Calendly give a public client link today.
