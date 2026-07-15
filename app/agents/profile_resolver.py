import ipaddress
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from difflib import SequenceMatcher
from html.parser import HTMLParser

from app.llm import LLMError, complete_json


LOW_CONFIDENCE_THRESHOLD = 60
MAX_WEBSITES_TO_FETCH = 2
MAX_WEBSITE_BYTES = 500_000

EMAIL_PATTERN = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE)
PHONE_PATTERN = re.compile(r"(?<!\w)(?:\+?\d[\d\s().-]{5,}\d)(?!\w)")
URL_PATTERN = re.compile(
    r"\b(?:https?://|www\.)[^\s<>)]+|(?<![@\w])(?:[a-z0-9-]+\.)+[a-z]{2,}(?:/[^\s<>)]+)?",
    re.IGNORECASE,
)
PHONE_LABEL_PATTERN = re.compile(r"\b(phone|mobile|cell|telephone|tel|whatsapp|contact)\b", re.IGNORECASE)
BLOCKED_WEBSITE_HOSTS = {
    "linkedin.com",
    "lnkd.in",
    "licdn.com",
}
BLOCKED_WEBSITE_SUFFIXES = (
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".ico", ".pdf",
)

EXTRACTION_PROMPT = """You extract visible LinkedIn profile fields for a recruiter assistive tool.
Use only the visible page text provided by the user. Do not infer hidden contact data.
Always respond with ONLY valid JSON matching this schema:

{
  "name": "<string or null>",
  "title": "<string or null>",
  "company": "<string or null>",
  "location": "<string or null>",
  "education": "<string or null>",
  "skills": [<string>, ...],
  "visible_emails": [<string>, ...],
  "visible_phones": [<string>, ...],
  "visible_websites": [<string>, ...]
}
"""


def extract_profile_fields(visible_text: str) -> dict:
    contacts = extract_visible_contact_details(visible_text)

    try:
        extracted = complete_json(EXTRACTION_PROMPT, f"VISIBLE PROFILE TEXT:\n{visible_text}", max_tokens=800)
    except LLMError as exc:
        return {
            "name": None,
            "title": None,
            "company": None,
            "location": None,
            "education": None,
            "skills": [],
            **contacts,
            "model_warning": str(exc),
        }

    if "error" in extracted:
        return {
            "name": None,
            "title": None,
            "company": None,
            "location": None,
            "education": None,
            "skills": [],
            **contacts,
            "model_warning": extracted,
        }

    # Contact fields are deterministic and context-validated. Do not merge the
    # model's guesses back in, because page counters often resemble phone numbers
    # and LinkedIn asset URLs often resemble personal websites.
    extracted.update(contacts)
    return extracted


def extract_visible_contact_details(text: str) -> dict:
    contact_text, confirmed_contact_section = _contact_scope(text)

    return {
        "visible_emails": sorted(set(EMAIL_PATTERN.findall(contact_text))),
        "visible_phones": _extract_valid_phones(contact_text, confirmed_contact_section),
        "visible_websites": _extract_genuine_websites(contact_text),
    }


def fetch_profile_data(profile: dict) -> dict:
    """Return verified visible contacts and limited details from public websites."""
    visible_contact = {
        "emails": profile.get("visible_emails", []),
        "phones": profile.get("visible_phones", []),
        "websites": profile.get("visible_websites", []),
    }
    website_details = [
        _fetch_public_website(url)
        for url in visible_contact["websites"][:MAX_WEBSITES_TO_FETCH]
    ]
    return {
        "provider": None,
        "status": "visible_and_public_website",
        "contact": visible_contact,
        "website_details": website_details,
        "note": "Contact fields are restricted to the visible Contact Info section. Genuine public websites are read for limited supporting details; no hidden contact provider is used.",
    }


def score_match(extracted_profile: dict, known_candidate: dict | None = None) -> dict:
    if not known_candidate:
        return {
            "match_score": None,
            "threshold": LOW_CONFIDENCE_THRESHOLD,
            "is_low_confidence": None,
            "matched_fields": [],
            "mismatched_fields": [],
            "note": "No known candidate record was provided for comparison.",
        }

    fields = ["name", "title", "company", "location", "education"]
    weights = {"name": 35, "title": 20, "company": 20, "location": 15, "education": 10}
    score = 0
    matched_fields = []
    mismatched_fields = []

    for field in fields:
        extracted = _normalize(extracted_profile.get(field))
        known = _normalize(known_candidate.get(field))
        if not extracted or not known:
            continue

        similarity = SequenceMatcher(None, extracted, known).ratio()
        contribution = round(weights[field] * similarity)
        score += contribution

        item = {
            "field": field,
            "extracted": extracted_profile.get(field),
            "known": known_candidate.get(field),
            "similarity": round(similarity, 2),
        }
        if similarity >= 0.75:
            matched_fields.append(item)
        else:
            mismatched_fields.append(item)

    score = min(score, 100)
    return {
        "match_score": score,
        "threshold": LOW_CONFIDENCE_THRESHOLD,
        "is_low_confidence": score < LOW_CONFIDENCE_THRESHOLD,
        "matched_fields": matched_fields,
        "mismatched_fields": mismatched_fields,
    }


def _normalize(value: object) -> str:
    if value is None:
        return ""
    return " ".join(str(value).lower().strip().split())


def _clean_phone(phone: str) -> str:
    return " ".join(phone.strip(" .-").split())


def _clean_url(url: str) -> str:
    return url.rstrip(".,);]")


