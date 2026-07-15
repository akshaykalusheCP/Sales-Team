from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.agents.candidate_intelligence import enrich_candidate_and_score
from app.agents.comment_generator import suggest_comments
from app.agents.message_drafter import draft_outreach
from app.agents.profile_resolver import extract_profile_fields, fetch_profile_data, score_match
from app.agents.resume_matcher import match_resume_to_jd
from app.db import get_conn, init_db
from app.llm import LLMError

load_dotenv()

app = FastAPI(title="Staffing Agents Engine")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup():
    init_db()


class MatchRequest(BaseModel):
    candidate_name: str
    job_title: str
    resume_text: str
    jd_text: str


class ProfileConfidenceRequest(BaseModel):
    visible_text: str = Field(..., min_length=20)
    profile_url: str | None = None
    known_candidate: dict[str, Any] | None = None


class OutreachRequest(BaseModel):
    requirement_summary: str
    candidate_background: str
    channel: str = "linkedin"
    tone: str = "warm, direct, specific"


class PostImage(BaseModel):
    url: str = Field(..., max_length=4000)
    alt: str = Field(default="", max_length=500)


class CommentRequest(BaseModel):
    post_text: str = Field(..., min_length=5, max_length=12000)
    persona: str = Field(default="", max_length=400)
    role: str = Field(default="HR recruiter", max_length=100)
    goal: str = Field(default="build a genuine professional connection", max_length=200)
    post_images: list[PostImage] = Field(default_factory=list, max_length=6)


class CandidateIntelligenceRequest(BaseModel):
    jd_text: str = Field(..., min_length=20)
    resume_text: str | None = None
    visible_text: str | None = None
    candidate_urls: list[str] | None = None
    known_candidate: dict[str, Any] | None = None
    candidate_name: str | None = None


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/agents/resume-match")
def resume_match(req: MatchRequest):
    result = _call_agent(lambda: match_resume_to_jd(req.resume_text, req.jd_text))

    if "error" not in result:
        _execute(
            """
            INSERT INTO match_results
                (candidate_name, job_title, match_score, summary, raw_response)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (
                req.candidate_name,
                req.job_title,
                result.get("match_score"),
                result.get("summary"),
                result,
            ),
        )

    return result


@app.get("/agents/resume-match/history")
def match_history():
    conn = get_conn()
    cur = conn.cursor()
    cur.execute("SELECT * FROM match_results ORDER BY created_at DESC LIMIT 50;")
    rows = cur.fetchall()
    cur.close()
    conn.close()
    return rows


@app.post("/agents/profile-confidence")
def profile_confidence(req: ProfileConfidenceRequest):
    extracted = _call_agent(lambda: extract_profile_fields(req.visible_text))
    if "error" in extracted:
        return extracted

    enrichment = fetch_profile_data(extracted)
    confidence = score_match(extracted, req.known_candidate)
    result = {
        "extracted_profile": extracted,
        "enrichment": enrichment,
        "confidence": confidence,
    }

    _execute(
        """
        INSERT INTO profile_captures
            (profile_url, extracted_profile, known_candidate, confidence, enrichment)
        VALUES (%s, %s, %s, %s, %s)
        """,
        (req.profile_url, extracted, req.known_candidate, confidence, enrichment),
    )

    return result


@app.post("/agents/draft-outreach")
def outreach(req: OutreachRequest):
    result = _call_agent(
        lambda: draft_outreach(
            req.requirement_summary,
            req.candidate_background,
            req.channel,
            req.tone,
        )
    )

    if "error" not in result:
        _execute(
            """
            INSERT INTO outreach_drafts
                (channel, requirement_summary, candidate_background, draft)
            VALUES (%s, %s, %s, %s)
            """,
            (req.channel, req.requirement_summary, req.candidate_background, result),
        )

    return result


@app.post("/agents/suggest-comments")
def comments(req: CommentRequest):
    result = _call_agent(
        lambda: suggest_comments(
            req.post_text,
            req.persona,
            [image.model_dump() for image in req.post_images],
            role=req.role,
            goal=req.goal,
        )
    )

    if "error" not in result:
        result["persona_used"] = " · ".join(filter(None, [req.role, req.goal, req.persona]))

    if "error" not in result:
        _execute(
            """
            INSERT INTO comment_suggestions (persona, post_text, suggestions)
            VALUES (%s, %s, %s)
            """,
            (req.persona, req.post_text, result),
        )

    return result


@app.post("/agents/enrich-candidate")
def enrich_candidate(req: CandidateIntelligenceRequest):
    result = _call_agent(
        lambda: enrich_candidate_and_score(
            jd_text=req.jd_text,
            resume_text=req.resume_text,
            visible_text=req.visible_text,
            candidate_urls=req.candidate_urls,
            known_candidate=req.known_candidate,
            candidate_name=req.candidate_name,
        )
    )
    return result


def _call_agent(fn):
    try:
        return fn()
    except LLMError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _execute(sql: str, params: tuple):
    prepared = tuple(_json_param(param) for param in params)
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(sql, prepared)
    conn.commit()
    cur.close()
    conn.close()


def _json_param(value):
    if isinstance(value, (dict, list)):
        from psycopg2.extras import Json

        return Json(value)
    return value
