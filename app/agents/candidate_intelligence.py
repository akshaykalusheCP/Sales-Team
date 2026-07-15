import os
import re
import urllib.error
import urllib.parse
import urllib.request
from html import unescape
from html.parser import HTMLParser
from typing import Any

from app.llm import LLMError, complete_json
from app.agents.posts_analyzer import analyze_candidate_posts


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self._skip = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style", "noscript"}:
            self._skip = True

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style", "noscript"}:
            self._skip = False

    def handle_data(self, data: str) -> None:
        if not self._skip:
            text = " ".join(data.split())
            if text:
                self.parts.append(text)


def enrich_candidate_and_score(
    jd_text: str,
    resume_text: str | None = None,
    visible_text: str | None = None,
    candidate_urls: list[str] | None = None,
    known_candidate: dict[str, Any] | None = None,
    candidate_name: str | None = None,
) -> dict:
    urls = [url for url in (candidate_urls or []) if url and str(url).strip()]
    collected_sources = []

    if visible_text:
        collected_sources.append(
            {
                "url": None,
                "source_type": "visible_page",
                "title": "Visible page text",
                "excerpt": _shorten(visible_text, 280),
                "text": visible_text,
                "fetched": True,
            }
        )

    for raw_url in urls:
        url = _normalize_url(raw_url)
        if not url:
            continue
        signal = _fetch_public_signal(url)
        collected_sources.append(signal)

    if resume_text:
        collected_sources.append(
            {
                "url": None,
                "source_type": "resume",
                "title": "Resume text",
                "excerpt": _shorten(resume_text, 280),
                "text": resume_text,
                "fetched": True,
            }
        )

    combined_text = _combine_signals(collected_sources)
    fallback = _build_fallback_result(jd_text, combined_text, known_candidate, candidate_name)

    try:
        llm_result = complete_json(
            _build_system_prompt(),
            _build_user_prompt(jd_text, resume_text, visible_text, collected_sources),
            max_tokens=1400,
        )
    except LLMError:
        llm_result = {}

    if isinstance(llm_result, dict) and not llm_result.get("error"):
        merged = fallback.copy()
        merged.update(
            {
                "match_score": int(llm_result.get("match_score", fallback["match_score"])),
                "confidence": llm_result.get("confidence", fallback["confidence"]),
                "summary": llm_result.get("summary", fallback["summary"]),
                "strengths": llm_result.get("strengths", fallback["strengths"]),
                "gaps": llm_result.get("gaps", fallback["gaps"]),
                "evidence": llm_result.get("evidence", fallback["evidence"]),
                "recommended_next_steps": llm_result.get(
                    "recommended_next_steps",
                    fallback["recommended_next_steps"],
                ),
            }
        )
        merged["sources"] = collected_sources
        
        # Extract and analyze posts if visible_text contains LinkedIn content
        posts_text = _extract_recent_posts(visible_text)
        if posts_text:
            posts_analysis = analyze_candidate_posts(posts_text, candidate_name)
            merged["posts_analysis"] = posts_analysis
            # Boost confidence based on post engagement
            if posts_analysis.get("engagement_level") == "high":
                merged["confidence"] = "high"
        
        return merged

    fallback["sources"] = collected_sources
    
    # Extract and analyze posts even in fallback
    posts_text = _extract_recent_posts(visible_text)
    if posts_text:
        posts_analysis = analyze_candidate_posts(posts_text, candidate_name)
        fallback["posts_analysis"] = posts_analysis
    
    return fallback


def _build_system_prompt() -> str:
    return """You are a recruiting intelligence agent for staffing teams. Review a job description plus candidate evidence from public sources and produce a practical recruiter-facing assessment.
Use only the provided information. Be concrete, analytical, and honest. Always respond with ONLY valid JSON matching this schema:
{
  "match_score": <integer 0-100>,
  "confidence": "low|medium|high",
  "summary": "<2-3 sentence assessment>",
  "strengths": ["<string>", ...],
  "gaps": ["<string>", ...],
  "evidence": ["<string>", ...],
  "recommended_next_steps": ["<string>", ...]
}"""


def _build_user_prompt(jd_text: str, resume_text: str | None, visible_text: str | None, sources: list[dict[str, Any]]) -> str:
    source_details = []
    for source in sources:
        source_details.append(
            f"- {source.get('source_type')} :: {source.get('title')} :: {source.get('excerpt', '')}"
        )

    return f"JOB DESCRIPTION:\n{jd_text}\n\nRESUME_TEXT:\n{resume_text or 'N/A'}\n\nVISIBLE_PAGE_TEXT:\n{visible_text or 'N/A'}\n\nPUBLIC_SOURCES:\n{chr(10).join(source_details) if source_details else 'No public sources were provided.'}"