def _contact_scope(text: str) -> tuple[str, bool]:
    marker = "LINKEDIN CONTACT INFO MODAL:"
    if marker not in text:
        return text, False

    _, contact_block = text.split(marker, 1)
    if not re.search(r"contact_modal_opened\s*=\s*true", contact_block, re.IGNORECASE):
        return "", False

    lines = [
        line for line in contact_block.splitlines()
        if not line.strip().lower().startswith((
            "contact_trigger_found=",
            "contact_modal_opened=",
            "contact_trigger_label=",
        ))
    ]
    return "\n".join(lines).strip(), True


def _extract_valid_phones(text: str, confirmed_contact_section: bool = False) -> list[str]:
    phones = []
    lines = [line.strip() for line in text.splitlines() if line.strip()]

    for index, line in enumerate(lines):
        nearby = " ".join(lines[max(0, index - 1): index + 1])
        has_phone_label = bool(PHONE_LABEL_PATTERN.search(nearby))
        for match in PHONE_PATTERN.finditer(line):
            candidate = match.group(0).strip()
            digits = re.sub(r"\D", "", candidate)
            has_international_prefix = candidate.lstrip().startswith("+")

            if not 8 <= len(digits) <= 15:
                continue
            if len(set(digits)) == 1:
                continue
            if not has_international_prefix and not has_phone_label:
                continue
            if not confirmed_contact_section and not (has_phone_label or has_international_prefix):
                continue

            normalized = _clean_phone(candidate)
            if normalized not in phones:
                phones.append(normalized)

    return sorted(phones)


def _extract_genuine_websites(text: str) -> list[str]:
    websites = []
    for match in URL_PATTERN.finditer(text):
        url = _normalize_external_website(match.group(0))
        if url and url not in websites:
            websites.append(url)
    return sorted(websites)


def _normalize_external_website(raw_url: str) -> str:
    value = _clean_url(raw_url.strip())
    if not value:
        return ""
    if not value.lower().startswith(("http://", "https://")):
        value = f"https://{value}"

    try:
        parsed = urllib.parse.urlparse(value)
        host = (parsed.hostname or "").lower().rstrip(".")
        if not host or "." not in host or parsed.username or parsed.password:
            return ""
        if any(host == blocked or host.endswith(f".{blocked}") for blocked in BLOCKED_WEBSITE_HOSTS):
            return ""
        if parsed.path.lower().endswith(BLOCKED_WEBSITE_SUFFIXES):
            return ""
        if not _is_public_host(host):
            return ""
    except (ValueError, OSError):
        return ""

    clean_path = parsed.path.rstrip("/")
    return urllib.parse.urlunparse(("https", parsed.netloc.lower(), clean_path, "", "", ""))


def _is_public_host(host: str) -> bool:
    if host == "localhost" or host.endswith(".local"):
        return False
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(host, None)}
    except socket.gaierror:
        return False
    if not addresses:
        return False
    return all(ipaddress.ip_address(address).is_global for address in addresses)


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urllib.parse.urlparse(newurl)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or not _is_public_host(parsed.hostname):
            raise urllib.error.HTTPError(newurl, code, "Blocked unsafe redirect", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class _WebsiteTextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.title_parts: list[str] = []
        self.description = ""
        self._skip_depth = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style", "noscript", "svg"}:
            self._skip_depth += 1
        if tag == "title":
            self._in_title = True
        if tag == "meta":
            values = {key.lower(): value or "" for key, value in attrs}
            if values.get("name", "").lower() == "description" or values.get("property", "").lower() == "og:description":
                self.description = self.description or values.get("content", "").strip()

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style", "noscript", "svg"} and self._skip_depth:
            self._skip_depth -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        cleaned = " ".join(data.split())
        if not cleaned or self._skip_depth:
            return
        if self._in_title:
            self.title_parts.append(cleaned)
        self.parts.append(cleaned)


def _fetch_public_website(url: str) -> dict:
    result = {"url": url, "status": "unavailable"}
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname or not _is_public_host(parsed.hostname):
        result["status"] = "blocked"
        return result

    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; StaffingAgents/0.1; public-profile-review)",
            "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8",
        },
    )
    try:
        opener = urllib.request.build_opener(_SafeRedirectHandler())
        with opener.open(request, timeout=8) as response:
            final_url = response.geturl()
            final_host = urllib.parse.urlparse(final_url).hostname
            if not final_host or not _is_public_host(final_host):
                return {"url": url, "status": "blocked"}
            content_type = response.headers.get_content_type()
            if content_type not in {"text/html", "application/xhtml+xml", "text/plain"}:
                return {"url": url, "status": "unsupported_content"}
            body = response.read(MAX_WEBSITE_BYTES + 1)
            if len(body) > MAX_WEBSITE_BYTES:
                return {"url": url, "status": "too_large"}
            charset = response.headers.get_content_charset() or "utf-8"
            content = body.decode(charset, errors="replace")
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, OSError):
        return result

    parser = _WebsiteTextParser()
    try:
        parser.feed(content)
        parser.close()
    except Exception:
        return result

    page_text = " ".join(parser.parts)
    return {
        "url": final_url,
        "status": "fetched",
        "title": " ".join(parser.title_parts)[:200],
        "description": parser.description[:500],
        "excerpt": page_text[:700],
        "visible_emails": sorted(set(EMAIL_PATTERN.findall(page_text)))[:5],
        "visible_phones": _extract_valid_phones(page_text)[:5],
    }
