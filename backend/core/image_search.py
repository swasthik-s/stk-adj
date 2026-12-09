"""Web image search for catalogue items, ported from the stox image search.

Google Programmable Search answers when credentials exist; otherwise the same
query runs against the keyless public image index. Every hit is scored against
the item description before it is shown, so the nearest pack shot ranks first.
"""
from __future__ import annotations

import html as html_module
import json
import os
import re
import urllib.parse
import urllib.request

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)

STOPWORDS = {"the", "and", "with", "for", "from", "of", "in", "a", "an", "pack", "pcs", "pc", "ct", "x"}

RETAIL_DOMAINS = (
    "amazon.", "noon.", "carrefour", "lulu", "spinneys", "unioncoop", "talabat", "instashop",
    "waitrose", "pandamart", "tesco", "sainsbury", "ocado", "walmart", "target.", "ebay.",
    "aliexpress", "alibaba", "jiomart", "bigbasket", "blinkit", "zepto", "dmart", "reload",
    "grocery", "supermarket", "hypermarket", "market", "mart.", "shop", "store", "product",
)

LOGO_PATTERN = re.compile(r"(logo|icon|clipart|silhouette|sprite|placeholder|no[-_]?image)", re.I)
LOGO_PENALTY = 22
RETAIL_BONUS = 9


