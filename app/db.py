import os
import time

import psycopg2
from psycopg2.extras import RealDictCursor


DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql://staffing:staffing@localhost:5433/staffing_agents",
)


def get_conn():
    last_error = None
    for attempt in range(10):
        try:
            return psycopg2.connect(DATABASE_URL, cursor_factory=RealDictCursor)
        except psycopg2.OperationalError as exc:
            last_error = exc
            if attempt == 9:
                raise
            time.sleep(2)
    raise last_error


def init_db():
    """Creates the tables every agent shares. Safe to run repeatedly."""
    conn = get_conn()
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE IF NOT EXISTS match_results (
            id SERIAL PRIMARY KEY,
            candidate_name TEXT,
            job_title TEXT,
            match_score INT,
            summary TEXT,
            raw_response JSONB,
            created_at TIMESTAMP DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS profile_captures (
            id SERIAL PRIMARY KEY,
            profile_url TEXT,
            extracted_profile JSONB,
            known_candidate JSONB,
            confidence JSONB,
            enrichment JSONB,
            created_at TIMESTAMP DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS outreach_drafts (
            id SERIAL PRIMARY KEY,
            channel TEXT,
            requirement_summary TEXT,
            candidate_background TEXT,
            draft JSONB,
            created_at TIMESTAMP DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS comment_suggestions (
            id SERIAL PRIMARY KEY,
            persona TEXT,
            post_text TEXT,
            suggestions JSONB,
            created_at TIMESTAMP DEFAULT NOW()
        );
        """
    )
    conn.commit()
    cur.close()
    conn.close()

