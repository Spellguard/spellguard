# SPDX-License-Identifier: Apache-2.0

"""Asking the Verifier for a signed verdict.

The Python twin of ``@spellguard/ctls/verdict``
(``packages/ctls/ts/src/verdict/verdict-client.ts``): the one client for every
agent-side caller of the Verifier's verdict route (``POST /v1/mcp/evaluate``),
which the SDK's tool wrappers use as MCP Guard does. Each request carries a
fresh nonce and the agent's management token. A 2xx answer is read only once a
Verifier that Spellguard attested signed it for that nonce (#1259, #1915), so
nothing else that can answer at the Verifier's address can wave a call through.

The signature header is ``v1:<ts ms>:<hex Ed25519 signature>`` over
``v1|<verifierId>|<nonce>|<ts>|<hex sha256 of the body>``. Unlike management,
the client doesn't refuse a signature for its timestamp: the nonce is fresh for
every request, which already rules out a replay, and agents run on machines
whose clocks can be minutes off.
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Any

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

VERDICT_SIGNATURE_HEADER = "X-Spellguard-Verdict-Signature"
VERDICT_NONCE_HEADER = "X-Spellguard-Verdict-Nonce"
VERDICT_SIGNATURE_VERSION = "v1"

# A 401 on a token younger than this is a refusal, not an expiry.
FRESH_TOKEN_S = 60.0

_PUBLIC_KEY = re.compile(r"^[0-9a-f]{64}$", re.IGNORECASE)
_SIGNATURE = re.compile(r"^[0-9a-f]{128}$", re.IGNORECASE)
_TIMESTAMP = re.compile(r"^\d{1,16}$")


@dataclass(frozen=True)
class VerifierKey:
    """A Verifier session key Spellguard attested, and the id it signs under."""

    verifier_id: str
    # Ed25519 public key, 64 hex characters.
    public_key: str


def new_verdict_nonce() -> str:
    """A fresh 128-bit nonce, lowercase hex, the shape the Verifier signs for."""
    return secrets.token_hex(16)


def _verify(public_key_hex: str, message: str, signature: bytes) -> bool:
    if not _PUBLIC_KEY.match(public_key_hex):
        return False
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key_hex)).verify(
            signature, message.encode("utf-8")
        )
        return True
    except Exception:  # noqa: BLE001 - any failure is a signature that doesn't verify
        return False


def check_verdict_signature(
    *,
    header_value: str | None,
    nonce: str,
    body: bytes,
    keys: Sequence[VerifierKey],
) -> tuple[bool, str]:
    """Check an answer's signature against every key Spellguard named.

    ``body`` is the exact response bytes the caller is about to parse. Returns
    ``(True, verifier_id)``, or ``(False, reason)`` with reason one of
    ``no_keys``, ``missing``, ``malformed`` or ``bad_signature``.
    """
    if not keys:
        return False, "no_keys"
    if not header_value:
        return False, "missing"
    parts = header_value.split(":")
    if (
        len(parts) != 3
        or parts[0] != VERDICT_SIGNATURE_VERSION
        or not _TIMESTAMP.match(parts[1])
        or not _SIGNATURE.match(parts[2])
    ):
        return False, "malformed"
    # The signer joins the timestamp as a number, so normalise it the same way.
    timestamp = str(int(parts[1]))
    body_hash = hashlib.sha256(body).hexdigest()
    signature = bytes.fromhex(parts[2])
    for key in keys:
        message = f"{VERDICT_SIGNATURE_VERSION}|{key.verifier_id}|{nonce}|{timestamp}|{body_hash}"
        if _verify(key.public_key.lower(), message, signature):
            return True, key.verifier_id
    return False, "bad_signature"


@dataclass
class VerdictSession:
    """What the client needs from whoever holds the agent's credentials.

    Each callable reads live state, so a renewed token or a re-fetched key takes
    effect on the client's retry.
    """

    # The agent-facing Verifier URL, without a trailing slash.
    verifier_url: Callable[[], str]
    # The management token the Verifier checks.
    token: Callable[[], str]
    # How long ago the token was issued, in seconds; 0 when unknown.
    token_age_s: Callable[[], float]
    # Get a new token after the Verifier refused an old one. Raises when it can't.
    renew: Callable[[], Awaitable[None]]
    # The keys a Verifier answer may be signed with.
    keys: Callable[[], Sequence[VerifierKey]]
    # Fetch the current keys after an answer failed its signature check. Never
    # raises; the session rate-limits it.
    refresh_keys: Callable[[], Awaitable[None]]


class VerdictRequestFailure(Exception):
    """Why a request produced no verdict to act on.

    ``kind`` is one of:

      unreachable -- network error, timeout or a 5xx. Fail-open may apply.
      refused     -- a 4xx, a configuration problem. Always blocks.
      malformed   -- a 2xx that isn't JSON. Always blocks.
      unverified  -- a 2xx no attested Verifier signed. Always blocks: it is
                     what an impostor answering in the Verifier's place looks
                     like.

    ``answer`` is a non-2xx answer's body, parsed as JSON when it was JSON. The
    Verifier answers ``503 {"effect": "block"}`` when it can't load the agent's
    policies: that is a decision to deny, which a caller honours from any
    answer (an impostor that says "block" gains nothing), never an allow.
    """

    def __init__(self, kind: str, message: str, answer: Any = None) -> None:
        super().__init__(message)
        self.kind = kind
        self.answer = answer


def _parse_json(raw: bytes) -> Any:
    try:
        return json.loads(raw)
    except ValueError:
        return None


class VerdictClient:
    """POST to the Verifier with the management token; read only signed answers."""

    def __init__(self, session: VerdictSession, *, timeout: float) -> None:
        self._session = session
        self._timeout = timeout

    async def post(self, path: str, body: Any) -> Any:
        """Return the signed answer's parsed body.

        A 401 on a token old enough to have expired means renew once and retry;
        a 401 on a fresh token is a refusal. Raises ``VerdictRequestFailure``
        for anything but a signed 2xx JSON body.
        """
        response, nonce = await self._send(path, body)
        if response.status_code == 401 and self._session.token_age_s() >= FRESH_TOKEN_S:
            try:
                await self._session.renew()
            except Exception as exc:
                raise VerdictRequestFailure(
                    "unreachable",
                    f"the management token expired and renewing it failed: {exc}",
                ) from exc
            response, nonce = await self._send(path, body)
        if not response.is_success:
            text = response.text
            detail = f"{response.status_code}{': ' + text[:200] if text else ''}"
            answer = _parse_json(response.content)
            if response.status_code >= 500:
                raise VerdictRequestFailure(
                    "unreachable", f"the Verifier answered {detail}", answer
                )
            raise VerdictRequestFailure(
                "refused", f"the Verifier refused the check ({detail})", answer
            )
        raw = response.content
        await self._check_signature(response, raw, nonce)
        parsed = _parse_json(raw)
        if parsed is None:
            raise VerdictRequestFailure(
                "malformed", "the Verifier answered with non-JSON"
            )
        return parsed

    async def _check_signature(
        self, response: httpx.Response, raw: bytes, nonce: str
    ) -> None:
        def check() -> tuple[bool, str]:
            return check_verdict_signature(
                header_value=response.headers.get(VERDICT_SIGNATURE_HEADER),
                nonce=nonce,
                body=raw,
                keys=self._session.keys(),
            )

        ok, reason = check()
        if not ok and reason in ("bad_signature", "no_keys"):
            # The Verifier may have rotated its key since it was last fetched.
            await self._session.refresh_keys()
            ok, reason = check()
        if ok:
            return
        why = {
            "no_keys": "Spellguard names no attested Verifier to check it against",
            "missing": "it is not signed",
            "malformed": "its signature is unreadable",
            "bad_signature": "no attested Verifier signed it",
        }[reason]
        raise VerdictRequestFailure(
            "unverified", f"the Verifier's answer can't be trusted: {why}"
        )

    async def _send(self, path: str, body: Any) -> tuple[httpx.Response, str]:
        nonce = new_verdict_nonce()
        try:
            async with httpx.AsyncClient(timeout=self._timeout) as client:
                response = await client.post(
                    f"{self._session.verifier_url()}{path}",
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {self._session.token()}",
                        VERDICT_NONCE_HEADER: nonce,
                    },
                    json=body,
                )
        except Exception as exc:
            raise VerdictRequestFailure(
                "unreachable", f"the Verifier is unreachable: {exc}"
            ) from exc
        return response, nonce
