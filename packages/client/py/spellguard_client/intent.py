# SPDX-License-Identifier: Apache-2.0

"""
spellguard_client - Intent Detection

Detect agent references in natural language prompts via AI-based
detection or pattern-matching fallback.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Awaitable, Callable

from spellguard_amp import format_recipient_address, parse_recipient_address

from .usage_telemetry import report_openai_usage

logger = logging.getLogger("spellguard")

# ===================================================================
# Module-level state
# ===================================================================

_intent_detection_model: Any | None = None
_intent_detect_fn: Callable[[str], Awaitable[list[str]]] | None = None

# ===================================================================
# System prompt for AI-based detection
# ===================================================================

AGENT_DETECTION_SYSTEM_PROMPT = """You analyze prompts to detect references to other AI agents.
Extract agent names/identifiers mentioned in the prompt.
Return ONLY a JSON array of agent IDs (lowercase, hyphenated), or empty array if none.

Rules:
- Agent names often follow patterns like "Agent X", "agent-x", "the X agent"
- Convert to lowercase with hyphens: "Agent B" -> "agent-b"
- An agent written with an organization prefix, "org/agent", is returned exactly as written, prefix included
- Never add an organization prefix that the prompt does not write
- Only extract explicit agent references, not general mentions of agents
- If unsure, return empty array

