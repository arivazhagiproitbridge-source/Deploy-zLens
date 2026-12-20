"""End-to-end tracker test: real Chrome -> demo website -> tracker.js -> REAL FastAPI backend (uvicorn) -> local Postgres. Asserts on stored rows.
Run: PGHOST=/tmp PGPORT=54329 PGUSER=pgrun python3 scripts/e2e_tracker.py   (needs the zlens_test DB (scripts/prepare-test-db.sh zlens_test), e2e-shim-server.mjs on :5500 and uvicorn on :8000 running)"""
import subprocess, json, time, sys
from playwright.sync_api import sync_playwright
PSQL = ["psql", "-h", "/tmp", "-p", "54329", "-U", "pgrun", "-d", "zlens_test", "-t", "-A", "-q"]
def sql(q): return subprocess.run(PSQL + ["-c", q], capture_output=True, text=True, check=True).stdout.strip()
sql("truncate auth.users cascade")
sql("insert into auth.users (id,email) values ('aaaaaaaa-0000-0000-0000-000000000001','alice@test.dev')")
sql("set request.jwt.claim.sub='aaaaaaaa-0000-0000-0000-000000000001'")
sql("insert into websites (owner_id,name,url,allowed_domain,timezone) values ('aaaaaaaa-0000-0000-0000-000000000001','Demo','http://localhost:5500','localhost:5500','Asia/Kolkata')")
sql("insert into custom_event_definitions (website_id,name,click_selector) select id,'hero_cta_click','#hero-cta' from websites")
KEY = sql("select public_key from websites"); SITE = sql("select id from websites")
CFG = f"""(function(){{var s=document.createElement('script');s.src='http://localhost:8000/tracker.js';s.async=true;s.setAttribute('data-site-key','{KEY}');document.head.appendChild(s);}})();"""
B = "http://localhost:5500"
def check(cond, msg):
    print(("PASS " if cond else "FAIL ") + msg)
    if not cond: check.failed = True
