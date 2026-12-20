// Edit these two values after you register the demo site in zLens (Websites -> Add website -> copy the site key).
window.ZLENS_DEMO = {
  apiUrl:  "http://localhost:8000",            // where the zLens FastAPI backend runs (it serves tracker.js and receives the events)
  siteKey: "zl_d28c51c553f48e21c18ade998a14d1c6"        // looks like zl_0123abcd...
};
// Loads the zLens tracker exactly like the generated snippet would:  <script src="API/tracker.js" data-site-key="..." async></script>
(function () {
  const apiUrl = "http://localhost:8000";
  const port = window.location.port || "5500";

  const xhr = new XMLHttpRequest();
  xhr.open("GET", `${apiUrl}/api/track/demo-key?port=${encodeURIComponent(port)}`, false);
  xhr.send(null);

  let siteKey = "";
  if (xhr.status === 200) {
    try {
      siteKey = JSON.parse(xhr.responseText).site_key || "";
    } catch (e) {}
  }

  window.ZLENS_DEMO = {
    apiUrl: apiUrl,
    siteKey: siteKey
  };
})();
