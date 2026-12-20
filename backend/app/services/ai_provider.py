"""Optional AI provider adapter. The dashboard never depends on it: any failure falls back to rule-based insights.
The API key is read from server environment variables only and never leaves the server."""
from dataclasses import dataclass

import httpx

from app.core.config import Settings

DEFAULT_MODELS = {"gemini": "gemini-2.5-flash", "openai": "gpt-4o-mini"}


@dataclass
class AiConfig:
    provider: str
    api_key: str
    model: str
    base_url: str | None = None


def read_ai_config(settings: Settings) -> AiConfig | None:
    provider = settings.ai_provider.strip().lower()
    if not provider or provider == "none" or not settings.ai_api_key:
        return None
    return AiConfig(provider, settings.ai_api_key, settings.ai_model or DEFAULT_MODELS.get(provider, ""), settings.ai_base_url or None)


def generate(cfg: AiConfig, system: str, prompt: str, client: httpx.Client | None = None) -> str:
    """Returns the model's text answer (expected to be JSON). Raises on any failure."""
    c = client or httpx.Client(timeout=25)
    if cfg.provider == "gemini":
        base = cfg.base_url or "https://generativelanguage.googleapis.com/v1beta"
        r = c.post(f"{base}/models/{cfg.model}:generateContent", headers={"x-goog-api-key": cfg.api_key}, json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"}})
        if r.status_code >= 400:
            raise RuntimeError(f"Gemini HTTP {r.status_code}")
        parts = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts")) or []
        text = "".join(p.get("text", "") for p in parts)
        if not text:
            raise RuntimeError("Gemini returned no text")
        return text
    if cfg.provider == "openai":   # any OpenAI-compatible API (OpenAI, Groq, OpenRouter...) via AI_BASE_URL
        base = cfg.base_url or "https://api.openai.com/v1"
        r = c.post(f"{base}/chat/completions", headers={"Authorization": f"Bearer {cfg.api_key}"}, json={
            "model": cfg.model, "temperature": 0.2, "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]})
        if r.status_code >= 400:
            raise RuntimeError(f"AI provider HTTP {r.status_code}")
        text = ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content")
        if not text:
            raise RuntimeError("AI provider returned no text")
        return text
    raise RuntimeError(f'Unknown AI_PROVIDER "{cfg.provider}" (use gemini, openai or none)')
