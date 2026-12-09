"""Unit tests for the web image ranking (no network calls)."""
from core import image_search


def hit(url: str, title: str, domain: str) -> dict:
    return {
        "imageUrl": url,
        "thumbnailUrl": url,
        "title": title,
        "sourceUrl": None,
        "domain": domain,
    }


def test_rank_prefers_retail_pack_shot():
    hits = [
        hit("https://example.com/nutella-logo.png", "nutella logo", "example.com"),
        hit("https://www.carrefouruae.com/nutella-750g.jpg", "Nutella Hazelnut Spread 750g", "carrefouruae.com"),
    ]
    ranked = image_search.rank_candidates(hits, "Nutella Hazelnut Spread 750g", "Nutella", 5)
    assert ranked[0]["domain"] == "carrefouruae.com"
    assert ranked[0]["confidence"] > ranked[1]["confidence"]
    assert "Retail product source" in ranked[0]["reasons"]


def test_rank_drops_logos_and_duplicates():
    hits = [
        hit("https://shop.example.com/logo.png", "logo icon", "shop.example.com"),
        hit("https://shop.example.com/water-1l.jpg", "Al Ain Water 1L", "shop.example.com"),
        hit("https://shop.example.com/water-1l.jpg", "Al Ain Water 1L", "shop.example.com"),
    ]
    ranked = image_search.rank_candidates(hits, "Al Ain Water 1L", "", 5)
    assert len(ranked) == 2
    assert ranked[0]["imageUrl"].endswith("water-1l.jpg")
    assert ranked[0]["confidence"] > ranked[1]["confidence"]


def test_build_query_puts_brand_first():
    assert image_search.build_query("Laban 1L", "Almarai") == "Almarai Laban 1L"
    assert image_search.build_query("Almarai Laban 1L", "Almarai") == "Almarai Laban 1L"


def test_short_description_is_rejected():
    result = image_search.search_images("", "", "a")
    assert result["candidates"] == []
    assert "two characters" in result["notes"]
