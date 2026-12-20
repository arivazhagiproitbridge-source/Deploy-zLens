"""Tiny fixed-window rate limiter kept in memory (no Redis). Limit applies per server process - see README limitations."""
import threading
import time


class RateLimiter:
    def __init__(self, max_hits: int, window_seconds: float = 60.0):
        self.max_hits = max_hits
        self.window = window_seconds
        self._hits: dict[str, tuple[int, float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str, now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        with self._lock:
            if len(self._hits) > 5000:
                self._hits = {k: v for k, v in self._hits.items() if v[1] > now}
            n, reset = self._hits.get(key, (0, 0.0))
            if reset <= now:
                self._hits[key] = (1, now + self.window)
                return True
            self._hits[key] = (n + 1, reset)
            return n + 1 <= self.max_hits
