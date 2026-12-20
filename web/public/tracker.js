/*!
 * zLens tracker — vanilla JavaScript, no dependencies.
 *
 * Install (the dashboard generates this for you):
 *   <script src="https://YOUR-APP/tracker.js" data-site-key="zl_..." data-api="https://xxx.supabase.co/functions/v1/collect-event" async></script>
 *
 * Optional attributes:  data-respect-dnt="true"  -> do nothing when the browser sends Do-Not-Track
 *
 * Public API:  window.zLens.track("button_clicked", { button_name: "Register Now" })
 *
 * Privacy: random visitor id in localStorage (no fingerprinting), never reads input values,
 * click selectors use tag/id/class only (never text), session replay masks all inputs.
 */
(function () {
  "use strict";
  if (window.__zlensLoaded) return;
  window.__zlensLoaded = true;

  // ---------- configuration ----------
  var script = document.currentScript || (function () {
    var s = document.querySelectorAll("script[data-site-key]");
    return s[s.length - 1];
  })();
  if (!script) return;
  var KEY = script.getAttribute("data-site-key");
  var API = script.getAttribute("data-api");
  if (!KEY || !API) { console.warn("[zLens] data-site-key and data-api are required"); return; }
  if (script.getAttribute("data-respect-dnt") === "true" && navigator.doNotTrack === "1") return;
  var BASE = script.src ? script.src.replace(/[^\/]*$/, "") : "";

  var SESSION_TIMEOUT = 30 * 60 * 1000; // 30 minutes of inactivity -> new session
  var FLUSH_INTERVAL = 3000;
  var HEARTBEAT_INTERVAL = 20000;
  var MAX_QUEUE = 200;
  var MAX_CLICKS_PER_PAGE = 50;

  // ---------- tiny helpers ----------
  var now = function () { return Date.now(); };
  function rid(bytes) {
    var a = new Uint8Array(bytes || 12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    var s = ""; for (var i = 0; i < a.length; i++) s += (a[i] < 16 ? "0" : "") + a[i].toString(16);
    return s;
  }
  var mem = {};
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return mem[k] || null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { mem[k] = v; } },
    del: function (k) { try { window.localStorage.removeItem(k); } catch (e) { delete mem[k]; } }
  };
  function json(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  // ---------- visitor id (random, persisted; no fingerprinting) ----------
  var visitorId = store.get("zl_vid");
  if (!visitorId || visitorId.length < 8) { visitorId = rid(12); store.set("zl_vid", visitorId); }

  // ---------- device / browser / OS ----------
  var ua = navigator.userAgent || "";
  function detectDevice() {
    if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "tablet";
    if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(ua)) return "mobile";
    // iPadOS reports a Mac user agent but has touch points
    if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return "tablet";
    return "desktop";
  }
  function detectBrowser() {
    if (/Edg\//.test(ua)) return "Edge";
    if (/OPR\/|Opera/.test(ua)) return "Opera";
    if (/SamsungBrowser/.test(ua)) return "Samsung Internet";
    if (/Firefox\/|FxiOS/.test(ua)) return "Firefox";
    if (/Chrome\/|CriOS/.test(ua)) return "Chrome";
    if (/Safari\//.test(ua)) return "Safari";
    return "Other";
  }
  function detectOS() {
    if (/Windows/i.test(ua)) return "Windows";
    if (/Android/i.test(ua)) return "Android";
    if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "iOS";
    if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
    if (/CrOS/i.test(ua)) return "ChromeOS";
    if (/Linux/i.test(ua)) return "Linux";
    return "Other";
  }
  var DEVICE = detectDevice(), BROWSER = detectBrowser(), OS = detectOS();

  // ---------- traffic source classification ----------
  var SEARCH = /(^|\.)(google|bing|duckduckgo|yahoo|baidu|yandex|ecosia|brave|startpage|ask|qwant)\./i;
  var SOCIAL = /(^|\.)(facebook|fb|instagram|twitter|x|t|linkedin|lnkd|reddit|pinterest|youtube|youtu|tiktok|whatsapp|telegram|snapchat|quora|medium|threads)\.(com|co|be|me|in|org|net|ly)$/i;
  var MAIL = /(^|\.)(mail\.google|outlook|mail\.yahoo|mail\.live|proton|mail)\./i;
  function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return ""; } }
  function classify(referrer, utm) {
    var medium = (utm.utm_medium || "").toLowerCase(), source = (utm.utm_source || "").toLowerCase();
    if (/^(email|e-mail|newsletter|mail)$/.test(medium) || /newsletter|mailchimp/.test(source)) return "email";
    if (/^(cpc|ppc|paid|paidsearch|paid-social|paidsocial|display|banner|retargeting|ads?)$/.test(medium)) return "paid";
    if (/^(social|social-network|sm|paid_social)$/.test(medium)) return "social";
    if (medium === "organic") return "organic_search";
    var h = hostOf(referrer);
    if (!h) return source ? "referral" : "direct";
    if (h === location.hostname.replace(/^www\./, "")) return "direct"; // internal referrer
    if (SEARCH.test(h)) return "organic_search";
    if (SOCIAL.test(h)) return "social";
    if (MAIL.test(h)) return "email";
    return "referral";
  }
  function readUtm() {
    var o = {}, p = new URLSearchParams(location.search);
    ["utm_source", "utm_medium", "utm_campaign"].forEach(function (k) { var v = p.get(k); if (v) o[k] = v.slice(0, 100); });
    return o;
  }

  // ---------- session (30 min inactivity timeout, shared across tabs via localStorage) ----------
  var session = null;
  function newSession() {
    var utm = readUtm();
    var ref = document.referrer || "";
    if (hostOf(ref) === location.hostname.replace(/^www\./, "")) ref = "";
    return {
      id: rid(12), start: now(), last: now(),
      ctx: {
        ref: ref.slice(0, 500), ref_domain: hostOf(ref),
        utm_source: utm.utm_source || null, utm_medium: utm.utm_medium || null, utm_campaign: utm.utm_campaign || null,
        source: classify(ref, utm)
      }
    };
  }
  function touchSession() {
    var t = now();
    var s = json(store.get("zl_sess"));
    if (!s || !s.id || t - s.last > SESSION_TIMEOUT) s = newSession();
    s.last = t;
    store.set("zl_sess", JSON.stringify(s));
    session = s;
    return s;
  }

  // ---------- event queue + delivery ----------
  var queue = json(store.get("zl_q")) || [];   // unsent events survive reloads
  var flushTimer = null, backoff = 0, sending = false, disabled = false;

  function persistQueue() { store.set("zl_q", JSON.stringify(queue.slice(-MAX_QUEUE))); }

  function push(type, extra, immediate) {
    if (disabled) return;
    var s = touchSession();
    var ev = { id: rid(10), type: type, ts: now() };
    for (var k in extra) ev[k] = extra[k];
    queue.push({ sid: s.id, ctx: s.ctx, ev: ev });
    if (queue.length > MAX_QUEUE) queue.shift();
    persistQueue();
    if (immediate || queue.length >= 10) flush(false); else schedule();
  }
  function schedule() { if (!flushTimer) flushTimer = setTimeout(function () { flushTimer = null; flush(false); }, FLUSH_INTERVAL + backoff); }

  function payloadFor(items) {
    var first = items[0];
    return JSON.stringify({
      k: KEY,
      ctx: {
        vid: visitorId, sid: first.sid, sent_at: now(), device: DEVICE, browser: BROWSER, os: OS,
        sw: screen.width, sh: screen.height,
        ref: first.ctx.ref, ref_domain: first.ctx.ref_domain, source: first.ctx.source,
        utm_source: first.ctx.utm_source, utm_medium: first.ctx.utm_medium, utm_campaign: first.ctx.utm_campaign
      },
      events: items.map(function (i) { return i.ev; })
    });
  }

  // One request per session id (a queue persisted across a session timeout can contain two sessions).
  function flush(useBeacon) {
    if (!queue.length || (sending && !useBeacon)) return;
    var sid = queue[0].sid;
    var batch = queue.filter(function (q) { return q.sid === sid; }).slice(0, 50);
    var body = payloadFor(batch);
    var ids = {}; batch.forEach(function (b) { ids[b.ev.id] = 1; });
    function done() { queue = queue.filter(function (q) { return !ids[q.ev.id]; }); persistQueue(); backoff = 0; sending = false; if (queue.length) flush(false); }

    if (useBeacon && navigator.sendBeacon) {
      // text/plain keeps this a "simple" CORS request (no preflight), which sendBeacon requires
      if (navigator.sendBeacon(API, new Blob([body], { type: "text/plain" }))) { done(); }
      return;
    }
    sending = true;
    fetch(API, { method: "POST", body: body, headers: { "Content-Type": "text/plain" }, keepalive: true, credentials: "omit" })
      .then(function (r) {
        if (r.ok) return done();
        if (r.status >= 400 && r.status < 500 && r.status !== 429) { // permanent problem (bad key, domain, disabled): drop and stop
          if (r.status === 403 || r.status === 404) disabled = true;
          return done();
        }
        throw new Error("retry");
      })
      .catch(function () {                        // network error / 5xx / 429 -> keep events, retry with backoff
        sending = false; backoff = Math.min((backoff || 2000) * 2, 60000); schedule();
      });
  }

  // ---------- page state ----------
  var page = null;
  function docSize() {
    var d = document.documentElement, b = document.body || d;
    return {
      w: Math.max(d.scrollWidth, b.scrollWidth, d.clientWidth, 1),
      h: Math.max(d.scrollHeight, b.scrollHeight, d.clientHeight, 1)
    };
  }
  function startPage() {
    var path = location.pathname + location.search.replace(/([?&])(utm_[a-z]+|fbclid|gclid)=[^&]*/gi, "").replace(/^&/, "?").replace(/\?$/, "");
    page = {
      pv: rid(8), path: path, url: location.href.split("#")[0], start: now(),
      active: 0, visibleSince: document.visibilityState === "visible" ? now() : null,
      milestones: {}, clicks: 0, left: false
    };
    push("pageview", {
      pv: page.pv, path: page.path, url: page.url, title: (document.title || "").slice(0, 300),
      vw: window.innerWidth, vh: window.innerHeight
    }, true);
    setTimeout(checkScroll, 1200); // pages that fit on screen count as fully seen
  }
  function activeMs() {
    return Math.round(page.active + (page.visibleSince ? now() - page.visibleSince : 0));
  }
  // page_leave carries the ACTIVE (visible) time; the server keeps the longest value per page view
  function leavePage(useBeacon) {
    if (!page) return;
    push("page_leave", { pv: page.pv, id: page.pv + "-leave", path: page.path, dur: activeMs() }, false);
    flush(useBeacon);
  }

  // ---------- visibility / unload ----------
  document.addEventListener("visibilitychange", function () {
    if (!page) return;
    if (document.visibilityState === "hidden") {
      if (page.visibleSince) { page.active += now() - page.visibleSince; page.visibleSince = null; }
      leavePage(true);
      flushReplay(true);
    } else if (!page.visibleSince) {
      page.visibleSince = now(); lastInteraction = now(); touchSession();
    }
  });
  window.addEventListener("pagehide", function () {
    if (page && page.visibleSince) { page.active += now() - page.visibleSince; page.visibleSince = null; }
    leavePage(true); flushReplay(true);
  });

  // ---------- SPA navigation (history API, back/forward) ----------
  function onRoute() {
    var url = location.href.split("#")[0];
    if (page && url === page.url) return; // avoid duplicate page views
    if (page) { if (page.visibleSince) { page.active += now() - page.visibleSince; page.visibleSince = null; } leavePage(false); }
    startPage();
  }
  ["pushState", "replaceState"].forEach(function (m) {
    var orig = history[m];
    history[m] = function () { var r = orig.apply(this, arguments); setTimeout(onRoute, 0); return r; };
  });
  window.addEventListener("popstate", function () { setTimeout(onRoute, 0); });

  // ---------- scroll depth (25/50/75/100, each once per page view) ----------
  var scrollTick = false;
  function checkScroll() {
    scrollTick = false;
    if (!page) return;
    var d = docSize(), vh = window.innerHeight;
    var seen = (window.pageYOffset || document.documentElement.scrollTop || 0) + vh;
    var pct = Math.min(100, Math.floor((seen / d.h) * 100));
    if (d.h <= vh * 1.05) pct = 100;
    [25, 50, 75, 100].forEach(function (m) {
      if (pct >= m && !page.milestones[m]) {
        page.milestones[m] = true;
        push("scroll", { pv: page.pv, path: page.path, depth: m });
      }
    });
  }
  window.addEventListener("scroll", function () {
    lastInteraction = now();
    if (!scrollTick) { scrollTick = true; setTimeout(checkScroll, 150); }
  }, { passive: true });

  // ---------- clicks (heatmap) ----------
  var lastInteraction = now();
  function safeSelector(el) {
    var parts = [], depth = 0;
    while (el && el.nodeType === 1 && el !== document.body && depth < 3) {
      var p = el.tagName.toLowerCase();
      if (el.id && /^[A-Za-z][\w-]{0,40}$/.test(el.id)) { parts.unshift(p + "#" + el.id); break; }
      var cls = (typeof el.className === "string" ? el.className : "").split(/\s+/)
        .filter(function (c) { return /^[A-Za-z][\w-]{0,30}$/.test(c); }).slice(0, 2);
      parts.unshift(p + (cls.length ? "." + cls.join(".") : ""));
      el = el.parentElement; depth++;
    }
    return parts.join(" > ").slice(0, 200);
  }
  var rules = [];
  document.addEventListener("click", function (e) {
    lastInteraction = now();
    if (!page || !e.target || !e.target.closest) return;
    if (e.target.closest("[data-zlens-ignore]")) return;
    // no-code custom-event rules configured in the dashboard
    for (var i = 0; i < rules.length; i++) {
      try { if (e.target.closest(rules[i].selector)) { track(rules[i].name, { selector: rules[i].selector }); } } catch (err) { /* bad selector */ }
    }
    if (page.clicks >= MAX_CLICKS_PER_PAGE) return;
    page.clicks++;
    var d = docSize();
    var x = (e.pageX / d.w) * 100, y = (e.pageY / d.h) * 100;
    if (!isFinite(x) || !isFinite(y)) return;
    push("click", {
      pv: page.pv, path: page.path, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100,
      dw: d.w, dh: d.h, vw: window.innerWidth, vh: window.innerHeight,
      tag: e.target.tagName.toLowerCase(), sel: safeSelector(e.target)
    });
  }, true);
  ["mousemove", "keydown", "touchstart"].forEach(function (t) {
    document.addEventListener(t, function () { lastInteraction = now(); }, { passive: true, capture: true });
  });

  // ---------- heartbeat: keeps "active now" accurate; stops when idle or hidden ----------
  setInterval(function () {
    if (document.visibilityState !== "visible" || !page || disabled) return;
    if (now() - lastInteraction > 5 * 60 * 1000) return; // idle for 5 min -> not "active"
    push("heartbeat", {});
  }, HEARTBEAT_INTERVAL);
  setInterval(function () { if (queue.length && !sending) flush(false); }, 10000);

  // ---------- custom events ----------
  function cleanProps(p) {
    var out = {}, n = 0;
    if (!p || typeof p !== "object") return null;
    for (var k in p) {
      if (n >= 10 || !Object.prototype.hasOwnProperty.call(p, k)) continue;
      var v = p[k];
      if (typeof v === "string") out[String(k).slice(0, 40)] = v.slice(0, 200);
      else if (typeof v === "number" || typeof v === "boolean") out[String(k).slice(0, 40)] = v;
      else continue;
      n++;
    }
    return out;
  }
  function track(name, props) {
    if (typeof name !== "string" || !/^[a-zA-Z0-9_.:-]{1,64}$/.test(name)) {
      console.warn("[zLens] event names may only use letters, numbers, _ . : - (max 64 chars)"); return;
    }
    push("custom", { name: name, props: cleanProps(props), pv: page && page.pv, path: page ? page.path : location.pathname }, false);
  }

  // ---------- optional session replay (rrweb, loaded only if the site owner enabled it) ----------
  var replayBuf = [], replayCounter = 0, replayStop = null, replayRetries = {};
  function flushReplay(useBeacon) {
    if (!replayBuf.length) return;
    var chunk = replayBuf; replayBuf = [];
    var seq = now() * 10 + (replayCounter++ % 10);
    var body = JSON.stringify({ k: KEY, replay: { sid: session ? session.id : "", seq: seq, events: chunk } });
    if (body.length > 900000) return; // too large for one request: drop this chunk rather than hurt the page
    if (useBeacon && navigator.sendBeacon) { navigator.sendBeacon(API, new Blob([body], { type: "text/plain" })); return; }
    fetch(API, { method: "POST", body: body, headers: { "Content-Type": "text/plain" }, keepalive: true, credentials: "omit" })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (j) {
        if (j && j.error === "session_not_found" && (replayRetries[seq] = (replayRetries[seq] || 0) + 1) < 3) {
          replayBuf = chunk.concat(replayBuf); // the page-view batch has not landed yet; try again later
        } else if (j && (j.error === "replay_limit_reached" || j.error === "replay_disabled") && replayStop) { replayStop(); replayStop = null; }
      }).catch(function () { /* replay is best-effort */ });
  }
  function startReplay() {
    var s = document.createElement("script");
    s.src = BASE + "rrweb.min.js"; s.async = true;
    s.onload = function () {
      var rr = window.rrweb; if (!rr || !rr.record) return;
      replayStop = rr.record({
        emit: function (event) { replayBuf.push(event); if (replayBuf.length >= 150) flushReplay(false); },
        maskAllInputs: true,                                  // every input value is replaced by ***
        maskInputOptions: { password: true, email: true, tel: true, text: true, textarea: true, select: true, number: true },
        blockClass: "zl-block", blockSelector: "[data-zlens-block],input[type=password],[autocomplete^=cc-]",
        maskTextClass: "zl-mask", maskTextSelector: "[data-zlens-mask]",
        sampling: { mousemove: true, mouseInteraction: true, scroll: 150, input: "last" },
        recordCanvas: false, collectFonts: false
      });
      setInterval(function () { flushReplay(false); }, 5000);
    };
    document.head.appendChild(s);
  }
  function loadConfig() {
    fetch(API + "?k=" + encodeURIComponent(KEY), { credentials: "omit" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (c) {
        if (!c || !c.ok) return;
        rules = Array.isArray(c.rules) ? c.rules.slice(0, 50) : [];
        if (c.replay) startReplay();
      }).catch(function () {});
  }

  // ---------- public API + start ----------
  var pending = (window.zLens && window.zLens.q) || [];
  window.zLens = {
    track: track,
    pageview: function () { onRoute(); },
    version: "1.0.0"
  };
  pending.forEach(function (c) { try { track(c[0], c[1]); } catch (e) { /* ignore */ } });

  startPage();
  loadConfig();
  if (queue.length > 1) flush(false); // send events left over from a previous page load
})();