def _fetch_public_signal(url: str) -> dict[str, Any]:
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (compatible; staffing-agent/1.0)",
                "Accept": "text/html,application/xhtml+xml",
            },
        )
        with urllib.request.urlopen(req, timeout=15) as response:
            body = response.read().decode("utf-8", errors="ignore")
    except (urllib.error.URLError, urllib.error.HTTPError, UnicodeDecodeError, ValueError):
        return {
            "url": url,
            "source_type": _classify_source(url),
            "title": "Unavailable",
            "excerpt": "The page could not be fetched automatically.",
            "text": "",
            "fetched": False,
        }

    title = _extract_title(body)
    text = _extract_text(body)
    excerpt = _shorten(text, 260)
    return {
        "url": url,
        "source_type": _classify_source(url),
        "title": title or _classify_source(url).replace("_", " ").title(),
        "excerpt": excerpt,
        "text": text,
        "fetched": True,
    }


def _extract_title(html_text: str) -> str:
    match = re.search(r"<title[^>]*>(.*?)</title>", html_text, re.IGNORECASE | re.DOTALL)
    if match:
        return unescape(re.sub(r"\s+", " ", match.group(1)).strip())
    return ""


def _extract_text(html_text: str) -> str:
    parser = _TextExtractor()
    parser.feed(html_text)
    parser.close()
    return "\n".join(parser.parts)


def _build_fallback_result(jd_text: str, combined_text: str, known_candidate: dict[str, Any] | None, candidate_name: str | None) -> dict:
    terms = _tokenize(jd_text)
    evidence_terms = _tokenize(combined_text)
    overlap = sorted(set(terms) & set(evidence_terms))
    score = min(100, max(20, round((len(overlap) / max(1, len(terms))) * 100)))

    if known_candidate:
        known_keys = [k for k in ["title", "company", "location", "education"] if known_candidate.get(k)]
        if known_keys:
            score = min(100, score + 8)

    strengths = []
    gaps = []
    if overlap:
        strengths.append(f"Matched technical or role-relevant terms such as: {', '.join(overlap[:6])}")
    if not overlap:
        gaps.append("No clear keyword overlap was found between the JD and the available candidate evidence.")
    else:
        gaps.append("The review should be validated against the candidate's full profile and project history.")

    if not combined_text.strip():
        gaps.append("No public candidate evidence was collected. Add profile URLs or visible page text.")

    return {
        "candidate_name": candidate_name or "Candidate",
        "match_score": score,
        "confidence": "medium" if combined_text.strip() else "low",
        "summary": "The candidate shows a moderate level of relevance based on available public evidence and the job description.",
        "strengths": strengths or ["Candidate evidence was collected and reviewed for role alignment."],
        "gaps": gaps,
        "evidence": [
            "Used the job description and candidate evidence to estimate relevance.",
            "Public-source enrichment and visible-page context were included when available.",
        ],
        "recommended_next_steps": [
            "Review the candidate's portfolio, GitHub, or other public profiles in more detail.",
            "Ask a screening question around the strongest matching skills.",
            "Compare this candidate with others for the same requirement.",
        ],
    }


def _combine_signals(sources: list[dict[str, Any]]) -> str:
    parts = []
    for source in sources:
        if source.get("text"):
            parts.append(source.get("text", ""))
    return "\n".join(parts)


def _tokenize(text: str) -> set[str]:
    return {token for token in re.findall(r"[a-zA-Z0-9+#.:-]{2,}", text.lower()) if token not in {"the", "and", "for", "with", "from", "that", "this", "into", "have"}}


def _classify_source(url: str) -> str:
    lower = url.lower()
    if "linkedin.com" in lower:
        return "linkedin"
    if "github.com" in lower:
        return "github"
    if "stackoverflow.com" in lower:
        return "stackoverflow"
    if "medium.com" in lower:
        return "medium"
    return "web"


def _normalize_url(raw_url: str) -> str:
    value = raw_url.strip()
    if not value:
        return ""
    if value.startswith("www."):
        value = f"https://{value}"
    if not value.startswith(("http://", "https://")):
        value = f"https://{value}"
    parsed = urllib.parse.urlparse(value)
    if not parsed.scheme or not parsed.netloc:
        return ""
    return parsed.geturl()


def _shorten(text: str, length: int) -> str:
    cleaned = " ".join(text.split())
    if len(cleaned) <= length:
        return cleaned
    return cleaned[: length - 1].rstrip() + "…"


def _extract_recent_posts(visible_text: str | None) -> str:
    """Extract recent posts from visible page text (e.g., LinkedIn feed)."""
    if not visible_text:
        return ""
    
    lines = visible_text.split("\n")
    posts = []
    current_post = []
    
    for line in lines:
        stripped = line.strip()
        
        # Recognize potential post separators or engagement indicators
        if any(keyword in stripped.lower() for keyword in ["like", "comment", "share", "repost", "react"]):
            if current_post:
                posts.append("\n".join(current_post))
                current_post = []
        elif stripped and len(stripped) > 10:
            current_post.append(stripped)
    
    if current_post:
        posts.append("\n".join(current_post))
    
    # Return the latest 5-10 posts
    recent_posts = posts[-10:] if posts else []
    return "\n\n---\n\n".join(recent_posts)

