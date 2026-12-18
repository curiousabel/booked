# Booked — Simple Booking App

A small booking app for any business. Plain HTML/CSS/JavaScript, no build step, no dependencies. Bookings sync through a **Google Sheet** (free backend): clients book from any phone, slots block for everyone, you get emailed, and client details stay private behind an owner token.

Live: https://curiousabel.github.io/booked/ · Repo: https://github.com/curiousabel/booked

## Run it

Double-click **`index.html`**, or serve locally:

```bash
cd booked-code
python3 -m http.server 8000
# open http://localhost:8000
```

Public hosting: GitHub Pages (Settings → Pages → deploy from `main`).

## ⚠️ Redeploy steps for this P0+P1 upgrade (Abel — do these once)

The live Apps Script still runs the old, leaky code until you redeploy. The app code and the script must go live together.

1. Open the sheet: **Booked Bookings** — https://docs.google.com/spreadsheets/d/1fB7oGBmvRNWSqE_9YtL8yZ8QrU8Ds3usFYM9s1isHuk/edit
2. **Extensions → Apps Script**. Delete everything, paste in the new **`apps-script/Code.gs`** from the repo.
3. At the top of the pasted code, set:
   - `OWNER_TOKEN` = a long random secret (make one up, 20+ characters). **Only in Apps Script — never commit it to GitHub.**
   - `OWNER_EMAIL` = your email for booking alerts (or leave blank and set it later in the app's Setup — either works).
4. **Deploy → Manage deployments → ✏️ edit → Version: New version → Execute as: Me → Who has access: Anyone → Deploy.** Authorize Mail / Calendar / Drive when Google asks. (Editing alone does not update the live URL — the new version does.)
5. If the `/exec` URL changed, paste the new one into `API_URL` at the top of `app.js` and push. If it's the same URL, nothing to change.
6. Back in the Apps Script editor, select **`setupTriggers`** in the function dropdown and click **Run** once. This creates the hourly reminder trigger and the weekly backup trigger. Authorize again if asked.
7. Open the live site, tap **Owner** (top right), enter your owner token once. Owner tabs appear and stay unlocked on that device. (`?owner=1` on the URL also prompts.)
8. In **Setup**, set your real business name, services, prices, hours, owner email — then **Save setup**. It now saves to the sheet, so clients see it immediately.
9. Test: book from another phone/browser → you get an email, the client (if they gave email) gets a confirmation, and the slot shows taken for everyone. Confirm it in Bookings → a Google Calendar event appears.

### First-time backend setup (fresh copy)

Same as above, but **Deploy → New deployment → Web app** (Execute as: Me, Anyone), then paste the `/exec` URL into `API_URL` in `app.js`. The script creates the `Bookings`/`Settings` tabs and headers itself.

## Security model

- **Public** (`?action=busy`, `?action=settings`): taken date/time/duration and business/services/hours/policy only. No names, contacts, notes, codes, owner email, or calendar ID.
- **Owner** (full bookings, status changes, settings writes): requires the owner token. The app stores it only on your device.
- **Clients** cancel/reschedule with booking code + the phone/email they booked with, until the cutoff (default 24h). Guessing is throttled (10 tries/code/hour).
- Server validates everything: service/price/duration come from server settings (client can't fake $0), hours/days-off, lead time (default 2h), booking window (default 60 days), contact format, length caps, formula-injection stripping, honeypot field, max 3 active bookings per contact per day, server-generated codes.
- All times are **America/Toronto (Eastern)**, computed in that timezone on both client and server regardless of device timezone, and labelled Eastern.

## Features

**Clients (Book tab)** — under a minute, no account:
1. Pick a service (price + duration shown)
2. Pick a date (closed/full/outside-window days disabled)
3. Pick a time (taken/too-soon slots disabled, Eastern)
4. Name + phone/email (validated), optional notes → confirmation code, confirmation email if email given, Add to Google Calendar / .ics download
5. **Manage / cancel a booking** — code + contact → cancel or reschedule (cutoff applies)

**Owner** (tap Owner, enter token once):
- **Bookings** — Today / Upcoming / All, search, confirm / decline / cancel / complete, copy reminder. Confirm creates a Google Calendar event; cancel/decline deletes it; client gets emailed on status change.
- **Clients** — auto-built: count, last visit, confirmed spend.
- **Setup** — business name/tagline, owner email, calendar ID, services, hours, days off, slot/buffer, **policy**: lead time, booking window, cancel cutoff, auto-confirm on/off, policy text. **Saves to the sheet — clients see changes immediately.**
- **Backup** — export pulls full sheet data as JSON; import restores setup (then Save to push to sheet); weekly automatic sheet copy in Drive via trigger; Lock owner mode.

**Automatic (Apps Script triggers):**
- Email to owner on every new booking, cancellation, reschedule
- Confirmation/status/reminder emails to clients with email on file
- Day-before reminder emails + owner today/tomorrow digest (from 7am Eastern, once daily)
- Weekly backup copy of the spreadsheet

Sample services (Quick visit $40 / Standard $75 / Full session $110) and Mon–Fri 9–5 hours ship as defaults until real data is saved in Setup.

## Files

| File | What |
|---|---|
| `index.html` | Page structure, OG/meta/favicon |
| `styles.css` | Modern minimal white + gold, mobile-first, bottom nav |
| `app.js` | All logic + `API_URL` |
| `apps-script/Code.gs` | Apps Script backend (paste into the sheet) |
| `UPGRADES.md` | Audit list (P0/P1 done in this upgrade; P2 remains) |

## How the backend works

- `GET ?action=busy` — public taken slots. `GET ?action=settings` — public settings/services.
- `GET ?action=bookings&token=…` — owner full bookings + settings.
- `POST create / status / settings / manage_lookup / manage_cancel / manage_reschedule` — see header comment in `Code.gs`.
- Settings live as JSON in the sheet's `Settings` tab (B1). Bookings tab gains `calendar_event_id` and `reminder_sent` columns automatically.
- If `API_URL` is empty, the app runs localStorage-only (owner token still gates the tabs, manage/cancel works locally, no email/calendar).

## Limits / next (P2)

- Email only — SMS reminders need a paid service (e.g. Twilio).
- No payments/deposits yet (Stripe links are the easy next step).
- One calendar/business; multi-staff not built.
- Google Sheets/Apps Script quotas suit low volume; move to Supabase/Firebase when busy.
- Delete the old test booking row in the sheet when ready.
