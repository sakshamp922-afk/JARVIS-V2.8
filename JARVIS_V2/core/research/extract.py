"""
Readable-content extraction from HTML (BeautifulSoup, stdlib parser).
Strips scripts/styles/navigation/boilerplate and returns title, metadata, headings and
clean text. Also flags pages that are really CAPTCHA / bot walls / login or paywalls so
the engine never treats them as real content.
"""
from __future__ import annotations

import json
import re
from urllib.parse import urlsplit, urljoin

from bs4 import BeautifulSoup, Comment

DROP_TAGS = ["script", "style", "noscript", "template", "svg", "canvas", "iframe", "object", "embed",
             "form", "button", "input", "select", "textarea", "nav", "footer", "aside", "header", "dialog"]
DROP_HINTS = re.compile(r"(cookie|consent|banner|newsletter|subscribe|share|social|related|sidebar|"
                        r"advert|promo|breadcrumb|menu|navbar|footer|comment|popup|modal)", re.I)
WALL_HINTS = re.compile(r"(verify (that )?you are (a )?human|are you a robot|captcha|cf-chl|checking your browser|"
                        r"enable javascript and cookies|access denied|subscribe to (continue|read)|"
                        r"sign in to (continue|read)|log in to continue|this content is for subscribers)", re.I)


def _meta(soup, *names):
    for n in names:
        tag = soup.find("meta", attrs={"property": n}) or soup.find("meta", attrs={"name": n}) \
              or soup.find("meta", attrs={"itemprop": n})
        if tag and tag.get("content"):
            return tag["content"].strip()
    return ""


def _jsonld_date(soup):
    for s in soup.find_all("script", type="application/ld+json")[:5]:
        try:
            data = json.loads(s.string or "{}")
        except Exception:
            continue
        for item in (data if isinstance(data, list) else [data]):
            if isinstance(item, dict):
                for k in ("datePublished", "dateCreated", "dateModified"):
                    if item.get(k):
                        return str(item[k])
    return ""


def _clean(t: str) -> str:
    t = re.sub(r"[ \t ]+", " ", t)
    t = re.sub(r"\n\s*\n\s*\n+", "\n\n", t)
    return t.strip()


def extract(html: str, url: str, max_chars: int = 8000) -> dict:
    out = {"title": "", "site": "", "description": "", "published": "", "headings": [], "links": [], "text": "",
           "words": 0, "quality": "ok", "note": ""}
    try:
        soup = BeautifulSoup(html, "html.parser")
    except Exception as e:
        out.update(quality="error", note=f"could not parse HTML ({e})")
        return out

    out["title"] = (_meta(soup, "og:title", "twitter:title") or (soup.title.string if soup.title and soup.title.string else "")).strip()[:300]
    out["site"] = _meta(soup, "og:site_name", "application-name") or urlsplit(url).hostname or ""
    out["description"] = _meta(soup, "og:description", "description", "twitter:description")[:500]
    out["published"] = (_meta(soup, "article:published_time", "datePublished", "pubdate", "date", "dc.date", "article:modified_time")
                        or _jsonld_date(soup))
    if not out["published"]:
        t = soup.find("time", attrs={"datetime": True})
        if t:
            out["published"] = t["datetime"]

    for c in soup.find_all(string=lambda s: isinstance(s, Comment)):
        c.extract()
    for tag in soup.find_all(DROP_TAGS):
        tag.decompose()
    for tag in soup.find_all(True):
        if tag.attrs is None:
            continue
        ident = " ".join([tag.get("id") or ""] + (tag.get("class") or [])) if hasattr(tag, "get") else ""
        role = tag.get("role", "") if hasattr(tag, "get") else ""
        if (ident and DROP_HINTS.search(ident) and tag.name not in ("article", "main", "body")) or role in ("navigation", "banner", "contentinfo"):
            tag.decompose()

    root = soup.find("article") or soup.find("main") or soup.find(attrs={"role": "main"}) or soup.body or soup
    out["headings"] = [h.get_text(" ", strip=True)[:160] for h in root.find_all(["h1", "h2", "h3"])][:25]
    # links in the main content (absolute http/https only; shown to the user, never followed automatically)
    seen_links = set()
    for a in root.find_all("a", href=True):
        href = urljoin(url, a["href"].strip())
        label = a.get_text(" ", strip=True)[:120]
        if href.lower().startswith(("http://", "https://")) and label and href not in seen_links:
            seen_links.add(href)
            out["links"].append({"text": label, "url": href[:500]})
            if len(out["links"]) >= 40:
                break
    parts = []
    for el in root.find_all(["h1", "h2", "h3", "h4", "p", "li", "td", "th", "pre", "blockquote", "dt", "dd"]):
        txt = el.get_text(" ", strip=True)
        if not txt:
            continue
        if el.name in ("li", "td", "th", "dd") and len(txt) < 3:
            continue
        if el.name.startswith("h"):
            parts.append("\n## " + txt)
        elif el.name == "li":
            parts.append("• " + txt)
        else:
            parts.append(txt)
    text = _clean("\n".join(parts))
    if len(text) < 200:                                       # odd markup: fall back to all visible text
        text = _clean(root.get_text("\n", strip=True))
    # de-duplicate repeated lines (menus that survived, repeated captions…)
    seen, lines = set(), []
    for line in text.split("\n"):
        k = line.strip().lower()
        if k and k in seen and len(k) < 120:
            continue
        seen.add(k); lines.append(line)
    text = "\n".join(lines)
    out["words"] = len(text.split())
    if WALL_HINTS.search(text[:3000]) and out["words"] < 400:
        out["quality"] = "blocked"
        out["note"] = "the page shows a CAPTCHA, login or subscription wall instead of content — not bypassed"
    elif out["words"] < 60:
        out["quality"] = "thin"
        out["note"] = "very little readable text on the page (it may need JavaScript)"
    if len(text) > max_chars:
        cut = text.rfind(". ", 0, max_chars)
        text = text[: cut + 1 if cut > max_chars * 0.6 else max_chars] + "\n[…truncated]"
    out["text"] = text
    return out


def extract_plain(text: str, url: str, max_chars: int = 8000) -> dict:
    t = _clean(text)
    return {"title": urlsplit(url).path.rsplit("/", 1)[-1] or urlsplit(url).hostname or url, "site": urlsplit(url).hostname or "",
            "description": "", "published": "", "headings": [], "text": t[:max_chars], "words": len(t.split()),
            "quality": "ok" if len(t.split()) >= 60 else "thin", "note": ""}
