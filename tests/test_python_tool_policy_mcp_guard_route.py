# SPDX-License-Identifier: Apache-2.0

"""The Python SDK's tool check on MCP Guard's route (Python twin of
tests/security/tool-policy-mcp-guard-route.test.ts).

On the managed path (a management token, and the attested Verifier key and id
from discovery) ``check_tool_policy`` asks ``POST /v1/mcp/evaluate`` through
``spellguard_ctls.verdict``, the twin of the client MCP Guard uses, and reads an
answer only once that Verifier signed it for the request's nonce.
"""

from __future__ import annotations

import hashlib
import json
import time

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from spellguard_client.attestation import (
    TOOL_POLICY_FAIL_OPEN_ENV_VAR,
    check_tool_policy,
    configure,
    reset,
)
from spellguard_client.types import AgentCard, SpellguardConfig
from spellguard_ctls.verdict import (
    VERDICT_NONCE_HEADER,
    VERDICT_SIGNATURE_HEADER,
    VerifierKey,
    check_verdict_signature,
)

MOCK_FLAG = "SPELLGUARD_ALLOW_MOCK_ATTESTATION"
REAL_HASH = "sha384:" + ("a1b2c3d4" * 12)
VERIFIER_ID = "verifier-1"


class _Signer:
    def __init__(self) -> None:
        self._key = Ed25519PrivateKey.generate()
        self.public_key = (
            self._key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()
        )

    def header(self, nonce: str, body: bytes, now: int | None = None) -> str:
        timestamp = now if now is not None else int(time.time() * 1000)
        message = "|".join(
            ["v1", VERIFIER_ID, nonce, str(timestamp), hashlib.sha256(body).hexdigest()]
        )
        return f"v1:{timestamp}:{self._key.sign(message.encode()).hex()}"


VERIFIER = _Signer()

# Made by @spellguard/ctls signVerdict (the Verifier's signer) with the
# Ed25519 seed 0x01..0x20, nonce 0123..cdef and timestamp 1766000000000.
TS_VERDICT_VECTOR = {
    "public_key": "79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664",
    "body": b'{"result":"allow","detections":[],"redactions":[],"effect":"allow"}',
    "header": (
        "v1:1766000000000:8cc366745621b56eedeea17e9ce0ab58a4bd219243f8d5f41a8ff9"
        "1d214d458d7230a6e93c4550c6d54974aa4be2b4e6ffddf8632691d67c1b342aa2a3889b01"
    ),
}

ALLOW = {"result": "allow", "detections": [], "redactions": [], "effect": "allow"}


def _config(**overrides) -> SpellguardConfig:
    fields = {
        "agent_id": "agent-mcp-route",
        "verifier_url": "http://localhost:3000",
        "self_url": "http://localhost:9999",
        "code_hash": "sha256:test",
        "expected_verifier_image_hash": REAL_HASH,
        "expected_verifier_public_key": VERIFIER.public_key,
        "expected_verifier_id": VERIFIER_ID,
        "management_token": "management-token-1",
        "agent_card": AgentCard(
            name="agent-mcp-route", url="http://localhost:9999", skills=[]
        ),
    }
    fields.update(overrides)
    return SpellguardConfig(**fields)


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.setenv(MOCK_FLAG, "true")
    monkeypatch.delenv(TOOL_POLICY_FAIL_OPEN_ENV_VAR, raising=False)
    reset()
    yield
    reset()


def _signed(body, *, status=200, by: _Signer = VERIFIER):
    def answer(seen):
        raw = json.dumps(body).encode()
        return httpx.Response(
            status,
            content=raw,
            headers={
                "Content-Type": "application/json",
                VERDICT_SIGNATURE_HEADER: by.header(
                    seen["headers"][VERDICT_NONCE_HEADER], raw
                ),
            },
        )

    return answer


def _unsigned(body, *, status=200):
    return lambda seen: httpx.Response(status, json=body)


def _install_verifier(monkeypatch, answer):
    """Stub registration, and hand each tool check to ``answer``."""
    seen: list[dict] = []

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs) -> None:
            pass

        async def __aenter__(self) -> "_FakeAsyncClient":
            return self

        async def __aexit__(self, *args) -> bool:
            return False

        async def post(self, url: str, **kwargs) -> httpx.Response:
            if "/agents/register" in url:
                return httpx.Response(
                    200,
                    json={
                        "verified": True,
                        "channelToken": "channel-token-1",
                        "sessionPublicKey": VERIFIER.public_key,
                        "sessionX25519PublicKey": "c" * 64,
                        "expiresAt": 0,
                    },
                )
            if "/v1/mcp/evaluate" in url or "/v1/tools/check" in url:
                call = {
                    "url": url,
                    "headers": kwargs.get("headers", {}),
                    "body": kwargs.get("json"),
                }
                seen.append(call)
                return answer(call)
            return httpx.Response(500, text="unexpected leg in this test")

    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)
    return seen


