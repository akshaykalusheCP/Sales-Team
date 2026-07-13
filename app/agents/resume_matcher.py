from app.llm import complete_json


SYSTEM_PROMPT = """You are a resume-to-job-description matching agent for an IT staffing firm.
Given a resume and a job description, score the fit and explain why.
Be honest about gaps because recruiters need to know what is missing, not just what matches.
Always respond with ONLY valid JSON, no markdown fences, no preamble, matching this schema:

{
  "match_score": <integer 0-100>,
  "matched_skills": [<string>, ...],
  "missing_skills": [<string>, ...],
  "years_relevant_experience": <number>,
  "summary": "<2-3 sentence recruiter-facing summary>",
  "recommend_submit": <true or false>
}
"""


def match_resume_to_jd(resume_text: str, jd_text: str) -> dict:
    return complete_json(
        SYSTEM_PROMPT,
        f"JOB DESCRIPTION:\n{jd_text}\n\nRESUME:\n{resume_text}",
        max_tokens=1000,
    )
