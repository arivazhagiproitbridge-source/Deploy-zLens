"""Pure-logic tests: no database, no network."""
import json
import time

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import HTTPException

from app.core import security
from app.core.config import Settings
from app.core.ratelimit import RateLimiter
from app.services import ai_provider, tracking_service as ts
from app.services.insights_rules import (build_prompt, change_pct, find_invented_number, r1, rule_insights, validate_ai_result, SECTION_TITLES)
from tests.conftest import SECRET, make_token

UID = "3f2c1d1e-6b0a-4a45-9d0e-2b9f6c7d8e01"


# ---------------------------------------------------------------- authentication
def test_valid_hs256_token_gives_user():
    u = security.decode_token(make_token(UID, "a@b.co"))
    assert u.id == UID and u.email == "a@b.co"


@pytest.mark.parametrize("token", [
    "not-a-jwt",
    jwt.encode({"sub": UID, "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 60}, "wrong-secret-wrong-secret-wrong-secret", algorithm="HS256"),
    make_token(UID, exp=int(time.time()) - 10),                      # expired
    make_token(UID, role="anon"),                                    # anon key is not a signed-in user
    make_token("not-a-uuid"),
    make_token(UID, aud="something-else"),
])
def test_bad_tokens_are_rejected(token):
    with pytest.raises(HTTPException) as e:
        security.decode_token(token)
    assert e.value.status_code == 401


def test_es256_token_verified_with_published_public_key(monkeypatch):
    priv = ec.generate_private_key(ec.SECP256R1())
    tok = jwt.encode({"sub": UID, "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 60}, priv, algorithm="ES256", headers={"kid": "k1"})

    class FakeJwks:
        def get_signing_key_from_jwt(self, _t):
            return type("K", (), {"key": priv.public_key()})()
    monkeypatch.setattr(security, "get_settings", lambda: Settings(supabase_url="https://abc.supabase.co", _env_file=None))
    monkeypatch.setattr(security, "_jwks_client", lambda url: FakeJwks())
    assert security.decode_token(tok).id == UID
    other = ec.generate_private_key(ec.SECP256R1())          # signed by a different key -> rejected
    forged = jwt.encode({"sub": UID, "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 60}, other, algorithm="ES256")
    with pytest.raises(HTTPException) as e:
        security.decode_token(forged)
    assert e.value.status_code == 401


def test_alg_none_is_rejected():
    tok = jwt.encode({"sub": UID, "role": "authenticated", "aud": "authenticated"}, None, algorithm="none")
    with pytest.raises(HTTPException) as e:
        security.decode_token(tok)
    assert e.value.status_code == 401


# ---------------------------------------------------------------- tracking helpers
KEY = "zl_" + "a" * 32


def body(**over):
    b = {"k": KEY, "ctx": {"vid": "visitor-0001", "sid": "session-0001"}, "events": [{"id": "e1", "type": "pageview", "ts": 1, "path": "/"}]}
    b.update(over)
    return json.dumps(b).encode()


def test_parse_payload_accepts_valid_and_filters_unknown_event_types():
    p, err = ts.parse_payload(body(events=[{"type": "pageview"}, {"type": "hack"}, {"nope": 1}, "x"]))
    assert err is None and [e["type"] for e in p.events] == ["pageview"]


@pytest.mark.parametrize("raw,msg", [
    (b"{", "invalid json"), (b"[]", "invalid payload"),
    (body(k="zl_short"), "invalid key"), (body(k=123), "invalid key"),
    (body(ctx={"vid": "x", "sid": "session-0001"}), "invalid ctx"),
    (body(ctx="no"), "invalid ctx"),
    (body(events=[]), "invalid events"),
    (body(events=[{"type": "nope"}]), "no valid events"),
    (body(events=[{"type": "pageview"}] * 51), "invalid events"),
    (b"x" * (ts.MAX_BODY_BYTES + 1), "payload too large"),
])
def test_parse_payload_rejects_bad_input(raw, msg):
    p, err = ts.parse_payload(raw)
    assert p is None and err == msg


def test_origin_host_prefers_origin_and_keeps_port():
    assert ts.origin_host("http://Localhost:5500", None) == "localhost:5500"
    assert ts.origin_host(None, "https://shop.example.com/a/b?x=1") == "shop.example.com"
    assert ts.origin_host("null", "https://x.io/") == "x.io"
    assert ts.origin_host(None, None) is None


def test_country_headers_and_ip():
    assert ts.country_from_headers({"cf-ipcountry": "in"}) == "IN"
    assert ts.country_from_headers({"cf-ipcountry": "XX"}) is None
    assert ts.country_from_headers({"x-vercel-ip-country": "<script>"}) is None
    assert ts.client_ip({"x-forwarded-for": "1.2.3.4, 10.0.0.1"}, "9.9.9.9") == "1.2.3.4"
    assert ts.client_ip({}, "9.9.9.9") == "9.9.9.9"
    assert ts.lookup_country("1.2.3.4", "none") is None


def test_rate_limiter_blocks_then_recovers():
    r = RateLimiter(3, 60)
    assert [r.allow("a", now=0) for _ in range(5)] == [True, True, True, False, False]
    assert r.allow("b", now=0)                    # other keys are independent
    assert r.allow("a", now=61)                   # new window


# ---------------------------------------------------------------- insights rules + AI validation
def S(**o):
    base = dict(page_views=120, unique_visitors=50, sessions=70, avg_session_seconds=95, bounce_rate=66.7, pages_per_session=1.7,
                new_visitors=30, returning_visitors=20, avg_time_on_page_seconds=40)
    return {**base, **o}


STATS = {
    "site": "Demo", "range": {"from": "2026-12-01T00:00:00+00:00", "to": "2026-12-08T00:00:00+00:00", "days": 7},
    "current": S(), "previous": S(unique_visitors=40, page_views=100, sessions=60),
    "changes": {"visitors_pct": change_pct(50, 40), "page_views_pct": 20, "sessions_pct": 16.7, "duration_pct": 5, "bounce_points": 3},
    "sources": [{"label": "organic_search", "sessions": 40, "share_pct": 57.1}, {"label": "direct", "sessions": 30, "share_pct": 42.9}],
    "devices": [{"label": "mobile", "sessions": 45, "share_pct": 64.3}, {"label": "desktop", "sessions": 25, "share_pct": 35.7}],
    "countries": [{"label": "India", "sessions": 50, "share_pct": 71.4}],
    "top_pages": [{"path": "/", "views": 60, "share_pct": 50, "avg_time_seconds": 42}],
    "scroll": {"reach_25_pct": 90, "reach_50_pct": 60, "reach_75_pct": 40, "reach_100_pct": 20, "early_leave_pages": [{"path": "/courses", "views": 12, "reach_50_pct": 25}]},
    "funnels": [{"name": "Signup", "steps": [{"label": "Landing", "visitors": 50, "continue_pct": None}, {"label": "Registered", "visitors": 5, "continue_pct": 10}],
                 "worst_drop": {"from": "Landing", "to": "Registered", "drop_pct": 90}}],
    "events": [{"name": "signup_click", "count": 14, "unique_visitors": 12}],
}


def test_rounding_matches_display_expectations():
    assert r1(25.0) == 25 and str(r1(25.0)) == "25" and r1(66.65) in (66.6, 66.7) and r1(2.25) == 2.3
    assert change_pct(50, 40) == 25 and change_pct(5, 0) is None


def test_rule_insights_cover_all_sections_with_evidence():
    r = rule_insights(STATS)
    assert [s["key"] for s in r["sections"]] == list(SECTION_TITLES)
    assert all(i["evidence"] and i["title"] for s in r["sections"] for i in s["items"])
    assert "increased by 25%" in r["sections"][0]["items"][0]["title"]
    blob = json.dumps(r)
    for needle in ("majority of your visitors", "before reaching the bottom", "high drop-off", "Organic search is your strongest traffic source"):
        assert needle in blob
    assert r["headline"].startswith("Traffic up 25%")


def test_rule_insights_with_no_data_is_graceful():
    r = rule_insights({**STATS, "current": S(sessions=0)})
    assert r["headline"].startswith("No visitor data") and len(r["sections"]) == 6


def test_invented_numbers_are_detected():
    assert find_invented_number("Traffic grew by 25%", STATS) is None
    assert find_invented_number("Traffic grew by 73%", STATS) == 73
    assert find_invented_number("from 2026-12-01 to 2026-12-08, top 3 pages", STATS) is None
    assert find_invented_number("avg session of 1.6 minutes", STATS) is None        # 95 s = 1.58 min (derived)


def _ai_json(stats, bad=0):
    """A model answer with one item per section (two for recommendations); the first `bad` sections contain an invented number."""
    def good():
        return {"title": f"{stats['current']['page_views']} page views", "detail": f"{stats['current']['sessions']} sessions.", "evidence": "page views", "severity": "info"}
    secs = []
    for i, k in enumerate(SECTION_TITLES):
        it = {"title": "Conversions rose 73%", "detail": "Because of 9999 clicks.", "evidence": "x", "severity": "good"} if i < bad else good()
        secs.append({"key": k, "items": [it] + ([good()] if k == "recommendations" else [])})
    return json.dumps({"headline": "Traffic up 25%", "sections": secs})


def test_validate_ai_result_accepts_good_output_and_code_fences():
    good = _ai_json(STATS)
    res, dropped, err = validate_ai_result(good, STATS)
    assert res and dropped == 0 and err is None and len(res["sections"]) == 6
    assert validate_ai_result("```json\n" + good + "\n```", STATS)[0] is not None


def test_validate_ai_result_rejects_garbage_and_fabrication():
    assert validate_ai_result("not json", STATS)[0] is None
    assert validate_ai_result("{}", STATS)[0] is None
    res, dropped, err = validate_ai_result(_ai_json(STATS, bad=5), STATS)
    assert res is None and "rejected" in err
    res, dropped, err = validate_ai_result(_ai_json(STATS, bad=1), STATS)       # one bad item is dropped, the rest kept
    assert res is not None and dropped == 1


def test_prompt_contains_only_aggregates():
    p = build_prompt(STATS)
    assert "2026-12-01 to 2026-12-08" in p and '"unique_visitors":50' in p


# ---------------------------------------------------------------- AI provider adapter
def test_ai_config_defaults_and_disabled():
    assert ai_provider.read_ai_config(Settings(ai_provider="none", _env_file=None)) is None
    assert ai_provider.read_ai_config(Settings(ai_provider="gemini", ai_api_key="", _env_file=None)) is None
    assert ai_provider.read_ai_config(Settings(ai_provider="gemini", ai_api_key="k", _env_file=None)).model == "gemini-2.5-flash"
    assert ai_provider.read_ai_config(Settings(ai_provider="OpenAI", ai_api_key="k", _env_file=None)).model == "gpt-4o-mini"


def test_gemini_key_goes_in_header_not_url_and_errors_raise():
    seen = {}

    def handler(req: httpx.Request):
        seen["url"], seen["key"] = str(req.url), req.headers.get("x-goog-api-key")
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "{}"}]}}]})
    c = httpx.Client(transport=httpx.MockTransport(handler))
    assert ai_provider.generate(ai_provider.AiConfig("gemini", "SECRET", "m"), "s", "p", c) == "{}"
    assert "SECRET" not in seen["url"] and seen["key"] == "SECRET"
    bad = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(429, text="no")))
    with pytest.raises(RuntimeError, match="429"):
        ai_provider.generate(ai_provider.AiConfig("gemini", "k", "m"), "s", "p", bad)
    oa = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"choices": [{"message": {"content": "{\"a\":1}"}}]})))
    assert ai_provider.generate(ai_provider.AiConfig("openai", "k", "m"), "s", "p", oa) == '{"a":1}'
    with pytest.raises(RuntimeError, match="Unknown AI_PROVIDER"):
        ai_provider.generate(ai_provider.AiConfig("nope", "k", "m"), "s", "p")
