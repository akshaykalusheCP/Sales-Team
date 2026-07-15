from app.llm import complete_json


POSTS_ANALYSIS_PROMPT = """You are analyzing recent LinkedIn posts from a candidate to assess their expertise and engagement.
Given a candidate's recent posts, extract insights about their professional interests, demonstrated skills, and engagement level.
Always respond with ONLY valid JSON matching this schema:

{
  "post_count": <integer>,
  "engagement_level": "high|medium|low",
  "key_topics": [<string>, ...],
  "demonstrated_expertise": [<string>, ...],
  "insight_summary": "<brief summary of what these posts reveal>"
}
"""


def analyze_candidate_posts(posts_text: str, candidate_name: str = "") -> dict:
    """Analyze recent candidate posts for expertise and engagement signals."""
    if not posts_text or not posts_text.strip():
        return {
            "post_count": 0,
            "engagement_level": "unknown",
            "key_topics": [],
            "demonstrated_expertise": [],
            "insight_summary": "No recent posts were available to analyze.",
        }

    try:
        result = complete_json(
            POSTS_ANALYSIS_PROMPT,
            f"CANDIDATE: {candidate_name or 'Unknown'}\n\nRECENT POSTS:\n{posts_text}",
            max_tokens=600,
        )
        return result if isinstance(result, dict) and "error" not in result else _fallback_post_analysis(posts_text)
    except Exception:
        return _fallback_post_analysis(posts_text)


def _fallback_post_analysis(posts_text: str) -> dict:
    """Simple fallback analysis when AI is unavailable."""
    post_lines = [line.strip() for line in posts_text.split("\n") if line.strip()]
    post_count = len([line for line in post_lines if len(line) > 20])

    keywords = []
    for line in post_lines:
        if any(keyword in line.lower() for keyword in ["ai", "python", "java", "cloud", "devops", "react", "leadership", "team"]):
            keywords.append(line[:50])

    return {
        "post_count": min(post_count, 10),
        "engagement_level": "medium" if post_count > 3 else "low",
        "key_topics": keywords[:3],
        "demonstrated_expertise": keywords[:2],
        "insight_summary": f"Candidate has {post_count} recent posts showing activity and engagement.",
    }
