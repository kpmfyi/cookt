"""Optional hands-free local neural TTS and recipe-aware Cook Assistant endpoints.

All features here are opt-in via environment variables (TTS_BASE_URL + COOKT_TTS_MODEL
and COOKT_COOK_ASSISTANT_MODEL). Public deployments default to browser-only speech.
"""

from __future__ import annotations

import re
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from .. import db, recipes
from ..config import settings

router = APIRouter(prefix="/api/voice")


class SpeakBody(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    voice: str | None = Field(default=None, max_length=64)


class CookAskTurn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(min_length=1, max_length=600)


class CookAskBody(BaseModel):
    recipe_key: str = Field(min_length=1, max_length=200)
    question: str = Field(min_length=1, max_length=600)
    step_index: int = Field(default=0, ge=0, le=500)
    scale: float = Field(default=1.0, gt=0.0, le=50.0)
    history: list[CookAskTurn] = Field(default_factory=list, max_length=8)


def available_tts_voices(model: str, default_voice: str) -> list[str]:
    """Return selectable built-in voices for known local TTS model families."""
    m = model.lower()
    if "kokoro" in m:
        voices = [
            "af_heart",
            "af_bella",
            "af_sky",
            "af_nova",
            "af_sarah",
            "am_michael",
            "am_fenrir",
            "am_adam",
            "bf_emma",
            "bm_george",
        ]
    elif "customvoice" in m:
        voices = ["Ryan", "Aiden", "Serena"]
    elif "pocket" in m:
        voices = ["alba", "marius", "fantine", "cosette"]
    else:
        voices = [default_voice] if default_voice else []
    if default_voice and default_voice not in voices:
        voices.insert(0, default_voice)
    return voices


def format_recipe_for_assistant(recipe: dict[str, Any], step_index: int, scale: float) -> str:
    """Serialize a recipe into a compact prompt context with [CURRENT STEP] marked."""
    doc = recipe.get("document") or {}
    lines: list[str] = [f"Recipe: {recipe.get('title', 'Untitled')}"]
    servings = recipe.get("servings")
    if servings:
        scaled = round(float(servings) * scale, 2)
        if abs(scale - 1.0) > 0.01:
            lines.append(f"Servings: {scaled:g} (scaled {scale:g}x from {servings:g})")
        else:
            lines.append(f"Servings: {servings:g}")
    elif abs(scale - 1.0) > 0.01:
        lines.append(f"Active scale factor: {scale:g}x")

    time_fields = (
        ("prep", "prep_minutes"),
        ("cook", "cook_minutes"),
        ("total", "total_minutes"),
    )
    times = [f"{label} {recipe[key]} min" for label, key in time_fields if recipe.get(key)]
    if times:
        lines.append("Timing: " + ", ".join(times))

    ing_sections = doc.get("ingredient_sections") or []
    if ing_sections:
        lines.append("\nIngredients (base recipe amounts):")
        for sec in ing_sections:
            if sec.get("heading"):
                lines.append(f"  [{sec['heading']}]")
            for ing in sec.get("ingredients") or []:
                raw = ing.get("raw") or " ".join(
                    str(p) for p in (ing.get("quantity"), ing.get("unit"), ing.get("item")) if p
                )
                if raw:
                    lines.append(f"  - {raw}")

    step_sections = doc.get("instruction_sections") or []
    flat_steps: list[tuple[int, str, str | None]] = []
    n = 0
    for sec in step_sections:
        for st in sec.get("steps") or []:
            n += 1
            flat_steps.append((n, st.get("text", ""), sec.get("heading")))
    if flat_steps:
        lines.append("\nSteps:")
        for num, text, heading in flat_steps:
            marker = " [CURRENT STEP]" if (num - 1) == step_index else ""
            prefix = f"({heading}) " if heading else ""
            lines.append(f"  Step {num}{marker}: {prefix}{text}")

    notes = doc.get("notes") or []
    if notes:
        lines.append("\nNotes: " + " ".join(str(x) for x in notes[:4]))
    return "\n".join(lines)


def clean_spoken_answer(raw: str) -> str:
    """Strip reasoning tags and markdown symbols so TTS speaks clean prose."""
    text = re.sub(r"<think>.*?</think>", "", raw, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"[*_`#]+", "", text)
    return re.sub(r"\s+", " ", text).strip()


@router.get("/status")
def voice_status() -> dict[str, Any]:
    tts_configured = bool(settings.tts_base_url and settings.tts_model)
    assistant_base = settings.cook_assistant_base_url or settings.llama_base_url
    assistant_configured = bool(settings.cook_assistant_model and assistant_base)
    voices = (
        available_tts_voices(settings.tts_model, settings.tts_voice) if tts_configured else []
    )
    return {
        "local_tts": tts_configured,
        "tts_model": settings.tts_model if tts_configured else None,
        "tts_voice": settings.tts_voice if tts_configured else None,
        "tts_voices": voices,
        "cook_assistant": assistant_configured,
        "cook_assistant_model": settings.cook_assistant_model if assistant_configured else None,
    }


@router.post("/speak")
def voice_speak(body: SpeakBody) -> Response:
    if not (settings.tts_base_url and settings.tts_model):
        raise HTTPException(503, "local voice model not configured")

    chosen_voice = (body.voice or "").strip() or settings.tts_voice
    payload: dict[str, Any] = {
        "model": settings.tts_model,
        "input": body.text.strip(),
        "voice": chosen_voice,
        "response_format": "mp3",
    }
    if settings.tts_instruct:
        payload["instruct"] = settings.tts_instruct
    if settings.tts_ref_audio:
        payload["ref_audio"] = settings.tts_ref_audio
    if settings.tts_ref_text:
        payload["ref_text"] = settings.tts_ref_text
    try:
        resp = httpx.post(
            f"{settings.tts_base_url}/audio/speech",
            json=payload,
            timeout=45.0,
        )
        resp.raise_for_status()
    except Exception as exc:
        raise HTTPException(503, f"local voice server unavailable: {exc}") from exc
    content_type = resp.headers.get("content-type", "audio/mpeg").split(";")[0].strip()
    return Response(content=resp.content, media_type=content_type or "audio/mpeg")


@router.post("/ask")
def voice_ask(body: CookAskBody) -> dict[str, Any]:
    assistant_base = settings.cook_assistant_base_url or settings.llama_base_url
    if not (settings.cook_assistant_model and assistant_base):
        raise HTTPException(503, "cook assistant not configured")

    recipe = recipes.detail(db.get_conn(), body.recipe_key)
    context = format_recipe_for_assistant(recipe, body.step_index, body.scale)
    scale_note = (
        f" The cook has scaled this recipe to {body.scale:g}x, so multiply base "
        f"ingredient amounts by {body.scale:g} when quoting quantities."
        if abs(body.scale - 1.0) > 0.01
        else ""
    )
    system_prompt = (
        "You are a concise hands-free kitchen assistant talking aloud to a home cook "
        f"whose hands are busy. They are currently on Step {body.step_index + 1} of the "
        f"recipe below.{scale_note} Answer in 1 to 2 short, natural spoken sentences. "
        "Use plain conversational English with no markdown, no bullet points, and no "
        "special formatting. Be direct and practical.\n\n"
        f"{context}"
    )
    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    for turn in body.history[-6:]:
        messages.append({"role": turn.role, "content": turn.content})
    messages.append({"role": "user", "content": body.question.strip()})

    payload: dict[str, Any] = {
        "model": settings.cook_assistant_model,
        "messages": messages,
        "temperature": 0.3,
        "max_tokens": 140,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    try:
        resp = httpx.post(
            f"{assistant_base}/chat/completions",
            json=payload,
            timeout=30.0,
        )
        resp.raise_for_status()
        raw_answer = resp.json()["choices"][0]["message"]["content"]
    except Exception as exc:
        raise HTTPException(503, f"cook assistant unavailable: {exc}") from exc

    answer = clean_spoken_answer(raw_answer)
    if not answer:
        raise HTTPException(502, "cook assistant returned an empty answer")
    return {"answer": answer, "model": settings.cook_assistant_model}
