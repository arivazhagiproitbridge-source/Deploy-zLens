// LOCAL TEST HELPER: fake Gemini-compatible server. MODE env: good | invented | error
import http from "node:http";
const mode = process.env.MODE || "good";
http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  if (mode === "error") { res.writeHead(503); return res.end("overloaded"); }
  const prompt = JSON.parse(body).contents[0].parts[0].text; const stats = JSON.parse(prompt.slice(prompt.indexOf("{")));
  const v = mode === "invented" ? 987 : stats.current.unique_visitors;
  const item = (t, d, e) => ({ title: t, detail: d, evidence: e, severity: "info" });
  const out = { headline: `AI says: ${stats.current.unique_visitors} visitors`, sections: ["traffic_overview", "performance_trends", "visitor_behavior", "conversion_opportunities", "traffic_source_analysis", "recommendations"].map((k) => ({ key: k, items: [item(`AI ${k} note`, `The site had ${v} unique visitors and ${stats.current.page_views} page views.`, `unique_visitors=${v}`), item("Second", `Bounce rate was ${stats.current.bounce_rate}%.`, "bounce_rate")] })) };
  res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }));
}).listen(54340);