class TestPythonMcpGuardRoute:
    async def test_sends_the_call_as_mcp_guard_sends_one(self, monkeypatch):
        seen = _install_verifier(monkeypatch, _signed(ALLOW))
        configure(_config())
        params = {"sku": "NW-SW48-POE", "quantity": 40}

        result = await check_tool_policy("input", "lookup_stock", params)

        assert result.effect == "allow"
        assert result.reason is None
        [call] = seen
        assert call["url"] == "http://localhost:3000/v1/mcp/evaluate"
        assert call["headers"]["Authorization"] == "Bearer management-token-1"
        assert len(call["headers"][VERDICT_NONCE_HEADER]) == 32
        assert call["body"] == {
            "agentId": "agent-mcp-route",
            "platform": "sdk",
            "direction": "outbound",
            "tool": "lookup_stock",
            "content": [{"type": "text", "value": json.dumps(params)}],
            "params": params,
        }

    async def test_sends_the_result_inbound_with_its_arguments(self, monkeypatch):
        seen = _install_verifier(monkeypatch, _signed(ALLOW))
        configure(_config())

        await check_tool_policy("output", "lookup_stock", {"sku": "X"}, {"inStock": 3})

        body = seen[0]["body"]
        assert body["direction"] == "inbound"
        assert body["params"] == {"sku": "X"}
        assert body["result"] == {"inStock": 3}

    async def test_reads_a_redact_apart_from_a_flag(self, monkeypatch):
        _install_verifier(
            monkeypatch,
            _signed(
                {
                    "result": "flag",
                    "detections": [],
                    "redactions": [],
                    "effect": "redact",
                    "data": None,
                }
            ),
        )
        configure(_config())

        result = await check_tool_policy("output", "read_secret", {}, "sk-1")

        assert result.effect == "redact"
        assert result.data is None

    async def test_refuses_an_unsigned_allow_even_fail_open(self, monkeypatch):
        _install_verifier(monkeypatch, _unsigned(ALLOW))
        configure(_config(fail_open=True))

        result = await check_tool_policy("input", "transfer_funds", {})

        assert result.effect == "block"
        assert result.reason == "verifier_unverified"

    async def test_refuses_an_allow_signed_by_another_key(self, monkeypatch):
        _install_verifier(monkeypatch, _signed(ALLOW, by=_Signer()))
        configure(_config(fail_open=True))

        result = await check_tool_policy("input", "transfer_funds", {})

        assert result.effect == "block"
        assert result.reason == "verifier_unverified"

    async def test_honours_the_verifiers_503_block_even_fail_open(self, monkeypatch):
        _install_verifier(
            monkeypatch,
            _unsigned(
                {"effect": "block", "error": {"code": "BINDINGS_UNAVAILABLE"}},
                status=503,
            ),
        )
        configure(_config(fail_open=True))

        result = await check_tool_policy("input", "transfer_funds", {})

        assert result.effect == "block"
        assert result.reason is None

    async def test_fail_open_lets_through_only_an_unreachable_verifier(
        self, monkeypatch
    ):
        _install_verifier(monkeypatch, _unsigned({"error": "forbidden"}, status=403))
        configure(_config(fail_open=True))
        refused = await check_tool_policy("input", "transfer_funds", {})
        assert (refused.effect, refused.reason) == ("block", "verifier_refused")

        _install_verifier(monkeypatch, _unsigned({"error": "down"}, status=502))
        configure(_config(fail_open=True))
        down = await check_tool_policy("input", "transfer_funds", {})
        assert (down.effect, down.reason) == ("allow", "verifier_unreachable")

    async def test_uses_tools_check_without_a_verifier_id(self, monkeypatch):
        seen = _install_verifier(monkeypatch, _unsigned({"effect": "allow"}))
        configure(_config(expected_verifier_id=None))

        result = await check_tool_policy("input", "lookup_stock", {})

        assert result.effect == "allow"
        assert seen[0]["url"] == "http://localhost:3000/v1/tools/check"


class TestPythonVerdictSignature:
    """The twin's check holds to the same wire format as the TypeScript one."""

    def test_accepts_what_the_typescript_signer_signs(self):
        vector = TS_VERDICT_VECTOR
        key = VerifierKey(
            verifier_id="verifier-vector", public_key=vector["public_key"]
        )
        assert check_verdict_signature(
            header_value=vector["header"],
            nonce="0123456789abcdef0123456789abcdef",
            body=vector["body"],
            keys=[key],
        ) == (True, "verifier-vector")
        assert check_verdict_signature(
            header_value=vector["header"],
            nonce="0123456789abcdef0123456789abcdef",
            body=vector["body"].replace(b"allow", b"block"),
            keys=[key],
        ) == (False, "bad_signature")

    def test_accepts_a_far_clock_and_refuses_another_nonce(self):
        body = b'{"result":"allow"}'
        header = VERIFIER.header("a" * 32, body, now=1)
        key = VerifierKey(verifier_id=VERIFIER_ID, public_key=VERIFIER.public_key)
        assert check_verdict_signature(
            header_value=header, nonce="a" * 32, body=body, keys=[key]
        ) == (True, VERIFIER_ID)
        assert check_verdict_signature(
            header_value=header, nonce="b" * 32, body=body, keys=[key]
        ) == (False, "bad_signature")

    def test_names_missing_malformed_and_keyless(self):
        key = VerifierKey(verifier_id=VERIFIER_ID, public_key=VERIFIER.public_key)

        def check(value, keys=(key,)):
            return check_verdict_signature(
                header_value=value, nonce="a" * 32, body=b"{}", keys=list(keys)
            )

        assert check(None) == (False, "missing")
        assert check("v2:1:aa") == (False, "malformed")
        assert check("v1:1:" + "0" * 128, keys=()) == (False, "no_keys")
