# Staffing Agents Engine

Internal AI-agent platform for an IT staffing company. The backend is FastAPI +
Postgres, with agent endpoints for resume matching, profile confidence scoring,
outreach drafting, and LinkedIn comment suggestions. The Chrome extension shell
supports the LinkedIn-facing workflows with user-triggered page capture only.

## Guardrails

- No automated LinkedIn navigation, crawling, scheduled scraping, connection
  requests, posting, or bulk messaging.
- The extension reads the visible current tab only after the recruiter clicks a
  button.
- Contact enrichment is a stub until a licensed provider is selected.
- Outreach and comments are drafts only; a human reviews and sends/posts.

## Setup

1. Create your env file:

   ```bash
   cp .env.example .env
   ```

2. Edit `.env` and add your OpenRouter key:

   ```env
   OPENROUTER_API_KEY=your-new-openrouter-key
   OPENROUTER_MODEL=anthropic/claude-sonnet-4
   ```

   Do not commit `.env`. If you pasted a key into chat or code, revoke it and
   generate a new one.

3. Build and run:

   ```bash
   docker compose up --build
   ```

   Postgres runs on `localhost:5433`; the API runs on `localhost:8000`.

4. Check health:

   ```bash
   curl http://localhost:8000/health
   ```

## Backend Endpoints

```text
GET  /health
POST /agents/resume-match
GET  /agents/resume-match/history
POST /agents/profile-confidence
POST /agents/draft-outreach
POST /agents/suggest-comments
```

Example resume match:

```bash
curl -X POST http://localhost:8000/agents/resume-match \
  -H "Content-Type: application/json" \
  -d '{
    "candidate_name": "Test Candidate",
    "job_title": "Salesforce Developer",
    "resume_text": "5 years Apex, LWC, SOQL, Sales Cloud implementations...",
    "jd_text": "Looking for Salesforce Developer with Apex, LWC, min 3 years..."
  }'
```

Example comment suggestions:

```bash
curl -X POST http://localhost:8000/agents/suggest-comments \
  -H "Content-Type: application/json" \
  -d '{
    "persona": "IT staffing recruiter",
    "post_text": "Hiring teams are prioritizing practical AI experience over certificates."
  }'
```

## Chrome Extension

1. Start the backend with Docker Compose.
2. Open Chrome and go to `chrome://extensions`.
3. Enable Developer Mode.
4. Click "Load unpacked" and select `chrome-extension/`.
5. Open a LinkedIn profile or post, click the extension icon, then use:
   - `Profile` to capture visible profile text and call `/agents/profile-confidence`.
   - `Comments` to use visible page text or pasted post text and call
     `/agents/suggest-comments`.

The default backend URL is `http://localhost:8000`; change it from the popup
settings if needed.

## Next Decisions

- Pick an enrichment vendor for Tab 1: Apollo, People Data Labs, or another
  licensed API.
- Add the internal dashboard for resume matching and outreach drafting.
- Define configurable weighting for resume/JD matching by role.
# Sales-Team
