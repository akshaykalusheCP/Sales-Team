from app.llm import complete_json


SYSTEM_PROMPT = """You draft recruiter outreach for an IT staffing company.
Write concise, specific, human-sounding outreach that references the role and candidate background.
Do not pretend the recruiter knows facts not provided. Do not automate sending or imply the message was sent.
Always respond with ONLY valid JSON matching this schema:

{
  "subject": "<short subject or LinkedIn opener>",
  "message": "<ready-to-review outreach draft>",
  "channel": "linkedin" | "email",
  "tone_notes": "<brief note explaining the tone>"
}
"""


def draft_outreach(requirement_summary: str, candidate_background: str, channel: str, tone: str) -> dict:
    return complete_json(
        SYSTEM_PROMPT,
        "\n".join(
            [
                f"CHANNEL: {channel}",
                f"TONE: {tone}",
                f"REQUIREMENT:\n{requirement_summary}",
                f"CANDIDATE BACKGROUND:\n{candidate_background}",
            ]
        ),
        max_tokens=900,
    )
