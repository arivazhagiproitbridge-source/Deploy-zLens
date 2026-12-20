// AI provider adapter. The dashboard never knows which provider is used: change AI_PROVIDER / AI_MODEL / AI_BASE_URL secrets only.
// API keys come from environment variables (Supabase secrets) and never leave the server.
export interface AiConfig { provider: string; apiKey: string; model: string; baseUrl?: string }

export function readAiConfig(env: { get(k: string): string | undefined }): AiConfig | null {
  const provider = (env.get("AI_PROVIDER") ?? "").toLowerCase();
  const apiKey = env.get("AI_API_KEY") ?? "";
  if (!provider || provider === "none" || !apiKey) return null;
  const defaults: Record<string, string> = { gemini: "gemini-2.5-flash", openai: "gpt-4o-mini" };
  return { provider, apiKey, model: env.get("AI_MODEL") ?? defaults[provider] ?? "", baseUrl: env.get("AI_BASE_URL") };
}

/** Returns the model's text answer (expected to be JSON). Throws on any failure; the caller falls back to rule-based insights. */
export async function generate(cfg: AiConfig, system: string, prompt: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const signal = AbortSignal.timeout(25_000);
  if (cfg.provider === "gemini") {
    const base = cfg.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    const r = await fetchFn(`${base}/models/${cfg.model}:generateContent`, {
      method: "POST", signal, headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } }),
    });
    if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
    const j = await r.json();
    const t = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
    if (!t) throw new Error("Gemini returned no text");
    return t;
  }
  if (cfg.provider === "openai") { // any OpenAI-compatible API (OpenAI, Groq, OpenRouter, ...) via AI_BASE_URL
    const base = cfg.baseUrl ?? "https://api.openai.com/v1";
    const r = await fetchFn(`${base}/chat/completions`, {
      method: "POST", signal, headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({ model: cfg.model, temperature: 0.2, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }),
    });
    if (!r.ok) throw new Error(`AI provider HTTP ${r.status}`);
    const j = await r.json();
    const t = j?.choices?.[0]?.message?.content;
    if (!t) throw new Error("AI provider returned no text");
    return t;
  }
  throw new Error(`Unknown AI_PROVIDER "${cfg.provider}" (use gemini, openai or none)`);
}
