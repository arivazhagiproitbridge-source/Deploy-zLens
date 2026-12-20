"""AI provider path over REAL HTTP: FastAPI -> fake Gemini server (scripts/fake-gemini.mjs on :54340).
Usage (backend started with AI_PROVIDER=gemini AI_API_KEY=x AI_BASE_URL=http://localhost:54340):  python3 scripts/e2e_ai.py good|invented|error"""
import datetime, json, subprocess, sys, urllib.request
def call(method, url, body=None, headers=None):
    r = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    try: return json.load(urllib.request.urlopen(r, timeout=40))
    except urllib.error.HTTPError as e: return {"http_error": e.code}
tok = call("POST", "http://localhost:54321/auth/v1/token?grant_type=password", {"email": "owner@zlens.test", "password": "password123"})["access_token"]
site = subprocess.run(["psql", "-h", "/tmp", "-p", "54329", "-U", "pgrun", "-d", "zlens_test", "-t", "-A", "-c", "select id from websites where name='Demo Academy'"], capture_output=True, text=True).stdout.strip()
now = datetime.datetime.now(datetime.timezone.utc)
body = {"website_id": site, "from": (now - datetime.timedelta(days=7)).isoformat(), "to": (now + datetime.timedelta(hours=1)).isoformat(), "tz": "Asia/Kolkata", "force": True}
r = call("POST", "http://localhost:8000/api/insights/generate", body, {"Authorization": "Bearer " + tok})
print(sys.argv[1], "-> source=", r.get("source"), "| provider=", r.get("provider"), "| headline=", r.get("headline"), "| ai_error=", (r.get("ai_error") or "")[:120], r.get("http_error", ""))
if sys.argv[1] == "good": print("no auth ->", call("POST", "http://localhost:8000/api/insights/generate", body).get("http_error"))
