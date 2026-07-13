import re
from difflib import SequenceMatcher

from app.llm import LLMError, complete_json


LOW_CONFIDENCE_THRESHOLD = 60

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

    for key, values in contacts.items():
        existing = extracted.get(key) or []
        extracted[key] = sorted(set(existing + values))
    return extracted


def extract_visible_contact_details(text: str) -> dict:
    email_pattern = r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b"
    phone_pattern = r"(?<!\w)(?:\+?\d[\d\s().-]{7,}\d)(?!\w)"
    url_pattern = r"\b(?:https?://|www\.)[^\s<>)]+"

    return {
        "visible_emails": sorted(set(re.findall(email_pattern, text, flags=re.IGNORECASE))),
        "visible_phones": sorted(set(_clean_phone(phone) for phone in re.findall(phone_pattern, text))),
        "visible_websites": sorted(set(_clean_url(url) for url in re.findall(url_pattern, text, flags=re.IGNORECASE))),
    }


def fetch_profile_data(profile: dict) -> dict:
    """Stub for licensed enrichment providers such as Apollo or People Data Labs."""
    visible_contact = {
        "emails": profile.get("visible_emails", []),
        "phones": profile.get("visible_phones", []),
        "websites": profile.get("visible_websites", []),
    }
    return {
        "provider": None,
        "status": "visible_only",
        "contact": visible_contact,
        "note": "Only visible page contact details are returned. Configure a licensed enrichment API for non-visible email or phone data.",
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
    return " ".join(phone.strip(" .-()").split())


def _clean_url(url: str) -> str:
    return url.rstrip(".,);]")
