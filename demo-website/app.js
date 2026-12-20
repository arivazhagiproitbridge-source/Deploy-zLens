// Demo behaviour: sends custom events with the public zLens API. Form CONTENTS are never sent - only the fact that a form was submitted.
function zTrack(name, props) { if (window.zLens) window.zLens.track(name, props); else (window.zLens = window.zLens || { q: [] }).q.push([name, props]); }
document.addEventListener("click", function (e) {
  var el = e.target.closest("[data-track]");
  if (el) zTrack(el.getAttribute("data-track"), { button_name: el.getAttribute("data-name") || el.textContent.trim() });
});
var reg = document.getElementById("register-form");
if (reg) reg.addEventListener("submit", function (e) {
  e.preventDefault();
  zTrack("registration_completed", { plan: reg.plan.value });   // note: no name / email / password
  document.getElementById("register-done").textContent = "Thanks! (demo only - nothing was stored)";
});
var contact = document.getElementById("contact-form");
if (contact) contact.addEventListener("submit", function (e) {
  e.preventDefault();
  zTrack("contact_form_submitted");
  document.getElementById("contact-done").textContent = "Message sent (demo only).";
});
