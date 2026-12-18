# Booked — Upgrade & Change List

Audited 2026-12-17 against `booked-code/` (live on GitHub Pages, Sheets backend working, test booking confirmed) and the prepared secured version in `proactivity/booked-secure/`.

**Current state in one line:** clients can book, bookings land in the sheet, double-booking is blocked server-side — but the public backend leaks every client's details, settings don't reach clients, and nobody gets notified.

Effort: **S** = under an hour · **M** = a few hours / one session · **L** = multi-session or needs an outside account/service.
Who: **Juno** = code/push · **Abel** = decision, account, or paste-in-Apps-Script step.

---

## P0 — Must fix before real clients

### 1. Stop leaking client details (privacy hole)
- **What:** `Code.gs` `doGet ?action=bookings` returns every row — name, phone, email, notes — to anyone who opens the `/exec` URL (it's visible in public `app.js`). Anyone with a booking code can also POST `status` and cancel/decline someone else's booking. Owner tabs (Bookings/Clients/Setup) have no password in the UI.
- **Why:** First real client = their phone/email readable by the whole internet. This is the #1 blocker.
- **Fix ready:** secured version already built in `proactivity/booked-secure/`: public `?action=busy` returns date/time/duration only; full bookings + status changes need an owner token Abel sets in Apps Script only (never in GitHub); app prompts once and stores it on his device.
- **Effort:** S (push + redeploy) · **Who:** Juno pushes, Abel sets token + redeploys new version, sends `/exec` URL if it changes.

### 2. Real business data clients actually see
- **What:** Settings/services live in each browser's `localStorage` (`save()` persists only settings/services locally; comment in app.js: "Settings/services always stay local"). Editing Setup on Abel's phone changes nothing for clients — they get `DEFAULTS`: business "Booked", Quick visit $40 / Standard $75 / Full session $110, Mon–Fri 9–5.
- **Why:** Clients would book fake services at fake prices/hours.
- **Fix (pick one):** (a) bake real name/services/hours/days-off into `DEFAULTS` in app.js — S, but every change = code push; (b) sync settings through the sheet (Settings tab + `?action=settings` read, owner-token write) — M, proper fix, Setup edits reach everyone.
- **Effort:** S (a) / M (b) · **Who:** Abel supplies real name, services, prices, hours, days off, slot/buffer; Juno codes.

### 3. Owner notification on new booking
- **What:** Nothing alerts Abel. A booking sits "pending" in the sheet until he opens the app. No email/SMS anywhere in Code.gs or app.js.
- **Why:** Missed bookings = lost clients; "pending confirmation" with no follow-up reads as ignored.
- **Fix:** Apps Script `MailApp.sendEmail` to Abel on `create` (free, same script). Also auto-confirm vs pending decision (see #9).
- **Effort:** S · **Who:** Juno codes, Abel confirms email address + redeploys.

### 4. Client confirmation + contact validation
- **What:** Confirmation is only an on-screen code. Contact field accepts anything non-empty (`confirmBooking` checks name/contact presence only; `toSheet` guesses email by `@`). No format check, no confirmation email, client has no record/proof or way back in.
- **Why:** Typos = unreachable client; no-shows; disputes.
- **Fix:** validate email/phone format client- and server-side; send confirmation email when email given (MailApp); show "add to calendar" link (see #11).
- **Effort:** S–M · **Who:** Juno; Abel approves email wording/business name.

### 5. Server-side validation & abuse guardrails
- **What:** `createBooking_` trusts the client: any date/time/duration/price/service/status can be POSTed directly to `/exec` (book 3 a.m. Sunday, $0 price, status "completed", 8-hour block, past dates, far-future dates). No rate limit, no length caps, no duplicate-code check server-side (code generated client-side; collision overwrites status lookups by first match). Sheet formula injection: name/notes starting with `=` land in the sheet as formulas.
- **Why:** One prankster/script can fill the calendar, fake prices, or corrupt the sheet. Public URL + no auth on create makes this trivial.
- **Fix:** server validates against settings (open hours, service list, duration/price from server copy), date window (e.g. today → +60 days), field length caps, strip leading `= + - @`, generate code server-side, basic per-contact/day cap + honeypot field. Full CAPTCHA only if spam actually appears.
- **Effort:** M · **Who:** Juno (needs #2b settings on server to validate against, or hardcode rules in Code.gs as interim).

### 6. Timezone correctness
- **What:** All times are naive wall-clock. Client device timezone decides "today"/past-slot logic (`slotsFor` uses local `new Date()`); sheet dates normalized with script timezone; no timezone shown anywhere. A client in another timezone sees/book slots offset from Abel's real hours.
- **Why:** Wrong-time arrivals; also DST edge cases.
- **Fix:** pin business timezone (America/Toronto) in settings; compute availability in that zone regardless of device; label times "Eastern" on booking + confirmation + emails.
- **Effort:** M · **Who:** Juno; Abel confirms timezone.

### 7. Hide owner tabs from clients (UX + safety)
- **What:** Bottom nav shows Book/Bookings/Clients/Setup to everyone. Even with owner token, clients see owner UI, Setup edits their local copy (confusing), Reset/Import buttons exposed.
- **Why:** Confusing for clients, invites tampering attempts, looks unfinished.
- **Fix:** owner mode unlocked by token (or `?owner=1` + token); clients see Book only. Keep token prompt out of client flow.
- **Effort:** S · **Who:** Juno.

---

## P1 — Should do soon after launch

### 8. Reminders (client + owner)
- **What:** Only a manual "Copy reminder" button. No automatic day-before/hour-before reminder.
- **Why:** No-shows are the #1 cost in appointment businesses.
- **Fix:** Apps Script time-driven trigger (hourly) emails clients with email on file + digest to Abel. SMS needs a paid service (Twilio) — email first.
- **Effort:** M · **Who:** Juno codes; Abel creates trigger in Apps Script (one-time, guided) + redeploys.

### 9. Booking policy decisions baked in
- **What:** No lead-time rule (can book starting 1 minute from now — `slotsFor` only blocks past), no max advance window (Next week button pages forever), no cancellation policy text, pending-vs-confirmed is manual every time.
- **Why:** Unrealistic bookings; client uncertainty.
- **Fix:** settings for min lead time (e.g. 2 h), booking window (e.g. 30–60 days), auto-confirm on/off, policy line on details + confirmation screens.
- **Effort:** S–M · **Who:** Abel decides numbers/policy; Juno codes.

### 10. Client cancel / reschedule self-serve
- **What:** Clients can't cancel or move a booking; code is display-only. Only owner status buttons exist.
- **Why:** Every change = text/call to Abel; silent no-shows instead.
- **Fix:** "Manage booking" link: enter code + contact → cancel (frees slot) or reschedule (cancel + rebook flow), with cutoff rule (e.g. no changes < 24 h). Server verifies code+contact match; rate-limit attempts (codes are 6 chars from 31-symbol alphabet — guessable without throttling).
- **Effort:** M · **Who:** Juno; Abel sets cutoff policy.

### 11. Calendar sync
- **What:** No Google Calendar events for Abel, no add-to-calendar for clients.
- **Why:** Double-booking against Abel's real life (personal events, other jobs) — sheet only knows Booked bookings.
- **Fix:** Apps Script creates Calendar event on confirm (and deletes on cancel); client confirmation gets .ics / Google Calendar link; optionally read busy times from Abel's calendar into availability (bigger).
- **Effort:** M (events + ics) / L (busy-read) · **Who:** Juno; Abel authorizes Calendar scope on redeploy, picks calendar.

### 12. Share preview, SEO, branding basics
- **What:** `index.html` has only `<title>` + viewport. No meta description, Open Graph/Twitter card, favicon, theme-color, or manifest. Shared link previews as bare URL; browser tab has no icon.
- **Why:** Link gets shared by text/DM/Instagram — preview is the storefront.
- **Fix:** meta description + OG tags with business name, favicon (gold diamond mark), theme-color, apple-touch-icon; real business name/tagline/location in title once known.
- **Effort:** S · **Who:** Juno; Abel supplies name/logo/photo if any.

### 13. Accessibility pass
- **What:** Decent start (real buttons, labels on main form, focus outline in CSS) but: search inputs and Setup service rows have placeholder/title only, no labels; step indicator not announced; toast not `aria-live`; disabled date/slot buttons give no reason; gold `#b8912f` price text on white is low contrast for small text; tap targets on tabs/nav are smallish.
- **Why:** Real clients include screen-reader and low-vision users; also just better UX.
- **Fix:** labels/aria-labels, aria-live toast + step headings focus, darken gold for text, min 44px targets.
- **Effort:** S · **Who:** Juno.

### 14. Backup & data safety
- **What:** Sheet is the only copy of bookings. Export JSON in Setup exports local db — with backend on, bookings aren't persisted locally, so export is settings-only unless owner view was loaded; import can clobber local settings. No sheet backup/version routine; accidental row edit/delete = lost booking. Test booking (BK-KR9R3J) still in sheet.
- **Why:** One bad edit in Sheets wipes client history.
- **Fix:** scheduled sheet copy (Apps Script weekly duplicate / Drive version history note), fix export to pull full owner data, protect header row, delete test row.
- **Effort:** S · **Who:** Juno codes; Abel deletes test row / approves.

### 15. Reliability polish
- **What:** Availability fetched on view open + before confirm, but date screen can show stale slots; fetch failure toast says "showing local data" which with backend on means empty/stale; no retry; Apps Script cold starts make first load slow with no loading state; double-tap Confirm can double-POST (server lock + overlap check saves the slot, but client may see slot_taken on their own booking).
- **Why:** Confusing failures at the exact moment of booking.
- **Fix:** loading skeletons/spinner, disable Confirm while posting, clearer error + retry, refresh busy slots when entering date step.
- **Effort:** S–M · **Who:** Juno.

---

## P2 — Nice to have / when volume grows

### 16. Payments / deposits
- **What:** Price shown, nothing collected. No deposit, no no-show protection.
- **Fix:** Stripe Payment Link per service (simplest, no backend) → later Stripe Checkout + webhook into sheet. Needs Stripe account, fees, refund policy.
- **Effort:** M (links) / L (integrated) · **Who:** Abel creates Stripe + policy; Juno wires.

### 17. Custom domain
- **What:** Live at curiousabel.github.io/booked — fine for testing, weak for a business card/Instagram bio.
- **Fix:** buy domain (~$15–20/yr), point DNS to GitHub Pages, enable HTTPS. Update OG tags.
- **Effort:** S · **Who:** Abel buys/owns domain; Juno guides DNS.

### 18. Analytics
- **What:** No idea how many visit, start, abandon, or convert.
- **Fix:** privacy-light counter (e.g. Plausible/GoatCounter) or sheet-side counts (bookings/week, no-show rate from statuses). Start with sheet stats in owner view.
- **Effort:** S–M · **Who:** Juno; Abel picks tool if external.

### 19. Multi-staff / multi-business
- **What:** Single calendar: one booking blocks the slot for everyone. No staff/resource choice, no per-staff hours/services. "Any business" reuse = copy repo + new sheet per business.
- **Fix:** staff column + per-staff availability; or template-ize setup for cloning. Only build when a second chair/person exists.
- **Effort:** L · **Who:** Abel confirms need; Juno builds.

### 20. Client accounts / repeat-booking shortcuts
- **What:** No accounts (by design — fast). Repeat clients retype details; Clients tab is read-only derived list, no notes/tags/history view per client.
- **Fix:** remember name/contact on device (localStorage prefill) — S; client detail view with history/notes — M. Skip passwords.
- **Effort:** S–M · **Who:** Juno.

### 21. Waitlist, packages, gift cards, reviews
- **What:** Full day = dead end ("No times available"); no waitlist, multi-session packages, or post-visit review ask.
- **Fix:** waitlist capture on full days; review-request email after completed. Packages/gift cards only with payments (#16).
- **Effort:** M each · **Who:** Juno; Abel decides.

### 22. Outgrow Sheets (know the ceiling)
- **What:** Apps Script quotas + full-sheet read on every request (`readBookings_` scans all rows). Fine for tens of bookings/week; slows and risks quota errors at hundreds, and every feature above stretches it.
- **Fix when needed:** move backend to Supabase/Firebase (real auth, row security) keeping the same front end. Don't pre-build.
- **Effort:** L · **Who:** Juno; Abel creates account.

---

## Suggested order

1. **Push secured version + owner token** (#1, #7) — before sharing link further.
2. **Real business data** (#2) — Abel sends name/services/prices/hours; Juno bakes in or syncs via sheet.
3. **Owner email + client confirmation + validation** (#3, #4, #5-lite).
4. **Timezone + policy rules** (#6, #9).
5. Then P1 in order: reminders, cancel/reschedule, calendar, share preview, a11y, backup.
