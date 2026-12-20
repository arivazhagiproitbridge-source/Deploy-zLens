# zLens manual test plan

Do these in order after following the README (backend on :8000, dashboard on :5173, demo site on :5500).
Tick each box only when you really saw the expected result.

| # | Area | Steps | Expected | Done |
|---|---|---|---|---|
| 1 | Registration + login | Open http://localhost:5173, **Create account**, then sign out and sign in again. | You land on the dashboard with an "Add your first website" empty state. Reloading keeps you signed in. | ☐ |
| 2 | Validation | Try a wrong password; submit the Add-website form empty. | Clear error messages, nothing is saved. | ☐ |
| 3 | Website registration | **Websites → Add website** (name `Demo Academy`, URL `http://localhost:5500`). | A snippet dialog opens. The allowed domain was filled in as `localhost:5500`. | ☐ |
| 4 | Snippet generation | Read the snippet. | `src` ends in `/tracker.js` on your **API** address, `data-site-key="zl_…"` (35 characters). No secret anywhere. | ☐ |
| 5 | Tracker loading | Put the key in `demo-website\config.js`, open http://localhost:5500, press F12 → **Network**. | `tracker.js` loads with status 200, then `track` requests (POST) answer `{"ok":true…}`. | ☐ |
| 6 | Page views + FastAPI/PostgreSQL | Click through Home, Courses, Contact, Register, SPA demo. Watch the backend terminal. | `POST /api/track … 200` lines appear. In Supabase **SQL Editor**: `select event_type, page_path from analytics_events order by created_at desc limit 20;` shows your visits. | ☐ |
| 7 | Visitor identification | F12 → Application → Local Storage → `zl_vid`. Reload the demo several times. | The same random id is reused. **Visitors** shows one visitor, not many. | ☐ |
| 8 | Sessions | Open the demo in an incognito window. Then wait 31 minutes (or edit `zl_sess` in storage to an old time) and click. | Incognito = a new visitor. After 30 min idle a new session starts (see **Sessions**). | ☐ |
| 9 | Time on page | Stay on a page 20 s, then go to another. | **Pages & Screens → Avg. time on page** is about 20 s for that page. A background tab does not add time. | ☐ |
| 10 | Bounce rate | In incognito open only the home page and close the tab. | The session has 1 page and is marked (bounce). Overview bounce rate = single-page sessions ÷ all sessions × 100. | ☐ |
| 11 | Traffic source | Visit `http://localhost:5500/?utm_source=newsletter&utm_medium=email`, then `?utm_medium=cpc`. | **Traffic Analytics** shows Email and Paid. Direct visits show as Direct. | ☐ |
| 12 | Device / browser | Open the demo in Chrome, and in DevTools device mode (phone). | Mobile and Desktop appear in the Devices chart; the browser chart lists your browser. | ☐ |
| 13 | Country | After a few visits check **Countries**. | With `GEO_PROVIDER=ipwhois` and a public IP you see a country; on pure localhost it can show Unknown (a private IP has no country). | ☐ |
| 14 | Date filters | Switch Today / Yesterday / 7 / 30 / 90 days / Custom. | Every card and chart changes. Yesterday shows 0 if you only tested today. | ☐ |
| 15 | Website switching | Add a second website, choose it in the header selector. | It shows its own (empty) numbers; switching back restores the first site's data. **All websites** shows a per-site table. | ☐ |
| 16 | Heatmap | Click around the home page; **Heatmaps** → pick `/index.html`. | Hot spots at the places you clicked; the Mobile/Desktop filter works. | ☐ |
| 17 | Scroll depth | Scroll a long page to the bottom. | **Scroll Analytics** shows 25/50/75/100 % reached; each is counted once per page view. | ☐ |
| 18 | Custom events | Press the demo's buttons; submit the registration form. | **Events** lists the events with count, unique visitors and a trend. No typed form values appear anywhere. | ☐ |
| 19 | Funnels | **Funnels → New funnel**: `/index.html` → event `course_viewed` → event `registration_completed`. | Bars show visitors per step, conversion and drop-off %. | ☐ |
| 20 | AI insights + fallback | **AI Insights → Generate AI Insights**. | Rule-based insights with evidence. A second click says "saved result". With an AI key configured it says "AI-written". | ☐ |
| 21 | Ownership | Register a second account in a private window. | It sees no websites and no data of the first account. Using the first account's website id in the API returns 404. | ☐ |
| 22 | Logout / protection | Sign out, then open http://localhost:5173/websites. | You are sent to the login page. `http://localhost:8000/api/websites` answers 401. | ☐ |

## Automated tests (developer harness)

See README section 14. Summary of what exists:

* `backend/tests/test_unit.py` – 32 tests, no database needed (tokens, payload validation, rate limiter, AI rules and validation, provider adapter).
* `backend/tests/test_api.py` – 24 tests against a real PostgreSQL (whole API, including cross-user isolation).
* `supabase/tests/01_sql_tests.sql` – SQL-level tests of ingestion, aggregates, RLS and privileges.
* `scripts/e2e_tracker.py`, `scripts/e2e_ui.py` – real Chrome against the real backend.
