# zLens – multi-website analytics platform

zLens is a small, self-hosted alternative to Google Analytics / Plausible. You register your websites once, paste **one `<script>` tag** into each of them, and every visit shows up on **one dashboard** with a site selector.

Built for the zPROx assessment: **React + Vite + TypeScript + Tailwind** (dashboard), **Python FastAPI** (the only custom backend), **Supabase PostgreSQL + Supabase Auth** (data and login) and a **vanilla-JavaScript tracker**. Everything runs on free tiers.

> **Read this first – what has and has not been verified** (details in [section 14](#14-testing))
> Everything was exercised end-to-end on a local PostgreSQL 16 with the real FastAPI code, the real tracker in headless Chrome and the real React app. A small local stand-in replaced Supabase Auth in those tests. It has **not** been run against a real Supabase project, Vercel/Render, a real e-mail provider or a real AI key (those need your accounts). Follow the steps below, then use the [manual test plan](docs/TEST_PLAN.md) to confirm each part on your own setup.

## Contents
1. [Project overview](#1-project-overview) · 2. [Architecture](#2-architecture) · 3. [Technology stack](#3-technology-stack) · 4. [Folder structure](#4-folder-structure) · 5. [Prerequisites](#5-prerequisites) · 6. [Supabase setup](#6-supabase-setup) · 7. [Environment variables](#7-environment-variables) · 8. [Run the backend](#8-run-the-backend-fastapi) · 9. [Run the frontend](#9-run-the-frontend) · 10. [Sample website](#10-sample-website) · 11. [Verify tracking](#11-verify-tracking-works) · 12. [API docs](#12-api-documentation) · 13. [AI setup](#13-ai-insights-optional) · 14. [Testing](#14-testing) · 15. [Deployment](#15-deployment) · 16. [Troubleshooting](#16-troubleshooting) · 17. [Security](#17-security-and-privacy) · 18. [Limitations](#18-limitations) · [Metric definitions](#metric-definitions) · [Interview notes](#technical-decisions-useful-for-the-interview)

---

## 1. Project overview

1. You sign up and **add a website** (name, URL, allowed domain, timezone).
2. zLens generates a **unique public site key** and a ready-to-copy snippet.
3. You paste the snippet into the website. The tracker records page views, sessions, scroll depth, clicks and custom events.
4. The dashboard shows traffic, behaviour, funnels and plain-English **insights** – per website or across all websites.

### Features

| Feature | Status | Notes |
|---|---|---|
| Register, login, logout, forgot/reset password, profile, protected routes | ✅ / ⚙️ | Handled by Supabase Auth. Reset e-mails need the URL settings in [section 6](#6-supabase-setup) |
| Add / edit / delete / enable-disable websites, copy snippet | ✅ | Unique random public key per site, allowed-domain check |
| Page views, unique visitors, total visitors, sessions, avg. session duration, bounce rate, avg. time on page | ✅ | 7 metric cards with change vs. previous period; definitions [below](#metric-definitions) |
| Traffic source (direct / organic / social / referral / paid / e-mail), device, browser, OS, country | ✅ / ⚙️ | Country from a CDN header or an optional free IP lookup. IPs are never stored |
| Date filters (today, yesterday, 7/30/90 days, custom), charts, site selector + “All websites” | ✅ | |
| Click heatmap | ✅ | Canvas heatmap over a live preview of the page; desktop/mobile filter |
| Scroll depth (25/50/75/100 %) | ✅ | Once per page view |
| Custom events (`window.zLens.track()` + no-code click rules), funnels (compare with previous period) | ✅ | |
| AI insights | ✅ / ⚙️ | Rule-based always works; AI (Gemini / OpenAI-compatible) when a key is configured |
| Dark mode, responsive layout, loading / empty / error states | ✅ | |
| Session replay, real-time monitoring | ❌ | **Intentionally not included** (out of scope for this version) |
| Revenue, e-commerce, A/B testing, e-mail reports, team members | ❌ | Out of scope |

## 2. Architecture

```mermaid
flowchart LR
  subgraph Customer website
    V[Visitor browser] --> T["tracker.js (vanilla JS)"]
  end
  T -- "POST /api/track (public, site key + domain check)" --> F
  subgraph Backend - Python FastAPI
    F[FastAPI app] --> S[Services: tracking, analytics, funnels, insights]
  end
  subgraph Owner
    U[Owner browser] --> R["React dashboard (Vercel)"]
  end
  R -- "Login / register / reset only (anon key)" --> A[Supabase Auth]
  R -- "/api/* with Bearer access token" --> F
  F -- "verifies token (JWKS or JWT secret)" --> A
  S -- "SQLAlchemy + psycopg (server-side connection)" --> DB[(Supabase PostgreSQL)]
  S -. "optional, key in backend env" .-> AI[Gemini / OpenAI-compatible API]
```

**The browser never talks to the database.** It uses Supabase **only** to sign in (anon key). Every data request goes to FastAPI with the Supabase access token.

**Tracking flow**
1. `tracker.js` (served by FastAPI at `/tracker.js`) reads `data-site-key`, creates a random visitor id (localStorage) and a session id (30-minute inactivity timeout), and queues events (page view, scroll, click, custom, page-leave).
2. Events are sent in batches with `fetch(..., keepalive)` or `navigator.sendBeacon` as `text/plain` JSON (a “simple” CORS request – no preflight). Each event has an id, so retries never double count.
3. `POST /api/track` validates the payload, checks the site key, the **Origin** against the website’s allowed domain, applies a rate limit, resolves the country (IP not stored) and calls the SQL function `ingest_events`.
4. `ingest_events` re-validates key / tracking switch / domain, upserts visitor + session, inserts de-duplicated events and updates counters, in one transaction.

**Dashboard flow**
1. The user logs in with Supabase Auth; the browser keeps the access token.
2. Pages call `GET /api/analytics/...` etc. through `web/src/lib/http.ts`, which adds `Authorization: Bearer <token>`.
3. FastAPI **verifies the token** (signature, expiry, audience, role) and then enforces **ownership twice**: (a) explicit checks in Python (`require_website` → 404 if the website is not yours; list queries join on `owner_id`), and (b) each request’s database transaction runs as the logged-in user (`set role authenticated` + `request.jwt.claim.sub`), so PostgreSQL **Row Level Security** also filters every row. Either layer alone already blocks cross-user access (proven by mutation tests).
4. TanStack Query caches results; site selector and date range are part of each query key.

**Public vs. private APIs:** `/api/track*` and `/tracker.js` are public (CORS open, only accepts validated events for active websites). Everything else needs a valid Supabase token. Anonymous users can never read analytics.

## 3. Technology stack

| Technology | Role | Why |
|---|---|---|
| React 19, Vite, TypeScript | Dashboard | Fast dev server, type safety |
| Tailwind CSS (shadcn-style components) | Styling | Small bundle |
| React Router, TanStack Query | Pages, protected routes, data fetching/caching | |
| Recharts, Lucide, Sonner | Charts, icons, toasts | |
| **FastAPI + Pydantic** | The only custom backend; automatic validation and Swagger docs | Simple, typed, easy to explain |
| **SQLAlchemy 2 + psycopg 3** | Database access (ORM for simple CRUD, SQL for aggregates) | |
| **Supabase PostgreSQL** | All data; aggregation done by SQL functions | Real aggregation, RLS |
| **Supabase Auth** | Sign-up, login, password reset, JWT access tokens | No auth code to write or secure |
| PyJWT | Verifies Supabase tokens in FastAPI | |
| `tracker.js` (vanilla JS) | Script installed on customer sites (~16 KB unminified) | No dependencies |
| Vercel / Render (or similar) | Hosting the dashboard / the API | Free tiers |

No Supabase Edge Functions are used. No Redis, Kafka, Celery or microservices.

## 4. Folder structure

```
zlens/
├─ backend/                      Python FastAPI service
│  ├─ app/
│  │  ├─ main.py                 app, CORS, error handling, /tracker.js
│  │  ├─ api/                    routes: auth, websites, tracking, analytics, heatmaps, events, funnels, insights (+ deps.py)
│  │  ├─ core/                   config (env), security (token verification), rate limiter
│  │  ├─ database/               engine + sessions (connection.py), ORM models
│  │  ├─ schemas/                Pydantic request/response models
│  │  ├─ services/               business logic (ingestion, analytics, funnels, insight rules, AI adapter)
│  │  └─ static/tracker.js       ★ the tracking SDK
│  ├─ tests/                     pytest (unit + database tests)
│  ├─ requirements.txt, requirements-dev.txt, .env.example
├─ web/                          React dashboard (deploy this folder to Vercel)
│  ├─ src/lib/                   supabase.ts (auth only), http.ts (API client), api.ts (data hooks), dates.ts
│  ├─ src/context/               Auth, selected website + date range, theme
│  ├─ src/components/            ui primitives, charts, layout
│  ├─ src/pages/                 one file per sidebar item + Auth pages
│  └─ vercel.json, .env.example
├─ supabase/
│  ├─ migrations/                ★ SQL, run in filename order (0001 … 0007)
│  └─ tests/                     SQL tests (scratch Postgres)
├─ demo-website/                 5-page sample site + SPA page using the tracker
├─ docs/TEST_PLAN.md             manual test plan
├─ scripts/                      developer-only test harnesses (not deployed)
└─ README.md
```

## 5. Prerequisites

Install once (Windows 10/11):

| Tool | Check in PowerShell | Get it |
|---|---|---|
| Python 3.11 – 3.13 | `python --version` | python.org (tick **Add python.exe to PATH**) |
| Node.js 20+ (includes npm) | `node --version` | nodejs.org (LTS) |
| VS Code (optional) | | code.visualstudio.com |
| A Supabase account | | supabase.com (free) |
| Git (optional, for GitHub) | `git --version` | git-scm.com |

If PowerShell refuses to activate the virtual environment (“running scripts is disabled”), run once:
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

## 6. Supabase setup

1. **Create a project** – supabase.com → *New project* → name, **database password (save it!)**, a region near you → wait ~2 minutes.
2. **Project URL and public key** – *Project Settings → API* (or the *Connect* button). Copy the **Project URL** (`https://xxxx.supabase.co`) and the **anon / publishable** key. These two go into the **frontend** `.env.local`. The `xxxx` part is the *project ref*. **Never copy the `service_role` key anywhere.**
3. **PostgreSQL connection string (for the backend)** – click **Connect** at the top → *Connection string* → choose **Session pooler** → copy the URI:
   `postgresql://postgres.PROJECTREF:[YOUR-PASSWORD]@aws-0-REGION.pooler.supabase.com:5432/postgres`
   Replace `[YOUR-PASSWORD]` with your database password (if it contains symbols such as `@ # / :` URL-encode them, e.g. `@` → `%40`). The *Session pooler* works on normal home networks and on free hosts (the “Direct connection” needs IPv6).
4. **Run the migrations** (creates tables, indexes, RLS, SQL functions). Easiest, no CLI: dashboard → **SQL Editor → New query**, paste the full contents of each file in `supabase/migrations` and press **Run**, **in this order**:
   ```
   20261220000001_schema.sql
   20261220000002_rls.sql
   20261220000003_ingest.sql
   20261220000004_analytics_functions.sql
   20261220000005_replay_delete_policy.sql
   20261220000006_remove_replay_realtime.sql
   20261220000007_bounce_definition.sql
   ```
   Each must end with “Success. No rows returned”. (Files 5 and 6 belong to an earlier replay feature and then remove it; they must still be run in order.) Alternative with the CLI:
   ```powershell
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF      # asks for the database password
   npx supabase db push
   ```
5. **Authentication settings** – dashboard → *Authentication*:
   - *Sign In / Providers* → **Email** enabled. For quick local testing switch **Confirm email** off (otherwise a new user must click the mail link first).
   - *URL Configuration* → **Site URL** = `http://localhost:5173` (later your Vercel URL). **Redirect URLs** → add `http://localhost:5173/**` and `https://YOUR-APP.vercel.app/**`. Password-reset links only work for URLs on this list.
6. **How the backend verifies logins** – new Supabase projects sign tokens with an asymmetric key; the backend downloads the public keys from `SUPABASE_URL/auth/v1/.well-known/jwks.json` – nothing to configure besides `SUPABASE_URL`. Old projects with the legacy *JWT Secret* (HS256): copy it from *Project Settings → API → JWT Settings* into `SUPABASE_JWT_SECRET` in the **backend** `.env` only.

## 7. Environment variables

**Backend – `backend/.env`** (copy from `backend/.env.example`; never commit it)

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | Supabase *Session pooler* connection string (step 3) |
| `SUPABASE_URL` | yes | `https://PROJECTREF.supabase.co` – to fetch the public token keys |
| `SUPABASE_JWT_SECRET` | only for legacy projects | HS256 secret |
| `CORS_ORIGINS` | yes | Dashboard origins allowed to call the API, comma separated (`http://localhost:5173`, later your Vercel URL; no trailing slash) |
| `AI_PROVIDER` | no | `none` (default), `gemini`, `openai` |
| `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL` | no | See [section 13](#13-ai-insights-optional) |
| `GEO_PROVIDER` | no | `ipwhois` (default; free IP→country lookup) or `none` |

**Frontend – `web/.env.local`** (copy from `web/.env.example`; public values only)

| Variable | Meaning |
|---|---|
| `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_ANON_KEY` | anon / publishable key (**never** the service_role key) |
| `VITE_API_URL` | FastAPI address, `http://localhost:8000` locally |

## 8. Run the backend (FastAPI)

Open PowerShell in the project folder (in VS Code: **Terminal → New Terminal**):

```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
code .env          # fill in DATABASE_URL and SUPABASE_URL (see sections 6 and 7), save
uvicorn app.main:app --reload
```

Open http://localhost:8000/api/health → `{"ok": true}`. Leave this terminal running. Next time you only need `cd backend`, `.\venv\Scripts\Activate.ps1`, `uvicorn app.main:app --reload`.

## 9. Run the frontend

In a **second** PowerShell window:

```powershell
cd web
npm install
Copy-Item .env.example .env.local
code .env.local    # fill in the three VITE_ values, save
npm run dev
```

Open http://localhost:5173, click **Create account**, register (if you left *Confirm email* on, click the mail link first) and sign in.

## 10. Sample website

1. In the dashboard: **Websites → Add website** → name `Demo Academy`, URL `http://localhost:5500` (the allowed domain is filled in as `localhost:5500`). Copy the **site key** (`zl_…`) from the snippet dialog.
2. Open `demo-website\config.js` and paste the key:
   ```js
   window.ZLENS_DEMO = {
     apiUrl:  "http://localhost:8000",
     siteKey: "zl_YOUR_KEY"
   };
   ```
3. In a **third** PowerShell window, from the project root:
   ```powershell
   npm run demo
   ```
   Open http://localhost:5500 and browse: Home, Courses, Contact, Register, SPA demo. Press the demo buttons (they call `zLens.track(...)`).

The snippet you paste into any other site looks like this (copy the real one from the dialog):

```html
<script src="https://YOUR-API-DOMAIN/tracker.js" data-site-key="zl_0123456789abcdef0123456789abcdef" async></script>
```

Custom events: `zLens.track('signup_completed', { plan: 'pro' })`. Optional attribute `data-respect-dnt="true"` makes the tracker obey the browser’s Do-Not-Track.

## 11. Verify tracking works

1. Open http://localhost:5500 and browse a few pages; press F12 → **Network**: `tracker.js` (200) and `track` requests (POST, answering `{"ok":true,…}`) must appear. The backend terminal prints `POST /api/track … 200`.
2. Back in the dashboard press the date filter **Today**: page views, visitors and sessions rise within seconds (refresh the page).
3. To see raw rows, Supabase → SQL Editor: `select event_type, page_path, created_at from analytics_events order by created_at desc limit 20;`
4. The full checklist (22 items) is in [docs/TEST_PLAN.md](docs/TEST_PLAN.md).

## 12. API documentation

With the backend running: **http://localhost:8000/docs** (Swagger UI; **Authorize** → paste an access token to try protected routes) and http://localhost:8000/redoc.

| Group | Endpoints |
|---|---|
| Auth | `GET/PUT /api/auth/me` |
| Websites | `GET/POST /api/websites`, `PUT/DELETE /api/websites/{id}` |
| Tracking (public) | `POST /api/track`, `GET /api/track/config?k=`, `GET /tracker.js` |
| Analytics | `GET /api/analytics/{overview,timeseries,traffic,devices,browsers,countries,breakdown,pages,visitors,sessions}`, `GET /api/analytics/sessions/{id}/events` |
| Heatmaps / scroll | `GET /api/heatmaps/pages`, `GET /api/heatmaps`, `GET /api/scroll-analytics` |
| Events | `GET /api/events`, `/trend`, `/occurrences`, `GET/POST /api/events/definitions`, `DELETE /api/events/definitions/{id}` |
| Funnels | `GET/POST /api/funnels`, `PUT/DELETE /api/funnels/{id}`, `GET /api/funnels/{id}/results` |
| Insights | `POST /api/insights/generate`, `GET /api/insights` |
| Health | `GET /api/health` |

Analytics routes take `website_id` (omit = all your websites), `from`, `to` (ISO timestamps, max 366 days) and `tz`.

## 13. AI insights (optional)

Without a key the **Insights** page uses built-in rules (period comparison, top sources/pages, bounce, device mix, funnel drop-offs) and says so. To use an AI provider, set in `backend/.env` (never in the frontend):

```
AI_PROVIDER=gemini          # or: openai  (any OpenAI-compatible API; set AI_BASE_URL for non-OpenAI hosts)
AI_API_KEY=your-key
AI_MODEL=                   # blank = gemini-2.5-flash / gpt-4o-mini
```

Restart uvicorn. Only aggregated numbers are sent – no IDs, URLs with personal data or raw events. The reply is validated: any item containing a number that is not in the supplied statistics is dropped, and if too much is dropped (or the provider fails/times out) the rule-based result is returned instead. Results are cached for 6 hours while the data is unchanged (the API accepts `force: true` to regenerate).

## 14. Testing

**Backend automated tests** (a developer harness; the database tests need a scratch PostgreSQL – *never* point them at your Supabase project):

```powershell
cd backend
.\venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
pytest tests/test_unit.py            # 32 tests, no database needed
```
Database tests (`tests/test_api.py`) run when `TEST_DATABASE_URL` points to a scratch database prepared with `supabase/tests/00_supabase_shim.sql` + all migrations (see `scripts/prepare-test-db.sh`, a bash script for Linux/macOS/WSL).

**Frontend:** `npm run typecheck` (root) and `npm run build`.

**Manual test plan:** [docs/TEST_PLAN.md](docs/TEST_PLAN.md).

### Verification status (what was actually run)

| Area | How | Result |
|---|---|---|
| Migrations, constraints, RLS, ingestion, dedupe, aggregates, funnels, bounce definition | `supabase/tests/01_sql_tests.sql` on PostgreSQL 16 (+ small shim for `auth.*` and roles) | ✅ all pass |
| FastAPI: token validation (HS256, ES256/JWKS, expired, wrong role, `alg=none`), CRUD, tracking validation, domain/key/disabled rejection, dedupe, rate limit, CORS, metrics, breakdowns, pagination, date validation, heatmap/scroll/events/funnels, **cross-user isolation**, anonymous lock-out, cascade delete, insights (rules, cache, AI success/failure/invented numbers) | `backend/tests` (32 unit + 24 database tests) | ✅ 56 pass |
| Security tests have teeth | Mutation checks: removing the Python ownership check, the DB role switch, or token signature verification each made tests fail as expected | ✅ |
| Tracker in a real browser: SPA page views, no duplicates, organic/direct, mobile + browser/OS detection, country, scroll, clicks, custom events + rules, no form-value leak, time on page, bounce, domain block | `scripts/e2e_tracker.py` (headless Chrome + demo site + real FastAPI + real PostgreSQL) | ✅ 22 checks |
| Dashboard in a real browser: register/login/persistence, add website + snippet, all pages, filters, session details, heatmap, event rule, funnels, **multi-website switching**, AI fallback + cache, dark/mobile, logout, protected routes, no console errors | `scripts/e2e_ui.py` (Chrome + real React + real FastAPI + local Supabase-Auth stand-in) | ✅ 39 checks |
| AI provider over real HTTP: good answer, invented numbers, provider outage; key never logged | `scripts/e2e_ai.py` against a fake Gemini-compatible server | ✅ |
| Type-check | `tsc` | ✅ |
| **Real Supabase project, Supabase pooler, real Auth e-mails, Vercel/Render, real Gemini/OpenAI key, ipwho.is** | not possible in the build environment | ⚠️ **not verified** – use the test plan |

## 15. Deployment

**1. Database** – already on Supabase (section 6). Add your production dashboard URL to Supabase *Authentication → URL Configuration* (Site URL + Redirect URLs).

**2. Backend (FastAPI) on a free Python host, e.g. Render**
- Push the repo to GitHub (never commit `.env`; `.gitignore` already excludes it).
- Render → *New → Web Service* → pick the repo → **Root directory** `backend`, **Build command** `pip install -r requirements.txt`, **Start command** `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
- Add the environment variables from section 7 in the host’s dashboard. `CORS_ORIGINS` = your Vercel URL (e.g. `https://zlens.vercel.app`). Use the **Session pooler** connection string.
- Test: `https://YOUR-API.onrender.com/api/health`.
- Free instances sleep when idle, so the first request after a pause can take ~30–60 s (tracker events sent during the wake-up are retried by the tracker).

**3. Frontend on Vercel**
- Vercel → *Add New Project* → import the repo → **Root Directory** `web` (Vite is detected).
- Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_URL` (= your API URL, no trailing slash).
- Deploy. `web/vercel.json` rewrites all routes to the SPA.

**4. Customer sites** – copy the snippet from *Websites*; it now points at your deployed API (`https://YOUR-API.onrender.com/tracker.js`).

**5. Smoke test** – register on the live dashboard, add a site, install the snippet, open the site, see the numbers.

## 16. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `python` not recognised | Reinstall Python and tick *Add to PATH*; reopen PowerShell |
| `Activate.ps1 cannot be loaded` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| `pip install` fails on a package | `python -m pip install --upgrade pip`, then retry; use Python 3.11–3.13 |
| Backend starts but dashboard says “Cannot reach the zLens API” | Backend not running, or `VITE_API_URL` wrong; restart `npm run dev` after editing `.env.local` |
| Browser console: CORS error on `/api/...` | Add the dashboard origin (exactly, with port, no trailing slash) to `CORS_ORIGINS` and restart uvicorn |
| `connection refused` / `could not translate host name` / timeout | Wrong `DATABASE_URL`, or you used the *Direct connection* on an IPv4-only network → use the **Session pooler** string; check the password and URL-encode symbols |
| `password authentication failed` | Wrong database password (reset it in *Project Settings → Database*) |
| `relation "websites" does not exist` | Migrations not run – section 6 step 4 |
| `permission denied to set role` / errors on every dashboard request | The DB user cannot `SET ROLE authenticated`. Use the `postgres` user from the Supabase connection string (not a custom role). Requests fail closed (error), never leak data |
| 401 on every API call | Token rejected: `SUPABASE_URL` wrong/missing in `backend/.env`; for legacy projects set `SUPABASE_JWT_SECRET` |
| Cannot sign up / no e-mail | Turn *Confirm email* off for testing; free Supabase e-mail has tight hourly limits |
| Password-reset link opens the wrong page | Add the URL to *Redirect URLs* (section 6 step 5) |
| Tracker loads but nothing appears | In F12 → Network look at the `track` response: `invalid_key` (wrong key), `domain_not_allowed` (the page’s host ≠ the website’s allowed domain, e.g. `127.0.0.1` vs `localhost`), `tracking_disabled` (site is switched off) |
| `tracker.js` 404 | The snippet must point at the **backend** address |
| Country shows “Unknown” on localhost | Normal: private IPs have no country. It works behind a CDN header or with a public IP |
| `Address already in use` | Another program uses the port: `uvicorn app.main:app --reload --port 8001` (and update `VITE_API_URL`, `CORS_ORIGINS`, `config.js`) |
| Free host is slow after idle | Cold start; wait and retry |

## 17. Security and privacy

* **The site key is public by design.** With it someone can only *send* events, and only from the allowed domain (checked server-side from `Origin`/`Referer`). A non-browser client can forge those headers, so treat counts as analytics-grade, not billing-grade; payload validation and the rate limit bound the damage.
* **No secrets in the browser.** The frontend has only the Supabase URL and anon key. The database password, JWT secret and AI key exist only in the backend environment. No `.env` file is committed.
* **Token verification** on every dashboard request (signature, expiry, audience, role, user id). Unsigned (`alg=none`) and forged tokens are rejected.
* **Ownership enforced twice** (Python checks + PostgreSQL RLS as the logged-in user). Visitors / sessions / events are read-only for users; only the ingestion function writes them. `anon` has no table access.
* **Ingestion is separate** from the dashboard API; `ingest_events` is executable only by the server role.
* **No fingerprinting, no raw IPs.** The IP is used in memory to look up a country code and discarded. Visitor id = random localStorage value.
* **Never collected:** input values, passwords, payment data, text of clicked elements (selectors use tag/id/class only).
* The heatmap preview runs in a sandboxed iframe without scripts.
* Privacy law: zLens shows **no consent banner**. Depending on your visitors’ region you may need to inform them or ask for consent.

## 18. Limitations

* **Not verified on real services:** Supabase (pooler, Auth e-mails), Vercel, Render, real AI providers, ipwho.is – see the table in section 14.
* **`SET ROLE`:** the RLS layer relies on the `postgres` user being allowed to `SET ROLE authenticated` (normal on Supabase). If it were refused, requests would error out rather than leak. The Python ownership checks are independent of it.
* **Rate limiting** is in memory per backend process (soft limit; resets on restart; not shared between several instances).
* **Free tiers:** Supabase projects pause after inactivity and have a 500 MB database; free API hosts sleep. There is **no automatic deletion** of analytics events.
* **Time on page** counts visible time only and is lost if the browser kills the page before the final beacon. **Session duration** = last activity − first event.
* **Country** needs a CDN header or the free `ipwho.is` lookup (best-effort → “Unknown”).
* **Funnels** are visitor-based and order-dependent; no time window between steps.
* **Heatmaps** store document-relative percentages; layouts that change a lot between visits are averaged (use the device filter). Some sites forbid iframe previews.
* **Time zones:** “Today” etc. use the selected website’s timezone; “All websites” uses the browser’s.
* Ad-blockers may block the tracker. Session replay and real-time monitoring were deliberately removed; they exist in an earlier version of this project.

---

## Metric definitions

| Metric | Definition |
|---|---|
| Unique visitors | Distinct visitor ids with ≥ 1 page view in the period |
| Total visitors | Visitor-days: a visitor returning on 3 different days counts 3 (so Total ≥ Unique) |
| Page views | Count of `pageview` events (SPA route changes count; repeats of the same URL are suppressed) |
| Sessions | Sessions that **started** in the period; a session ends after 30 min without activity |
| Avg. session duration | Average of (last activity − session start) |
| **Bounce rate** | **Sessions with exactly one page view ÷ all sessions × 100** |
| Pages / session | Average page count per session |
| New vs returning | New = the visitor’s first-ever event is inside the period; returning = seen before |
| Time on page | Visible (active) time between page entry and leave; hidden-tab time excluded |
| Funnel | A visitor reaches step N if, within the dates, they did step 1 and then (in order) step 2 … step N, matched by page path (`*` wildcard) or custom-event name; each step takes the visitor’s first match after the previous step |

## Technical decisions (useful for the interview)

* **Why FastAPI between the browser and the database?** One place for validation, ownership and secrets; the browser never receives a database credential; the API is documented automatically (`/docs`) and can be tested without the UI.
* **Why keep aggregation in SQL functions?** Real aggregation in the database, less data moved, easy to test in SQL; FastAPI calls them and shapes the JSON.
* **Why two ownership layers?** Defence in depth: a bug in one query cannot expose another user’s data. Mutation tests prove each layer blocks on its own.
* **Why Supabase Auth only?** No password handling to write or secure; FastAPI just verifies the signed token.
* **Why `text/plain` for tracker requests?** Avoids CORS preflight and works with `sendBeacon` during page unload.
* **Why visitor ids in localStorage?** Simple, privacy-friendly, no cookies, no fingerprinting.
* **Duplicate protection:** every event has a client id with a unique index; retries are safe. `page_leave` is an upsert that keeps the longest active time.
* **Clock skew:** each batch carries `sent_at`; the server shifts event times by (server now − sent_at) and clamps them.
* **AI trust model:** rules first, AI optional, output validated against the numbers, nothing personal sent, key only on the server.
