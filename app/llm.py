import json
import os
import re
import urllib.error
import urllib.request


OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
DEFAULT_MODEL = "anthropic/claude-sonnet-4"


class LLMError(RuntimeError):
    pass


def complete_json(
    system_prompt: str,
    user_prompt: str,
    max_tokens: int = 1000,
    image_urls: list[str] | None = None,
    model: str | None = None,
) -> dict:
    text = complete_text(
        system_prompt,
        user_prompt,
        max_tokens=max_tokens,
        image_urls=image_urls,
        model=model,
        json_mode=True,
    )
    cleaned = _extract_json(_strip_fences(text))
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, str):
            parsed = json.loads(_extract_json(_strip_fences(parsed)))
        if isinstance(parsed, dict):
            return parsed
        return {"error": "Model returned JSON but not an object", "raw": text}
    except json.JSONDecodeError:
        recovered = _recover_comment_json(text)
        if recovered:
            return recovered
        return {"error": "Could not parse model output", "raw": text}


def complete_text(
    system_prompt: str,
    user_prompt: str,
    max_tokens: int = 1000,
    image_urls: list[str] | None = None,
    model: str | None = None,
    json_mode: bool = False,
    _credit_retry_count: int = 0,
) -> str:
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise LLMError("OPENROUTER_API_KEY is not set")

    user_content = user_prompt
    if image_urls:
        user_content = [{"type": "text", "text": user_prompt}]
        user_content.extend(
            {"type": "image_url", "image_url": {"url": url}}
            for url in image_urls[:6]
            if url.startswith("https://")
        )

    payload = {
        "model": model or os.getenv("OPENROUTER_MODEL", DEFAULT_MODEL),
        "max_tokens": max_tokens,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_content},
        ],
    }
    if json_mode:
        payload["response_format"] = {"type": "json_object"}
        payload["reasoning"] = {"effort": "none"}

    request = urllib.request.Request(
        OPENROUTER_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": os.getenv("OPENROUTER_SITE_URL", "http://localhost:8000"),
            "X-Title": os.getenv("OPENROUTER_APP_NAME", "Staffing Agents Engine"),
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        affordable_match = re.search(r"can only afford (\d+)", detail, flags=re.IGNORECASE)
        if exc.code == 402 and affordable_match and _credit_retry_count < 2:
            affordable_tokens = int(affordable_match.group(1))
            retry_tokens = min(max_tokens - 1, affordable_tokens - 50)
            if retry_tokens >= 300:
                return complete_text(
                    system_prompt,
                    user_prompt,
                    max_tokens=retry_tokens,
                    image_urls=image_urls,
                    model=model,
                    json_mode=json_mode,
                    _credit_retry_count=_credit_retry_count + 1,
                )
        raise LLMError(f"OpenRouter request failed: {exc.code} {detail}") from exc
    except urllib.error.URLError as exc:
        raise LLMError(f"OpenRouter request failed: {exc.reason}") from exc

    try:
        choice = body["choices"][0]
        content = choice["message"].get("content")
        if not content:
            finish_reason = choice.get("finish_reason") or choice.get("native_finish_reason")
            model = body.get("model", "unknown model")
            raise LLMError(f"OpenRouter returned empty content from {model}; finish_reason={finish_reason}")
        return content.strip()
    except LLMError:
        raise
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise LLMError(f"Unexpected OpenRouter response: {body}") from exc


def _strip_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").strip()
        if cleaned.lower().startswith("json"):
            cleaned = cleaned[4:].strip()
    return cleaned


def _extract_json(text: str) -> str:
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def _recover_comment_json(text: str) -> dict | None:
    """Recover style/text pairs when a model wraps or lightly malforms JSON."""
    pairs = re.findall(
        r'["\']style["\']\s*:\s*["\']([^"\']+)["\']\s*,\s*'
        r'["\']text["\']\s*:\s*["\'](.+?)["\'](?=\s*[,}])',
        text,
        flags=re.DOTALL | re.IGNORECASE,
    )
    comments = [
        {"style": style.strip(), "text": content.replace("\\n", " ").strip()}
        for style, content in pairs
        if content.strip()
    ]
    return {"comments": comments} if comments else None
