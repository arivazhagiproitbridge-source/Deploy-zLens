"""End-to-end API tests against a real PostgreSQL with the migrations applied (see conftest.py). Skipped without TEST_DATABASE_URL."""
import json
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from tests.conftest import TEST_URL, make_token

pytestmark = pytest.mark.skipif(not TEST_URL, reason="TEST_DATABASE_URL not set")

HOST = "localhost:5500"
NOW = datetime.now(timezone.utc)


def rng(days=1):
    return {"from": (NOW - timedelta(days=days)).isoformat(), "to": (NOW + timedelta(hours=1)).isoformat(), "tz": "Asia/Kolkata"}


def ms(minutes_ago: float) -> int:
    return int((time.time() - minutes_ago * 60) * 1000)


def add_site(client, h, name="Demo", url="http://localhost:5500", **kw):
    r = client.post("/api/websites", json={"name": name, "url": url, **kw}, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def send(client, key, events, vid="visitor-A-0001", sid="sess-A-0001", host=HOST, country="IN", **ctx):
    c = {"vid": vid, "sid": sid, "device": "desktop", "browser": "Chrome", "os": "Windows", "source": "organic_search", "ref_domain": "google.com",
         "sw": 1920, "sh": 1080, "sent_at": ms(0), **ctx}
    headers = {"Origin": f"http://{host}", "Content-Type": "text/plain"}
    if country:
        headers["x-vercel-ip-country"] = country
    return client.post("/api/track", content=json.dumps({"k": key, "ctx": c, "events": events}), headers=headers)


def seed_traffic(client, key):
    """Visitor A (organic, desktop, India): / -> /courses, scrolls, clicks, custom events. Visitor B: mobile bounce from the US."""
    a = [
        {"id": "a1", "type": "pageview", "ts": ms(10), "pv": "p1", "path": "/", "url": "http://localhost:5500/", "title": "Home"},
        {"id": "a2", "type": "scroll", "ts": ms(9), "pv": "p1", "path": "/", "depth": 25},
        {"id": "a3", "type": "scroll", "ts": ms(9), "pv": "p1", "path": "/", "depth": 50},
        {"id": "a4", "type": "click", "ts": ms(9), "pv": "p1", "path": "/", "x": 50.2, "y": 10.1, "dw": 1200, "dh": 3000, "tag": "button", "sel": "#register"},
        {"id": "a5", "type": "page_leave", "ts": ms(8), "pv": "p1", "path": "/", "dur": 60000},
        {"id": "a6", "type": "pageview", "ts": ms(8), "pv": "p2", "path": "/courses", "title": "Courses"},
        {"id": "a7", "type": "custom", "name": "signup_click", "ts": ms(7), "path": "/courses"},
        {"id": "a8", "type": "custom", "name": "registered", "ts": ms(6), "path": "/courses", "props": {"plan": "free"}},
    ]
    assert send(client, key, a).json()["ok"] is True
    b = [{"id": "b1", "type": "pageview", "ts": ms(2), "pv": "p9", "path": "/", "title": "Home"}]
    assert send(client, key, b, vid="visitor-B-0002", sid="sess-B-0002", country="US", device="mobile", browser="Safari", os="iOS", source="direct", ref_domain=None).json()["ok"] is True


# ------------------------------------------------------------------ auth + websites
def test_protected_routes_need_a_token(client, clean_db):
    for path in ("/api/websites", "/api/auth/me", "/api/analytics/overview", "/api/insights", "/api/funnels?website_id=" + str(uuid.uuid4())):
        assert client.get(path).status_code == 401, path
    assert client.get("/api/websites", headers={"Authorization": "Bearer garbage"}).status_code == 401
    assert client.get("/api/websites", headers={"Authorization": "Bearer " + make_token(str(uuid.uuid4()), exp=1)}).status_code == 401


def test_me_returns_profile_and_name_can_be_updated(client, new_user):
    uid, h = new_user("alice@test.dev")
    me = client.get("/api/auth/me", headers=h).json()
    assert me["id"] == uid and me["email"] == "alice@test.dev"
    assert client.put("/api/auth/me", json={"full_name": " Alice A "}, headers=h).json()["full_name"] == "Alice A"
    assert client.get("/api/auth/me", headers=h).json()["full_name"] == "Alice A"


def test_website_crud_and_validation(client, new_user):
    _, h = new_user("alice@test.dev")
    w = add_site(client, h, url="https://Shop.Example.com/home")
    assert w["public_key"].startswith("zl_") and len(w["public_key"]) == 35
    assert w["allowed_domain"] == "shop.example.com" and w["tracking_enabled"] is True and w["timezone"] == "UTC"
    assert add_site(client, h, name="Other", url="http://localhost:3000")["public_key"] != w["public_key"]      # unique keys
    assert len(client.get("/api/websites", headers=h).json()) == 2

    r = client.put(f"/api/websites/{w['id']}", json={"name": "Renamed", "tracking_enabled": False, "timezone": "Asia/Kolkata"}, headers=h)
    assert r.status_code == 200 and r.json()["name"] == "Renamed" and r.json()["tracking_enabled"] is False and r.json()["public_key"] == w["public_key"]
    for bad in ({"name": "", "url": "http://a.com"}, {"name": "x", "url": "ftp://a.com"}, {"name": "x", "url": "not a url"},
                {"name": "x", "url": "http://a.com", "timezone": "Mars/Base"}, {"name": "x", "url": "http://a.com", "allowed_domain": "https://a.com/path"}):
        assert client.post("/api/websites", json=bad, headers=h).status_code == 422, bad
    assert client.put(f"/api/websites/{w['id']}", json={"allowed_domain": "bad domain!"}, headers=h).status_code == 422
    assert client.delete(f"/api/websites/{w['id']}", headers=h).status_code == 204
    assert len(client.get("/api/websites", headers=h).json()) == 1


def test_public_key_cannot_be_chosen_or_changed_by_the_client(client, new_user):
    _, h = new_user("alice@test.dev")
    w = client.post("/api/websites", json={"name": "x", "url": "http://a.com", "public_key": "zl_" + "0" * 32}, headers=h).json()
    assert w["public_key"] != "zl_" + "0" * 32
    after = client.put(f"/api/websites/{w['id']}", json={"public_key": "zl_" + "1" * 32, "name": "y"}, headers=h).json()
    assert after["public_key"] == w["public_key"]


# ------------------------------------------------------------------ tracking (public endpoint)
def test_tracking_validation_domain_and_status_codes(client, new_user):
    _, h = new_user("alice@test.dev")
    w = add_site(client, h)
    key = w["public_key"]
    ev = [{"id": "x1", "type": "pageview", "ts": ms(1), "pv": "p", "path": "/"}]
    assert send(client, key, ev).status_code == 200
    r = send(client, key, ev, host="evil.example.com")
    assert r.status_code == 403 and r.json()["error"] == "domain_not_allowed"
    assert send(client, "zl_" + "f" * 32, ev).status_code == 404
    assert client.post("/api/track", content="{}", headers={"Origin": "http://localhost:5500"}).status_code == 400
    assert client.post("/api/track", content="not json", headers={"Origin": "http://localhost:5500"}).status_code == 400
    assert client.post("/api/track", content=json.dumps({"k": key}), headers={"Origin": "http://localhost:5500"}).status_code == 400
    assert client.post("/api/track", content="{}").status_code == 400                       # no Origin/Referer
    assert send(client, key, [{"id": f"e{i}", "type": "pageview", "ts": ms(1), "path": "/"} for i in range(51)]).status_code == 400
    client.put(f"/api/websites/{w['id']}", json={"tracking_enabled": False}, headers=h)
    r = send(client, key, [{"id": "x9", "type": "pageview", "ts": ms(1), "path": "/"}])
    assert r.status_code == 403 and r.json()["error"] == "tracking_disabled"


def test_tracking_accepts_referer_only_and_dedupes_retries(client, new_user):
    _, h = new_user("alice@test.dev")
    key = add_site(client, h)["public_key"]
    ev = [{"id": "d1", "type": "pageview", "ts": ms(1), "pv": "p", "path": "/"}]
    body = json.dumps({"k": key, "ctx": {"vid": "visitor-A-0001", "sid": "sess-A-0001", "device": "desktop"}, "events": ev})
    for _ in range(3):      # the same batch sent three times (network retry)
        assert client.post("/api/track", content=body, headers={"Referer": "http://localhost:5500/page"}).status_code == 200
    assert client.get("/api/analytics/overview", params=rng(), headers=h).json()["page_views"] == 1


def test_rate_limit(client, new_user, monkeypatch):
    from app.api import tracking
    from app.core.ratelimit import RateLimiter
    _, h = new_user("alice@test.dev")
    key = add_site(client, h)["public_key"]
    monkeypatch.setattr(tracking, "_limiter", RateLimiter(3, 60))
    codes = [send(client, key, [{"id": f"r{i}", "type": "pageview", "ts": ms(1), "path": "/"}]).status_code for i in range(5)]
    assert codes == [200, 200, 200, 429, 429]


def test_cors_open_for_tracking_but_strict_for_dashboard(client, clean_db):
    r = client.options("/api/track", headers={"Origin": "https://customer-site.com", "Access-Control-Request-Method": "POST"})
    assert r.status_code == 204 and r.headers["access-control-allow-origin"] == "https://customer-site.com"
    r = client.get("/api/websites", headers={"Origin": "https://evil.com"})
    assert "access-control-allow-origin" not in r.headers
    r = client.options("/api/websites", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert client.get("/tracker.js").headers["content-type"].startswith("application/javascript")
    assert "data-site-key" in client.get("/tracker.js").text


def test_tracker_config_returns_click_rules_for_valid_origin_only(client, new_user):
    _, h = new_user("alice@test.dev")
    w = add_site(client, h)
    client.post("/api/events/definitions", json={"website_id": w["id"], "name": "cta", "click_selector": ".cta"}, headers=h)
    ok = client.get("/api/track/config", params={"k": w["public_key"]}, headers={"Origin": "http://localhost:5500"}).json()
    assert ok == {"ok": True, "tracking": True, "rules": [{"name": "cta", "selector": ".cta"}]}
    assert client.get("/api/track/config", params={"k": w["public_key"]}, headers={"Origin": "http://evil.com"}).json() == {"ok": False}
    assert client.get("/api/track/config", params={"k": "bad"}, headers={"Origin": "http://localhost:5500"}).status_code == 422


# ------------------------------------------------------------------ analytics
@pytest.fixture
def seeded(client, new_user):
    uid, h = new_user("alice@test.dev")
    w = add_site(client, h, timezone="Asia/Kolkata")
    seed_traffic(client, w["public_key"])
    return uid, h, w


def test_overview_numbers_are_real(client, seeded):
    _, h, w = seeded
    o = client.get("/api/analytics/overview", params={**rng(), "website_id": w["id"]}, headers=h).json()
    assert (o["page_views"], o["unique_visitors"], o["sessions"], o["new_visitors"], o["returning_visitors"]) == (3, 2, 2, 2, 0)
    assert o["bounce_rate"] == 50 and o["pages_per_session"] == 1.5 and o["avg_time_on_page_seconds"] == 60
    # empty period -> zeros, not errors
    empty = client.get("/api/analytics/overview", params={"from": (NOW - timedelta(days=40)).isoformat(), "to": (NOW - timedelta(days=30)).isoformat(), "website_id": w["id"]}, headers=h).json()
    assert empty["page_views"] == 0 and empty["bounce_rate"] == 0


def test_bounce_rate_is_single_page_sessions_over_all_sessions(client, seeded):
    """Assessment definition: single-page sessions / total sessions x 100. A click does not rescue a one-page visit."""
    _, h, w = seeded
    c = [{"id": "c1", "type": "pageview", "ts": ms(1), "pv": "p5", "path": "/", "title": "Home"},
         {"id": "c2", "type": "click", "ts": ms(1), "pv": "p5", "path": "/", "x": 10, "y": 10, "dw": 1000, "dh": 2000, "tag": "a", "sel": "a.nav"}]
    assert send(client, w["public_key"], c, vid="visitor-C-0003", sid="sess-C-0003").json()["ok"] is True
    o = client.get("/api/analytics/overview", params={**rng(), "website_id": w["id"]}, headers=h).json()
    assert o["sessions"] == 3 and round(o["bounce_rate"], 2) == 66.67          # B and C are single-page, A viewed 2 pages


def test_breakdowns_timeseries_pages_and_lists(client, seeded):
    _, h, w = seeded
    p = {**rng(), "website_id": w["id"]}
    g = lambda path, **x: client.get(path, params={**p, **x}, headers=h).json()
    assert {r["label"]: r["sessions"] for r in g("/api/analytics/traffic")} == {"organic_search": 1, "direct": 1}
    assert {r["label"]: r["sessions"] for r in g("/api/analytics/devices")} == {"desktop": 1, "mobile": 1}
    assert {r["label"]: r["sessions"] for r in g("/api/analytics/browsers")} == {"Chrome": 1, "Safari": 1}
    assert {r["label"] for r in g("/api/analytics/countries")} == {"IN", "US"}
    assert {r["label"]: r["sessions"] for r in g("/api/analytics/breakdown", dimension="os")} == {"Windows": 1, "iOS": 1}
    assert client.get("/api/analytics/breakdown", params={**p, "dimension": "password"}, headers=h).status_code == 422
    tp = {r["page_path"]: r for r in g("/api/analytics/pages")}
    assert tp["/"]["page_views"] == 2 and tp["/courses"]["page_views"] == 1 and tp["/"]["unique_visitors"] == 2
    day = g("/api/analytics/timeseries", bucket="day")
    assert sum(r["page_views"] for r in day) == 3
    assert len(g("/api/analytics/timeseries", bucket="hour")) >= 24
    v = g("/api/analytics/visitors")
    assert v["count"] == 2 and {r["device_category"] for r in v["rows"]} == {"desktop", "mobile"} and all("visitor_key" in r for r in v["rows"])
    s = g("/api/analytics/sessions")
    assert s["count"] == 2
    a = next(r for r in s["rows"] if r["entry_path"] == "/" and r["page_count"] == 2)
    assert a["exit_path"] == "/courses" and a["traffic_source"] == "organic_search" and a["interaction_count"] >= 3
    ev = client.get(f"/api/analytics/sessions/{a['id']}/events", headers=h).json()
    assert [e["event_type"] for e in ev][:2] == ["pageview", "scroll"] and "page_leave" not in {e["event_type"] for e in ev}
    assert len(g("/api/analytics/sessions", page_size=1)["rows"]) == 1


def test_date_validation(client, seeded):
    _, h, w = seeded
    f = lambda **p: client.get("/api/analytics/overview", params=p, headers=h).status_code
    assert f(**{"from": NOW.isoformat(), "to": (NOW - timedelta(days=1)).isoformat()}) == 422
    assert f(**{"from": (NOW - timedelta(days=400)).isoformat(), "to": NOW.isoformat()}) == 422
    assert f(**{**rng(), "tz": "Not/AZone"}) == 422
    assert f(**{"from": "yesterday", "to": "today"}) == 422
    assert f() == 422


def test_heatmap_scroll_events_and_funnel(client, seeded):
    _, h, w = seeded
    p = {**rng(), "website_id": w["id"]}
    pages = client.get("/api/heatmaps/pages", params=p, headers=h).json()
    assert pages == [{"page_path": "/", "clicks": 1, "page_views": 2}]
    hm = client.get("/api/heatmaps", params={**p, "path": "/", "device": "desktop"}, headers=h).json()
    assert hm["total_clicks"] == 1 and hm["points"][0]["n"] == 1 and hm["top_elements"][0]["selector"] == "#register"
    assert client.get("/api/heatmaps", params={**p, "path": "/", "device": "mobile"}, headers=h).json()["total_clicks"] == 0
    assert client.get("/api/heatmaps", params={**rng(), "path": "/"}, headers=h).status_code == 422          # needs one website
    sc = {r["page_path"]: r for r in client.get("/api/scroll-analytics", params=p, headers=h).json()}
    assert (sc["/"]["page_views"], sc["/"]["reached_25"], sc["/"]["reached_50"], sc["/"]["reached_75"]) == (2, 1, 1, 0)

    es = {e["event_name"]: e for e in client.get("/api/events", params=p, headers=h).json()}
    assert es["signup_click"]["event_count"] == 1 and es["registered"]["unique_visitors"] == 1
    tr = client.get("/api/events/trend", params={**p, "name": "registered"}, headers=h).json()
    assert sum(r["event_count"] for r in tr) == 1
    occ = client.get("/api/events/occurrences", params={**p, "name": "registered"}, headers=h).json()
    assert occ[0]["props"] == {"plan": "free"}

    steps = [{"label": "Landing", "step_type": "pageview", "match_value": "/"}, {"label": "Signup click", "step_type": "event", "match_value": "signup_click"},
             {"label": "Registered", "step_type": "event", "match_value": "registered"}]
    r = client.post("/api/funnels", json={"website_id": w["id"], "name": "Signup", "steps": steps}, headers=h)
    assert r.status_code == 201 and [s["position"] for s in r.json()["funnel_steps"]] == [1, 2, 3]
    fid = r.json()["id"]
    res = client.get(f"/api/funnels/{fid}/results", params={"from": p["from"], "to": p["to"]}, headers=h).json()
    assert [x["visitors"] for x in res] == [2, 1, 1]
    upd = client.put(f"/api/funnels/{fid}", json={"name": "Signup v2", "steps": steps[:2]}, headers=h).json()
    assert upd["name"] == "Signup v2" and len(upd["funnel_steps"]) == 2
    assert [x["visitors"] for x in client.get(f"/api/funnels/{fid}/results", params={"from": p["from"], "to": p["to"]}, headers=h).json()] == [2, 1]
    assert len(client.get("/api/funnels", params={"website_id": w["id"]}, headers=h).json()) == 1
    for bad in ({"website_id": w["id"], "name": "x", "steps": steps[:1]}, {"website_id": w["id"], "name": "x", "steps": [{**steps[0], "step_type": "nope"}] * 2},
                {"name": "x", "steps": steps}):
        assert client.post("/api/funnels", json=bad, headers=h).status_code == 422
    assert client.delete(f"/api/funnels/{fid}", headers=h).status_code == 204
    assert client.get("/api/funnels", params={"website_id": w["id"]}, headers=h).json() == []


def test_event_definitions(client, seeded):
    _, h, w = seeded
    r = client.post("/api/events/definitions", json={"website_id": w["id"], "name": "buy_now", "click_selector": "#buy"}, headers=h)
    assert r.status_code == 201
    assert client.post("/api/events/definitions", json={"website_id": w["id"], "name": "buy_now"}, headers=h).status_code == 409      # duplicate name
    assert client.post("/api/events/definitions", json={"website_id": w["id"], "name": "bad name!"}, headers=h).status_code == 422
    assert len(client.get("/api/events/definitions", params={"website_id": w["id"]}, headers=h).json()) == 1
    assert client.delete(f"/api/events/definitions/{r.json()['id']}", headers=h).status_code == 204


# ------------------------------------------------------------------ ownership / isolation
def test_users_cannot_see_or_change_each_others_data(client, seeded, new_user):
    _, ha, wa = seeded
    fa = client.post("/api/funnels", json={"website_id": wa["id"], "name": "A", "steps": [
        {"label": "a", "step_type": "pageview", "match_value": "/"}, {"label": "b", "step_type": "event", "match_value": "registered"}]}, headers=ha).json()
    da = client.post("/api/events/definitions", json={"website_id": wa["id"], "name": "x_rule", "click_selector": ".x"}, headers=ha).json()
    sess_a = client.get("/api/analytics/sessions", params=rng(), headers=ha).json()["rows"][0]["id"]
    _, hb = new_user("bob@test.dev")
    wb = add_site(client, hb, name="Bob site", url="http://bob.test")
    P = {**rng(), "website_id": wa["id"]}

    # Alice's website id in every kind of request -> 404 for Bob
    for path in ("/api/analytics/overview", "/api/analytics/timeseries", "/api/analytics/traffic", "/api/analytics/pages", "/api/analytics/visitors",
                 "/api/analytics/sessions", "/api/heatmaps/pages", "/api/scroll-analytics", "/api/events"):
        assert client.get(path, params=P, headers=hb).status_code == 404, path
    assert client.get("/api/funnels", params={"website_id": wa["id"]}, headers=hb).status_code == 404
    assert client.get("/api/events/definitions", params={"website_id": wa["id"]}, headers=hb).status_code == 404
    assert client.put(f"/api/websites/{wa['id']}", json={"name": "pwned"}, headers=hb).status_code == 404
    assert client.delete(f"/api/websites/{wa['id']}", headers=hb).status_code == 404
    assert client.put(f"/api/funnels/{fa['id']}", json={"name": "pwned", "steps": [{"label": "a", "step_type": "pageview", "match_value": "/"}] * 2}, headers=hb).status_code == 404
    assert client.delete(f"/api/funnels/{fa['id']}", headers=hb).status_code == 404
    assert client.get(f"/api/funnels/{fa['id']}/results", params={"from": P["from"], "to": P["to"]}, headers=hb).status_code == 404
    assert client.delete(f"/api/events/definitions/{da['id']}", headers=hb).status_code == 404
    assert client.post("/api/funnels", json={"website_id": wa["id"], "name": "inject", "steps": [{"label": "a", "step_type": "pageview", "match_value": "/"}] * 2}, headers=hb).status_code == 404
    assert client.post("/api/events/definitions", json={"website_id": wa["id"], "name": "inject"}, headers=hb).status_code == 404
    assert client.post("/api/insights/generate", json={"website_id": wa["id"], **{"from": P["from"], "to": P["to"]}}, headers=hb).status_code == 404

    # "All my websites" must contain none of Alice's data
    allp = rng()
    assert client.get("/api/analytics/overview", params=allp, headers=hb).json()["page_views"] == 0
    assert client.get("/api/analytics/visitors", params=allp, headers=hb).json()["count"] == 0
    assert client.get("/api/analytics/sessions", params=allp, headers=hb).json()["count"] == 0
    assert client.get("/api/analytics/traffic", params=allp, headers=hb).json() == []
    assert client.get("/api/events", params=allp, headers=hb).json() == []
    assert client.get(f"/api/analytics/sessions/{sess_a}/events", headers=hb).json() == []
    assert [w["id"] for w in client.get("/api/websites", headers=hb).json()] == [wb["id"]]
    assert client.get("/api/insights", headers=hb).json() is None
    # ...and Alice's data is untouched
    assert client.get("/api/analytics/overview", params=P, headers=ha).json()["page_views"] == 3
    assert client.get("/api/websites", headers=ha).json()[0]["name"] == "Demo"


def test_database_row_level_security_is_a_second_independent_layer(client, seeded, new_user):
    """Even if the Python checks were skipped, a session running as Bob cannot read Alice's rows."""
    from sqlalchemy import text
    from app.database.connection import get_engine, open_user_session
    _, ha, wa = seeded
    bob_id, _ = new_user("bob@test.dev")
    with get_engine().connect() as c:                                   # plain server connection sees everything
        assert c.execute(text("select count(*) from websites")).scalar() == 1
    db = open_user_session(bob_id)
    try:
        assert db.execute(text("select count(*) from websites")).scalar() == 0
        assert db.execute(text("select count(*) from analytics_events")).scalar() == 0
        assert db.execute(text("select (public.analytics_summary(null, now() - interval '1 day', now() + interval '1 hour', 'UTC'))->>'page_views'")).scalar() == "0"
        assert db.execute(text("select current_user")).scalar() == "authenticated"
        db.rollback()                                                    # a NEW transaction must still run as Bob
        assert db.execute(text("select current_user")).scalar() == "authenticated"
        with pytest.raises(Exception):                                    # collected data cannot be written by users
            db.execute(text("delete from analytics_events"))
            db.flush()
    finally:
        db.rollback()
        db.close()


def test_anonymous_cannot_read_analytics_in_any_way(client, seeded):
    _, h, w = seeded
    for path in ("/api/analytics/overview", "/api/analytics/visitors", "/api/events", "/api/heatmaps/pages", "/api/scroll-analytics", "/api/websites"):
        assert client.get(path, params={**rng(), "website_id": w["id"]}).status_code == 401, path
    r = client.get("/api/track/config", params={"k": w["public_key"]}, headers={"Origin": "http://localhost:5500"})
    assert set(r.json()) == {"ok", "tracking", "rules"}          # the public config endpoint exposes no analytics


def test_deleting_a_website_deletes_its_data(client, seeded):
    from sqlalchemy import text
    from app.database.connection import get_engine
    _, h, w = seeded
    assert client.delete(f"/api/websites/{w['id']}", headers=h).status_code == 204
    with get_engine().connect() as c:
        assert [c.execute(text(f"select count(*) from {t}")).scalar() for t in ("analytics_events", "sessions", "visitors")] == [0, 0, 0]


# ------------------------------------------------------------------ AI insights
def fake_ai(monkeypatch, behaviour):
    """Replaces the provider call. `behaviour(stats)` returns the model's text, or raises."""
    from app.services import insights_service as isv
    from app.services.ai_provider import AiConfig
    monkeypatch.setattr(isv, "read_ai_config", lambda s: AiConfig("gemini", "SECRET-KEY-123", "test-model"))
    calls = []

    def gen(cfg, system, prompt):
        calls.append(prompt)
        assert "visitor-A-0001" not in prompt and "SECRET-KEY-123" not in prompt            # no raw visitor ids / keys sent to the AI
        return behaviour(json.loads(prompt.split("\n\n", 1)[1]))
    monkeypatch.setattr(isv, "generate", gen)
    return calls


def good_ai(stats, bad=0):
    secs = []
    for i, k in enumerate(["traffic_overview", "performance_trends", "visitor_behavior", "conversion_opportunities", "traffic_source_analysis", "recommendations"]):
        t = "Conversions rose 73%" if i < bad else f"{stats['current']['page_views']} page views from {stats['current']['sessions']} sessions"
        secs.append({"key": k, "items": [{"title": t, "detail": f"{stats['current']['unique_visitors']} visitors.", "evidence": "metrics", "severity": "info"}]})
    return json.dumps({"headline": f"{stats['current']['page_views']} page views", "sections": secs})


def gen_body(w, **o):
    return {"website_id": w["id"], "from": rng()["from"], "to": rng()["to"], "tz": "Asia/Kolkata", **o}


def test_insights_rule_based_fallback_cache_history(client, seeded):
    _, h, w = seeded
    r = client.post("/api/insights/generate", json=gen_body(w), headers=h)
    assert r.status_code == 200
    d = r.json()
    assert d["source"] == "rules" and d["cached"] is False and "No AI provider configured" in d["ai_error"]
    assert [s["key"] for s in d["sections"]][0] == "traffic_overview" and len(d["sections"]) == 6
    assert all(i["evidence"] for s in d["sections"] for i in s["items"])
    assert d["stats"]["current"]["page_views"] == 3 and "visitor_key" not in json.dumps(d["stats"])
    blob = json.dumps(d)
    assert "Organic search" in blob or "Direct traffic" in blob
    d2 = client.post("/api/insights/generate", json=gen_body(w), headers=h).json()
    assert d2["cached"] is True and d2["headline"] == d["headline"]
    assert client.post("/api/insights/generate", json=gen_body(w, force=True), headers=h).json()["cached"] is False
    latest = client.get("/api/insights", params={"website_id": w["id"]}, headers=h).json()
    assert latest["sections"] and latest["source"] == "rules"


def test_insights_all_websites_and_empty_site(client, seeded):
    _, h, w = seeded
    empty = add_site(client, h, name="Empty", url="http://empty.test")
    d = client.post("/api/insights/generate", json=gen_body(empty), headers=h).json()
    assert d["headline"].startswith("No visitor data")
    allsites = client.post("/api/insights/generate", json={"from": rng()["from"], "to": rng()["to"]}, headers=h)
    assert allsites.status_code == 200 and allsites.json()["stats"]["site"] == "All websites"
    assert client.post("/api/insights/generate", json={"from": rng()["to"], "to": rng()["from"]}, headers=h).status_code == 422


def test_insights_ai_success_is_validated_and_used(client, seeded, monkeypatch):
    _, h, w = seeded
    calls = fake_ai(monkeypatch, good_ai)
    d = client.post("/api/insights/generate", json=gen_body(w), headers=h)
    assert d.status_code == 200 and "SECRET-KEY-123" not in d.text
    d = d.json()
    assert d["source"] == "ai" and d["provider"] == "gemini:test-model" and d["ai_error"] is None and len(calls) == 1
    assert client.post("/api/insights/generate", json=gen_body(w), headers=h).json()["cached"] is True and len(calls) == 1     # no repeated AI request


def test_insights_ai_failures_fall_back_to_rules(client, seeded, monkeypatch):
    _, h, w = seeded

    def boom(_stats):
        raise RuntimeError("Gemini HTTP 429")
    fake_ai(monkeypatch, boom)
    d = client.post("/api/insights/generate", json=gen_body(w, force=True), headers=h).json()
    assert d["source"] == "rules" and "AI provider failed" in d["ai_error"] and "429" in d["ai_error"] and d["sections"][0]["items"]
    fake_ai(monkeypatch, lambda s: "I am not JSON")
    d = client.post("/api/insights/generate", json=gen_body(w, force=True), headers=h).json()
    assert d["source"] == "rules" and "invalid JSON" in d["ai_error"]
    fake_ai(monkeypatch, lambda s: good_ai(s, bad=6))                     # the AI invents numbers everywhere
    d = client.post("/api/insights/generate", json=gen_body(w, force=True), headers=h).json()
    assert d["source"] == "rules" and "rejected" in d["ai_error"]
    fake_ai(monkeypatch, lambda s: good_ai(s, bad=1))                     # one invented item is dropped, the rest used
    d = client.post("/api/insights/generate", json=gen_body(w, force=True), headers=h).json()
    assert d["source"] == "ai" and "1 AI-written item(s) were discarded" in d["ai_error"]
    assert "73%" not in json.dumps(d["sections"])


def test_health(client, clean_db):
    assert client.get("/api/health").json() == {"status": "ok", "database": "ok"}
