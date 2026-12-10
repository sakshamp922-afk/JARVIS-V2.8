"""
SafeFetcher — backend web page fetching for the research engine.

Redirects are followed manually (each hop re-validated), responses are size- and
time-limited, robots.txt is honoured, and nothing that needs a login, CAPTCHA or
payment is bypassed — those come back as clear, reportable failures.
"""
from __future__ import annotations

import threading
import time
import urllib.robotparser
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlsplit

import requests

from .netguard import BlockedURL, guarded, resolve_public, validate_url

USER_AGENT  = "Mozilla/5.0 (compatible; JARVIS-Research/1.0; personal research assistant)"
ROBOTS_UA   = "JARVIS-Research"
TEXT_TYPES  = ("text/html", "application/xhtml+xml", "text/plain", "application/xml", "text/xml", "application/json")


@dataclass
class FetchResult:
    url: str
    final_url: str = ""
    ok: bool = False
    status: int = 0
    content_type: str = ""
    text: str = ""
    error: str = ""           # human-readable reason when ok is False
    kind: str = ""            # html | text | pdf
    redirects: list = field(default_factory=list)
    elapsed: float = 0.0


class Cancelled(Exception):
    pass


class SafeFetcher:
    def __init__(self, timeout: float = 12.0, max_bytes: int = 3_000_000, max_redirects: int = 5,
                 respect_robots: bool = True, resolver=resolve_public, validator=validate_url,
                 cancel: threading.Event | None = None):
        self.timeout = timeout
        self.deadline: float | None = None      # time.monotonic() value; the research job's overall budget
        self.max_bytes = max_bytes
        self.max_redirects = max_redirects
        self.respect_robots = respect_robots
        self.resolver = resolver
        self.validator = validator
        self.cancel = cancel or threading.Event()
        self.session = requests.Session()
        self.session.trust_env = False                 # no proxy env / netrc surprises
        self.session.headers.update({"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
                                     "Accept-Language": "en;q=0.9,*;q=0.5"})
        self._robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self._lock = threading.Lock()

    # ── public ───────────────────────────────────────────────────────────────
    def get(self, url: str) -> FetchResult:
        t0 = time.monotonic()
        res = FetchResult(url=url)
        try:
            self._get(url, res, t0)
        except Cancelled:
            res.ok, res.error = False, "cancelled"
        except BlockedURL as e:
            res.ok, res.error = False, f"blocked for safety: {e}"
        except requests.exceptions.Timeout:
            res.ok, res.error = False, f"timed out after {self.timeout:.0f}s"
        except requests.exceptions.SSLError:
            res.ok, res.error = False, "TLS/SSL certificate error"
        except requests.exceptions.ConnectionError as e:
            res.ok, res.error = False, f"could not connect ({_short(e)})"
        except Exception as e:                              # never let one page crash the job
            res.ok, res.error = False, f"{type(e).__name__}: {_short(e)}"
        res.elapsed = time.monotonic() - t0
        return res

    # ── internals ────────────────────────────────────────────────────────────
    def _remaining(self, t0: float, floor: float = 1.0) -> float:
        left = self.timeout - (time.monotonic() - t0)
        if self.deadline is not None:
            left = min(left, self.deadline - time.monotonic())
        if floor and left < floor:
            if left <= 0:
                raise requests.exceptions.Timeout()
            return floor
        return left

    def _check_cancel(self):
        if self.cancel.is_set():
            raise Cancelled()

    def _get(self, url: str, res: FetchResult, t0: float):
        current = url
        for hop in range(self.max_redirects + 1):
            self._check_cancel()
            _, host, port = self.validator(current)
            self.resolver(host, port)                       # pre-check (and again at connect time)
            if self.respect_robots and not self._robots_allowed(current):
                raise BlockedURL("the site's robots.txt does not allow automated access to this page")
            remaining = self._remaining(t0)
            with guarded(self.resolver):
                r = self.session.get(current, allow_redirects=False, stream=True,
                                     timeout=(min(6.0, remaining), remaining))
            if r.is_redirect or r.status_code in (301, 302, 303, 307, 308):
                loc = r.headers.get("Location")
                r.close()
                if not loc:
                    res.status, res.error = r.status_code, "redirect without a Location header"
                    return
                current = urljoin(current, loc)
                res.redirects.append(current)
                continue
            try:
                self._read(r, res, current, t0)
            finally:
                r.close()
            return
        res.error = f"too many redirects (> {self.max_redirects})"

    def _read(self, r: requests.Response, res: FetchResult, final_url: str, t0: float):
        res.status, res.final_url = r.status_code, final_url
        ctype = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        res.content_type = ctype
        if r.status_code in (401, 407):
            res.error = "the page requires a login — not bypassed"
            return
        if r.status_code == 402:
            res.error = "the page is behind a paywall — not bypassed"
            return
        if r.status_code == 403:
            res.error = "access denied by the site (403) — it may block automated readers"
            return
        if r.status_code == 404:
            res.error = "page not found (404)"
            return
        if r.status_code == 429:
            res.error = "the site is rate-limiting requests (429)"
            return
        if r.status_code >= 400:
            res.error = f"the site returned HTTP {r.status_code}"
            return
        is_pdf = ctype == "application/pdf" or final_url.lower().split("?")[0].endswith(".pdf")
        if not is_pdf and ctype and not ctype.startswith(TEXT_TYPES):
            res.error = f"unsupported content type ({ctype})"
            return
        clen = r.headers.get("Content-Length")
        if clen and clen.isdigit() and int(clen) > self.max_bytes:
            res.error = f"page too large ({int(clen) // 1024} KB)"
            return
        chunks, total = [], 0
        for chunk in r.iter_content(chunk_size=16384):
            self._check_cancel()
            if self._remaining(t0, floor=0) <= 0:
                raise requests.exceptions.Timeout()
            chunks.append(chunk)
            total += len(chunk)
            if total > self.max_bytes:
                break                                     # keep what we have; extractor truncates anyway
        raw = b"".join(chunks)
        if is_pdf:
            text = _pdf_text(raw)
            if text is None:
                res.error = "PDF reading needs the 'pypdf' package (pip install pypdf)"
                return
            res.kind, res.text, res.ok = "pdf", text, True
            return
        enc = r.encoding or "utf-8"
        if enc.lower() in ("iso-8859-1", "latin-1") and b"charset" not in raw[:2048].lower():
            enc = r.apparent_encoding or "utf-8"
        res.text = raw.decode(enc, errors="replace")
        res.kind = "text" if ctype == "text/plain" else "html"
        res.ok = True

    def _robots_allowed(self, url: str) -> bool:
        p = urlsplit(url)
        origin = f"{p.scheme}://{p.netloc}"
        with self._lock:
            if origin not in self._robots:
                self._robots[origin] = self._load_robots(origin)
            rp = self._robots[origin]
        return True if rp is None else rp.can_fetch(ROBOTS_UA, url)

    def _load_robots(self, origin: str):
        """RFC 9309: 4xx → no rules; 5xx/unreachable → assume complete disallow; network errors → no rules."""
        try:
            _, host, port = self.validator(origin + "/robots.txt")
            self.resolver(host, port)
            with guarded(self.resolver):
                r = self.session.get(origin + "/robots.txt", allow_redirects=True, timeout=(4, 6))
            if 400 <= r.status_code < 500:
                return None
            rp = urllib.robotparser.RobotFileParser()
            if r.status_code >= 500:
                rp.parse(["User-agent: *", "Disallow: /"])
                return rp
            rp.parse(r.text.splitlines()[:2000])
            return rp
        except Exception:
            return None


def _pdf_text(raw: bytes):
    try:
        import io
        from pypdf import PdfReader
    except Exception:
        return None
    try:
        reader = PdfReader(io.BytesIO(raw))
        return "\n".join((page.extract_text() or "") for page in reader.pages[:30])
    except Exception:
        return ""


def _short(e) -> str:
    s = str(e)
    return s if len(s) < 140 else s[:137] + "…"
