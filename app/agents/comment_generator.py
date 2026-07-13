from app.llm import complete_json


SYSTEM_PROMPT = """You suggest LinkedIn comments for a professional user.
Return useful text options only. Never claim to post, schedule, like, scrape, or interact with LinkedIn.
Create four distinct options:
1. agree and add insight
2. ask a thoughtful question
3. share related experience
4. light personality while staying professional
Always respond with ONLY valid JSON matching this schema:

{
  "comments": [
    {"style": "<style label>", "text": "<comment option>"}
  ]
}
"""


def suggest_comments(post_text: str, persona: str) -> dict:
    return complete_json(
        SYSTEM_PROMPT,
        f"PERSONA/ROLE:\n{persona}\n\nLINKEDIN POST:\n{post_text}",
        max_tokens=900,
    )