def google_credentials() -> tuple[str, str] | None:
    key = (os.getenv("GOOGLE_CSE_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    cx = (os.getenv("GOOGLE_CSE_ID") or os.getenv("GOOGLE_CSE_CX") or "").strip()
    return (key, cx) if key and cx else None


def tokenize(value: str) -> set[str]:
    cleaned = re.sub(r"[^a-z0-9.]+", " ", (value or "").lower())
    return {word.strip(".") for word in cleaned.split(" ") if len(word.strip(".")) > 1 and word.strip(".") not in STOPWORDS}


def overlap_score(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    shared = len(a & b)
    recall = shared / min(len(a), len(b))
    precision = shared / max(len(a), len(b))
    return 0.75 * recall + 0.25 * precision


def domain_of(url: str) -> str:
    try:
        return urllib.parse.urlparse(url).hostname.removeprefix("www.") if urllib.parse.urlparse(url).hostname else ""
    except ValueError:
        return ""


def file_name_tokens(url: str) -> str:
    try:
        name = urllib.parse.urlparse(url).path.rsplit("/", 1)[-1]
        return urllib.parse.unquote(re.sub(r"\.[a-z0-9]{2,5}$", "", name, flags=re.I))
    except ValueError:
        return ""


def usable_image_url(value: str) -> bool:
    return bool(re.match(r"^https?://", value or "", re.I)) and not re.search(r"\.svg(\?|$)", value, re.I)


def build_query(name: str, brand: str = "", pack_size: int | None = None) -> str:
    name = re.sub(r"\s+", " ", name or "").strip()
    brand = re.sub(r"\s+", " ", brand or "").strip()
    parts = []
    if brand and brand.lower() not in name.lower():
        parts.append(brand)
    parts.append(name)
    if name and not re.search(r"\d", name) and pack_size and pack_size > 1:
        parts.append(f"{pack_size} pack")
    return re.sub(r"\s+", " ", " ".join(parts)).strip()[:120]


def _get(url: str, timeout: int = 9) -> bytes:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept-Language": "en-US,en;q=0.9",
            "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def search_google(query: str, count: int) -> list[dict]:
    credentials = google_credentials()
    if not credentials:
        return []
    key, cx = credentials
    params = urllib.parse.urlencode({
        "key": key, "cx": cx, "q": query, "searchType": "image",
        "num": str(min(10, max(1, count))), "safe": "off", "imgSize": "medium",
    })
    body = json.loads(_get(f"https://www.googleapis.com/customsearch/v1?{params}").decode("utf-8", "replace"))
    hits = []
    for item in body.get("items", []):
        image_url = (item.get("link") or "").strip()
        if not usable_image_url(image_url):
            continue
        hits.append({
            "imageUrl": image_url,
            "thumbnailUrl": ((item.get("image") or {}).get("thumbnailLink") or image_url).strip(),
            "title": (item.get("title") or "").strip(),
            "sourceUrl": ((item.get("image") or {}).get("contextLink") or "").strip() or None,
            "domain": (item.get("displayLink") or domain_of(image_url)).removeprefix("www."),
        })
    return hits


def search_index(query: str, count: int) -> list[dict]:
    params = urllib.parse.urlencode({
        "q": query, "first": "1", "count": str(min(35, max(10, count * 2))), "mkt": "en-US", "adlt": "off",
    })
    page = _get(f"https://www.bing.com/images/async?{params}").decode("utf-8", "replace")
    hits: list[dict] = []
    for match in re.finditer(r'm="(\{&quot;[\s\S]*?&quot;\})"', page):
        try:
            payload = json.loads(html_module.unescape(match.group(1)))
        except (ValueError, TypeError):
            continue
        image_url = (payload.get("murl") or "").strip()
        if not usable_image_url(image_url):
            continue
        source_url = (payload.get("purl") or "").strip() or None
        hits.append({
            "imageUrl": image_url,
            "thumbnailUrl": (payload.get("turl") or "").strip() or image_url,
            "title": (payload.get("t") or "").strip() or domain_of(image_url),
            "sourceUrl": source_url,
            "domain": domain_of(source_url or image_url),
        })
    return hits


def rank_candidates(hits: list[dict], name: str, brand: str, limit: int) -> list[dict]:
    name_tokens = tokenize(name)
    brand_tokens = tokenize(brand)
    pack_tokens = {
        token.replace(" ", "")
        for token in re.findall(r"\d+(?:\.\d+)?\s?(?:g|kg|ml|l|cl|oz|lb|pcs|pack|x)\b", (name or "").lower())
    }
    seen: set[str] = set()
    ranked: list[dict] = []

    for hit in hits:
        key = f"{hit['domain']}{file_name_tokens(hit['imageUrl'])}".lower()
        if key in seen:
            continue
        seen.add(key)

        combined = tokenize(f"{hit['title']} {file_name_tokens(hit['imageUrl'])} {hit['domain']}")
        title_score = overlap_score(name_tokens, combined)
        brand_score = title_score if not brand_tokens else overlap_score(brand_tokens, combined)
        pack_score = (
            None if not pack_tokens else len([token for token in pack_tokens if token in combined]) / len(pack_tokens)
        )
        parts = [(title_score, 0.7), (brand_score, 0.0 if not brand_tokens else 0.2),
                 (pack_score or 0.0, 0.0 if pack_score is None else 0.1)]
        weight = sum(part[1] for part in parts)
        base = 0.0 if weight == 0 else sum(score * part_weight for score, part_weight in parts) / weight

        retail = any(token in hit["domain"].lower() for token in RETAIL_DOMAINS)
        logo = bool(LOGO_PATTERN.search(f"{hit['title']} {hit['imageUrl']}"))
        confidence = max(3, min(99, round(base * 100) + (RETAIL_BONUS if retail else 0) - (LOGO_PENALTY if logo else 0)))

        reasons: list[str] = []
        matched = sorted(name_tokens & combined)
        if name_tokens:
            reasons.append(f"Matches {', '.join(matched[:4])}" if matched else "No words from the item name in this result")
        if brand_tokens and brand_tokens & combined:
            reasons.append("Brand present")
        if pack_score is not None and pack_score > 0:
            reasons.append("Pack size present")
        if retail:
            reasons.append("Retail product source")
        if logo:
            reasons.append("Looks like a logo or artwork")

        ranked.append({
            "id": re.sub(r"\s+", "", f"{hit['domain']}-{file_name_tokens(hit['imageUrl']) or hit['imageUrl'][-24:]}"),
            "imageUrl": hit["imageUrl"],
            "thumbnailUrl": hit["thumbnailUrl"],
            "title": hit["title"],
            "sourceUrl": hit["sourceUrl"],
            "domain": hit["domain"],
            "confidence": confidence,
            "reasons": reasons,
        })

    ranked.sort(key=lambda entry: entry["confidence"], reverse=True)
    return ranked[:limit]


def search_images(name: str, brand: str = "", query: str = "", limit: int = 12) -> dict:
    """Returns ranked web-image candidates for one item description."""
    text = (query or "").strip() or build_query(name, brand)
    if len(text) < 2:
        return {"provider": "none", "query": text, "candidates": [], "notes": "Type at least two characters to search.",
                "setup": ""}

    problems: list[str] = []
    provider = "google" if google_credentials() else "index"
    hits: list[dict] = []

    if google_credentials():
        try:
            hits = search_google(text, limit)
            if not hits:
                problems.append("Google returned no images for this query.")
        except Exception as exc:  # noqa: BLE001 - any network failure falls back
            problems.append(f"Google image search failed: {type(exc).__name__}.")

    if not hits:
        try:
            hits = search_index(text, limit)
            if not hits:
                problems.append("The image index returned no matches for this description.")
        except Exception as exc:  # noqa: BLE001
            problems.append(f"The image index could not be reached: {type(exc).__name__}.")
            provider = "none"

    candidates = rank_candidates(hits, name or text, brand, limit)
    notes = " ".join(problems) if problems else (
        "Results from Google image search." if provider == "google" else "Results from a public image index."
    )
    setup = "" if google_credentials() else (
        "For better pack shots set GOOGLE_CSE_API_KEY and GOOGLE_CSE_ID on the API service."
    )
    return {"provider": provider, "query": text, "candidates": candidates, "notes": notes, "setup": setup}
