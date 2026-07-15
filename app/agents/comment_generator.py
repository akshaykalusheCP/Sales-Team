import json
import os

from app.llm import LLMError, complete_json


VISION_MODEL = "google/gemma-4-26b-a4b-it:free"
COMMENT_MODEL = "cohere/north-mini-code:free"

IMAGE_ANALYSIS_PROMPT = """Analyze LinkedIn post images for a downstream comment writer.
Return only compact JSON with: visible_text, key_subjects, notable_details, and post_relevance.
Report only what is clearly visible. Do not infer identities, relationships, or unsupported facts.
Keep the entire response concise.
"""


SYSTEM_PROMPT = """You suggest natural, conversational LinkedIn comments that don't look AI-generated.
Keep each comment concise (1-2 sentences max). Sound like a real person, not a bot.
Refer to concrete details from the post or attached images. Avoid generic praise, buzzwords,
over-polished phrasing, excessive enthusiasm, and unnecessary hashtags or emoji.
Never invent personal experience, facts, or a relationship with the author.

The SELECTED ROLE and COMMENT GOAL are mandatory context, not optional tone hints. Every
suggestion must plausibly sound like it was written by that person and support their goal.
If additional context conflicts with the selected role or goal, follow the selected role and
goal. Adapt intelligently: a student should sound curious, a job seeker interested but not
desperate, a founder strategic, a CEO concise, and a recruiter subtle rather than spammy.
Keep public comments socially appropriate; do not expose private hiring or sales details.
Reflect their professional perspective, relationship to the author, and product/domain when
the persona supplies those details. Do not produce neutral outsider commentary when the
persona describes a salesperson, client relationship, product owner, or similar role.
Generate exactly 8 genuinely distinct options across these approaches:
- short and genuine reactions
- specific thoughtful questions
- practical observations or added insights
- warm conversational responses
- concise professional perspectives grounded in the supplied persona

Use the persona naturally rather than repeating it verbatim. Do not start comments with
"As a <job title>" and do not force a job title into the text. If the persona says the author
is a client or refers to "my/our" product, preserve that point of view without inventing
additional claims.

Make them feel authentic, not corporate. Always respond with ONLY valid JSON matching this schema:

{
  "comments": [
    {"style": "<tone>", "text": "<comment>"}
  ]
}

The comments array MUST contain exactly 8 objects. Do not return fewer options.
"""


def suggest_comments(
    post_text: str,
    persona: str,
    post_images: list[dict] | None = None,
    role: str = "HR recruiter",
    goal: str = "build a genuine professional connection",
) -> dict:
    prompt_text = (
        f"SELECTED ROLE:\n{role}\n\nCOMMENT GOAL:\n{goal}"
        f"\n\nADDITIONAL USER CONTEXT:\n{persona or 'None provided'}"
        f"\n\nLINKEDIN POST:\n{post_text}"
    )
    post_images = post_images or []
    if post_images:
        alt_text = "\n".join(image.get("alt", "") for image in post_images if image.get("alt"))
        image_summary = _analyze_images(post_text, post_images, alt_text)
        prompt_text += f"\n\nIMAGE ANALYSIS:\n{json.dumps(image_summary, ensure_ascii=False)}"

    result = complete_json(
        SYSTEM_PROMPT,
        prompt_text,
        max_tokens=700,
        model=os.getenv("OPENROUTER_COMMENT_MODEL", COMMENT_MODEL),
    )
    comments = result.get("comments", []) if isinstance(result, dict) else []
    if 0 < len(comments) < 8:
        missing = 8 - len(comments)
        supplement = complete_json(
            SYSTEM_PROMPT,
            (
                f"{prompt_text}\n\nEXISTING COMMENTS TO AVOID REPEATING:\n"
                f"{json.dumps(comments, ensure_ascii=False)}\n\n"
                f"Return exactly {missing} additional distinct comments in the same JSON schema."
            ),
            max_tokens=450,
            model=os.getenv("OPENROUTER_COMMENT_MODEL", COMMENT_MODEL),
        )
        comments = _merge_comments(comments, supplement.get("comments", []))
        result["comments"] = comments[:8]
    return result


def _analyze_images(post_text: str, post_images: list[dict], alt_text: str) -> dict:
    image_urls = [image["url"] for image in post_images if image.get("url")]
    fallback = {
        "visible_text": alt_text or "",
        "key_subjects": [],
        "notable_details": [],
        "post_relevance": "Image analysis unavailable; use post text and alt text only.",
    }
    if not image_urls:
        return fallback

    try:
        result = complete_json(
            IMAGE_ANALYSIS_PROMPT,
            f"POST TEXT FOR CONTEXT:\n{post_text[:3000]}\n\nIMAGE ALT TEXT:\n{alt_text or 'None'}",
            max_tokens=250,
            image_urls=image_urls,
            model=os.getenv("OPENROUTER_VISION_MODEL", VISION_MODEL),
        )
        return result if "error" not in result else fallback
    except LLMError:
        return fallback


def _merge_comments(existing: list[dict], additional: list[dict]) -> list[dict]:
    merged = []
    seen = set()
    for comment in [*existing, *additional]:
        text = str(comment.get("text", "")).strip()
        key = text.casefold()
        if text and key not in seen:
            seen.add(key)
            merged.append({"style": str(comment.get("style", "Option")), "text": text})
    return merged
