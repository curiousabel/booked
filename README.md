# Booked — Simple Booking App

A small booking app for any business. Plain HTML/CSS/JavaScript, no build step, no dependencies.

## Run it

Double-click **`index.html`** — that's it.

Or serve it locally (nicer for testing on your phone on the same Wi-Fi):

```bash
cd booked-code
python3 -m http.server 8000
# open http://localhost:8000
```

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

Double-booking the same slot is blocked (including overlaps from longer services and buffer time). Sample services and Mon–Fri 9–5 hours are included — edit them in Setup.

## Files

| File | What |
|---|---|
| `index.html` | Page structure |
| `styles.css` | Modern minimal white design, mobile-first, bottom nav |
| `app.js` | All logic (availability, booking, owner views, setup) |

## Limits — read this before real use

Data is stored in **localStorage in one browser on one device**:

- Clients booking on *their* phones will **not** see your bookings, and you won't see theirs — each browser has its own separate data.
- Clearing browser data deletes everything (use Export backup regularly).
- No accounts, payments, email/SMS reminders, or multi-staff calendars.

This package is a working prototype / single-device tool (e.g. front-desk tablet).

## Next steps for real hosting

1. **Host the files** anywhere static: GitHub Pages, Netlify, Vercel, Cloudflare Pages.
2. **Add a shared backend** so all devices see the same bookings — e.g. Supabase or Firebase (database + auth), or a small Node/Express + SQLite/Postgres API. Move `bookings`, `services`, and `settings` server-side; keep the same UI.
3. **Owner login** before exposing Bookings/Setup publicly.
4. **Reminders** via email (Resend/SendGrid) or SMS (Twilio) on confirm + day-before.
5. **Payments/deposits** via Stripe if you want to charge at booking.
6. Or skip building: Square Appointments / Google Calendar booking page / Calendly give a public client link today.
