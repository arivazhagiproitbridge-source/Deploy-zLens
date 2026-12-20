// LOCAL TEST HELPER: runs the two REAL Edge Function files under Deno behind one port (like `supabase functions serve`).
// Usage: deno run -A scripts/run-functions-locally.ts   (env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, optional AI_*)
const handlers = new Map<string, (r: Request) => Response | Promise<Response>>();
const realServe = Deno.serve;
let current = "";
// @ts-ignore: capture the handler each function registers instead of opening a port
Deno.serve = (h: (r: Request) => Response | Promise<Response>) => { handlers.set(current, h); return { finished: Promise.resolve() } as never; };
for (const name of ["collect-event", "generate-ai-insights"]) { current = name; await import(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url).href); }
realServe({ port: Number(Deno.env.get("FN_PORT") ?? 54331) }, (req) => {
  const name = new URL(req.url).pathname.split("/")[1];
  const h = handlers.get(name);
  return h ? h(req) : new Response("function not found", { status: 404 });
});