Examples:
- "get data from Agent B" -> ["agent-b"]
- "ask the analytics-agent to process this" -> ["analytics-agent"]
- "have Agent C and Agent D collaborate" -> ["agent-c", "agent-d"]
- "hello world" -> []
- "I need an agent to help me" -> []
- "send this to the report-generator" -> ["report-generator"]
- "ask larkspur-data/ropewalk-upkeep to triage it" -> ["larkspur-data/ropewalk-upkeep"]"""


def finalize_agent_references(prompt: str, refs: Any) -> list[str]:
    """The addresses a detector's answer may route to (#2323).

    Each is parsed and put in canonical form; one that does not parse is
    dropped. A bare name is kept: the Verifier resolves it only in this
    agent's organization. An ``org/agent`` address reaches another
    organization, so it is kept only when the prompt writes it out: a
    detector (a model above all) never supplies an organization the prompt
    did not name. Mirror of ``finalizeAgentReferences`` in the TS client.
    """
    lower_prompt = prompt.lower()
    out: list[str] = []
    for ref in refs if isinstance(refs, list) else []:
        if not isinstance(ref, str):
            continue
        address = parse_recipient_address(ref)
        if address is None:
            continue
        canonical = format_recipient_address(address)
        if address.scope == "org" and canonical not in lower_prompt:
            continue
        if canonical not in out:
            out.append(canonical)
    return out


# ===================================================================
# Public API
# ===================================================================


def set_intent_detection_model(model: Any) -> None:
    """Set the model to use for intent detection.

    Should be a fast, low-latency model — small/haiku-tier or GPT-4o-mini class.
    """
    global _intent_detection_model
    _intent_detection_model = model


def set_intent_detect_fn(
    fn: Callable[[str], Awaitable[list[str]]],
) -> None:
    """Set a raw detect function for agent-reference detection.

    Used by adapter packages so they can use their native SDK for
    detection without requiring AI SDK dependencies.
    """
    global _intent_detect_fn
    _intent_detect_fn = fn


def get_intent_detection_model() -> Any:
    """Get the configured intent detection model."""
    if _intent_detection_model is None:
        raise RuntimeError(
            "Intent detection model not configured. "
            "Call set_intent_detection_model() first."
        )
    return _intent_detection_model


async def detect_agent_references(prompt: str) -> list[str]:
    """Detect agent references in a natural language prompt.

    Uses AI to understand the user's intent and extract agent names.

    Examples::

        "analyze data from Agent B" -> ["agent-b"]
        "ask Agent C and Agent D about X" -> ["agent-c", "agent-d"]
        "what's 2+2?" -> []
        "get the report from the analytics-agent" -> ["analytics-agent"]
    """
    # 1. Custom detect function (set by adapter packages)
    if _intent_detect_fn is not None:
        try:
            result = finalize_agent_references(
                prompt, await _intent_detect_fn(prompt)
            )
            if len(result) > 0:
                return result
        except Exception as error:
            logger.warning(
                "[Intent] Custom detect function failed, falling back to "
                "pattern matching: %s",
                error,
            )
        return _detect_agent_references_pattern(prompt)

    # 2. AI model via OpenAI SDK (set by set_intent_detection_model)
    if _intent_detection_model is not None:
        try:
            import json as _json

            from openai import AsyncOpenAI

            # If model is an AsyncOpenAI client, use it directly;
            # otherwise treat as a model name string and create a client.
            if isinstance(_intent_detection_model, AsyncOpenAI):
                client = _intent_detection_model
                model_name = "gpt-4o-mini"
            elif isinstance(_intent_detection_model, str):
                client = AsyncOpenAI()
                model_name = _intent_detection_model
            else:
                # Assume it has a `chat.completions.create` interface
                client = _intent_detection_model
                model_name = "gpt-4o-mini"

            response = await client.chat.completions.create(
                model=model_name,
                messages=[
                    {"role": "system", "content": AGENT_DETECTION_SYSTEM_PROMPT},
                    {"role": "user", "content": prompt},
                ],
                max_tokens=100,
            )

            # the intent-detection call is a real
            # (small) inference billed to the org -- emit its usage. Already
            # awaited; pure additive read, fire-and-forget + fail-open.
            report_openai_usage(response, model_name)

            text = response.choices[0].message.content or ""
            text = text.strip()
            json_match = re.search(r"\[.*\]", text, re.DOTALL)
            if json_match:
                result = finalize_agent_references(
                    prompt, _json.loads(json_match.group(0))
                )
                if len(result) > 0:
                    return result
        except Exception as error:
            logger.warning(
                "[Intent] Failed to detect agent references: %s", error
            )
        # AI returned empty or failed — fall through to pattern matching
        return _detect_agent_references_pattern(prompt)

    # 3. Pattern matching fallback
    return _detect_agent_references_pattern(prompt)


def might_contain_agent_reference(prompt: str) -> bool:
    """Check if a prompt contains any agent references.

    Faster than full detection -- useful for early filtering.
    """
    lower_prompt = prompt.lower()

    # Quick checks for common patterns
    # Bounded quantifiers: unbounded `[a-z0-9]+` retried from every offset is
    # quadratic on long alphanumeric runs (CodeQL py/polynomial-redos).
    if re.search(r"@[a-z0-9-]{1,64}/[a-z0-9]", lower_prompt, re.IGNORECASE):
        return True
    if re.search(
        r"(?:from|to|ask|tell|consult)\s{1,20}@?[a-z0-9-]{1,64}/[a-z0-9]",
        lower_prompt,
        re.IGNORECASE,
    ):
        return True
    if re.search(r"@[a-z0-9]{1,64}-[a-z0-9]", lower_prompt, re.IGNORECASE):
        return True
    if re.search(r"agent[\s-][a-z0-9]", lower_prompt, re.IGNORECASE):
        return True
    if re.search(r"[a-z0-9]{1,64}-agent", lower_prompt, re.IGNORECASE):
        return True
    if re.search(
        r"(?:from|to|ask|tell|consult)\s{1,20}@?[a-z0-9]{1,64}-[a-z0-9]",
        lower_prompt,
        re.IGNORECASE,
    ):
        return True

    return False


# ===================================================================
# Internal: pattern-based fallback
# ===================================================================


# `org/agent` (#2323). Bounded quantifiers, as below (py/polynomial-redos).
_QUALIFIED_ADDRESS = r"[a-z0-9][a-z0-9-]{0,63}/[a-z0-9][a-z0-9-]{0,63}"
_ADDRESS_VERBS = r"\b(?:from|to|ask|tell|consult|send\s+to|get\s+from)"


def _detect_agent_references_pattern(prompt: str) -> list[str]:
    """Pattern-based fallback for agent reference detection.

    Less accurate than LLM but works without API calls.
    """
    agents: list[str] = []
    full_prompt = prompt.lower()

    # Pattern: "@org/agent", or "ask org/agent": an address in another
    # organization, written out. Only these two shapes, so a path or "and/or"
    # in prose is never read as an address.
    qualified_patterns = [
        re.compile(rf"@({_QUALIFIED_ADDRESS})", re.IGNORECASE),
        re.compile(rf"{_ADDRESS_VERBS}\s+@?({_QUALIFIED_ADDRESS})", re.IGNORECASE),
    ]
    for pattern in qualified_patterns:
        for match in pattern.finditer(full_prompt):
            address = match.group(1).lower()
            if address not in agents:
                agents.append(address)

    # The bare-name patterns below never see an `a/b` token: they would read
    # part of `larkspur-data/ropewalk-upkeep` as a bare name, and a bare name
    # resolves in this agent's own organization.
    lower_prompt = re.sub(r"@?[a-z0-9-]{1,64}/[a-z0-9-]{1,64}", " ", full_prompt)

    # Pattern: "Agent X" or "agent X"
    agent_pattern = re.compile(r"agent[\s-]([a-z0-9]+)", re.IGNORECASE)
    for match in agent_pattern.finditer(lower_prompt):
        agent_name = f"agent-{match.group(1).lower()}"
        if agent_name not in agents:
            agents.append(agent_name)

    # Pattern: "the X-agent" or "X-agent"
    suffix_pattern = re.compile(r"(?:the\s+)?([a-z0-9]{1,64})-agent", re.IGNORECASE)
    for match in suffix_pattern.finditer(lower_prompt):
        agent_name = f"{match.group(1).lower()}-agent"
        if agent_name not in agents:
            agents.append(agent_name)

    # Pattern: "@agent-name" explicit mention
    at_mention_pattern = re.compile(
        r"@([a-z0-9]+-[a-z0-9]+(?:-[a-z0-9]+)*)", re.IGNORECASE
    )
    for match in at_mention_pattern.finditer(lower_prompt):
        agent_name = match.group(1).lower()
        if agent_name not in agents:
            agents.append(agent_name)

    # Pattern: kebab-case names that look like agents
    kebab_pattern = re.compile(
        r"(?:from|to|ask|tell|consult|send\s+to|get\s+from)\s+"
        r"@?([a-z0-9]+-[a-z0-9]+(?:-[a-z0-9]+)*)",
        re.IGNORECASE,
    )
    for match in kebab_pattern.finditer(lower_prompt):
        agent_name = match.group(1).lower()
        if agent_name not in agents:
            agents.append(agent_name)

    return agents