check.failed = False
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    # ---- desktop visitor, arrives from Google with UTM-less organic referrer
    ctx = br.new_context(viewport={"width": 1280, "height": 800}, user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
    ctx.route("**/config.js", lambda r: r.fulfill(body=CFG, content_type="text/javascript"))
    ctx.route("**/api/track*", lambda r: r.continue_(headers={**r.request.headers, "cf-ipcountry": "IN"}))  # CDN country header, as in production
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(B + "/index.html", referer="https://www.google.com/search?q=academy"); pg.wait_for_timeout(1500)
    for y in (700, 1500, 3000): pg.mouse.wheel(0, y); pg.wait_for_timeout(300)
    pg.wait_for_timeout(400)
    pg.click("#hero-cta", no_wait_after=True); pg.wait_for_timeout(1500)       # rule-based custom event + navigation to courses
    pg.click("text=View course >> nth=0"); pg.wait_for_timeout(300)             # course_viewed custom event
    pg.goto(B + "/register.html"); pg.wait_for_timeout(600)
    pg.fill("input[name=name]", "Secret Person"); pg.fill("input[name=email]", "secret@mail.com"); pg.fill("input[name=password]", "hunter2")
    pg.click("#register-form button"); pg.wait_for_timeout(800)
    pg.goto(B + "/spa.html"); pg.wait_for_timeout(500)
    pg.click("#spa-a"); pg.wait_for_timeout(300); pg.click("#spa-b"); pg.wait_for_timeout(300)
    pg.goto(B + "/about.html"); pg.wait_for_timeout(800)
    pg.close(); ctx.close()                                                     # triggers pagehide -> beacon
    # ---- mobile visitor: single page = bounce, direct
    m = br.new_context(**p.devices["iPhone 13"]); m.route("**/config.js", lambda r: r.fulfill(body=CFG, content_type="text/javascript")); m.route("**/api/track*", lambda r: r.continue_(headers={**r.request.headers, "cf-ipcountry": "US"}))
    mp = m.new_page(); mp.goto(B + "/index.html"); mp.wait_for_timeout(1500); mp.close(); m.close()
    # ---- blocked: wrong domain (page served on 127.0.0.1 -> origin host 127.0.0.1:5500 is not allowed)
    w = br.new_context(); w.route("**/config.js", lambda r: r.fulfill(body=CFG, content_type="text/javascript"))
    wp = w.new_page(); wp.goto("http://127.0.0.1:5500/index.html"); wp.wait_for_timeout(1500); wp.close(); w.close()
    br.close()
    check(not errs, f"no JS errors on page ({errs})")
time.sleep(1)
# ------------------------- assertions on what really got stored
q = lambda s: sql(s)
check(q("select count(*) from visitors") == "2", "2 visitors stored (desktop + mobile); 127.0.0.1 blocked -> " + q("select count(*) from visitors"))
check(q("select count(*) from sessions") == "2", "2 sessions")
pv = q("select string_agg(page_path, ',' order by created_at) from analytics_events e where event_type='pageview' and visitor_id=(select id from visitors where device_category='desktop')")
check(pv == "/index.html,/register.html,/spa.html,/spa/one,/spa/two,/about.html" or pv.startswith("/index.html,/courses.html"), "page views incl. SPA navigation: " + pv)
check("/spa/one" in pv and "/spa/two" in pv, "SPA pushState page views recorded")
check(q("select count(*) from (select page_view_id from analytics_events where event_type='pageview' group by page_view_id having count(*)>1) x") == "0", "no duplicate page views")
check(q("select traffic_source from sessions s join visitors v on v.id=s.visitor_id where v.device_category='desktop'") == "organic_search", "google referrer -> organic_search")
check(q("select traffic_source from sessions s join visitors v on v.id=s.visitor_id where v.device_category='mobile'") == "direct", "no referrer -> direct")
check(q("select device_category||'/'||browser||'/'||os from visitors where device_category='mobile'").startswith("mobile/"), "mobile detected: " + q("select device_category||'/'||browser||'/'||os from visitors where device_category='mobile'"))
check(q("select browser||'/'||os from visitors where device_category='desktop'") == "Chrome/Windows", "desktop Chrome/Windows")
check(q("select string_agg(country, ',' order by country) from visitors") == "IN,US", "country stored from server-side header")
sc = q("select string_agg(distinct scroll_depth::text, ',' order by scroll_depth::text) from analytics_events where event_type='scroll' and page_path='/index.html'")
check(sc == "100,25,50,75", "scroll milestones 25/50/75/100: " + sc)
check(q("select max(c) from (select count(*) c from analytics_events where event_type='scroll' group by page_view_id, scroll_depth) x") == "1", "each milestone once per page view")
check(int(q("select count(*) from analytics_events where event_type='click'")) >= 4, "clicks stored: " + q("select count(*) from analytics_events where event_type='click'"))
check(q("select count(*) from analytics_events where event_type='click' and (click_x_pct<0 or click_x_pct>100 or element_selector is null)") == "0", "click coords are percentages + safe selector present")
ce = q("select string_agg(distinct event_name, ',' order by event_name) from analytics_events where event_type='custom'")
check(ce == "course_viewed,hero_cta_click,registration_completed", "custom events (API + no-code rule): " + ce)
check(q("select props->>'plan' from analytics_events where event_name='registration_completed'") == "free", "custom event props stored")
check(q("select count(*) from analytics_events where props::text ilike '%secret%' or props::text ilike '%hunter2%'") == "0", "no form contents leaked")
check(int(q("select count(*) from analytics_events where event_type='page_leave' and duration_ms>0")) >= 3, "time on page recorded: " + q("select count(*) from analytics_events where event_type='page_leave' and duration_ms>0"))
check(q("select count(*) from sessions where page_count=1") == "1", "mobile session is the (only) single-page session = bounce")
check(q("select count(*) from analytics_events where page_url ilike '%hunter2%' or element_selector ilike '%secret%' or page_title ilike '%hunter2%'") == "0", "typed form values never appear in stored URLs/selectors/titles")
check(q("select count(*) from sessions where website_id='%s' and exists (select 1 from visitors v where v.id=visitor_id and v.visitor_key like '%%')" % SITE) == "2", "all data belongs to the registered site")
sys.exit(1 if check.failed else 0)
