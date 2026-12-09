# SPDX-License-Identifier: Apache-2.0

"""#2323: the Python SDK resolves an agent by its whole address, as one path
segment, with this agent's channel token. The TS side is
tests/unit/client/discovery-recipient-address.test.ts."""

from types import SimpleNamespace

import httpx
import pytest
from spellguard_client import attestation, discovery


@pytest.fixture
def verifier(monkeypatch):
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json={"url": "https://peer.test"})

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *args, **kwargs: real_client(transport=httpx.MockTransport(handler)),
    )
    monkeypatch.setattr(
        attestation,
        "get_config",
        lambda: SimpleNamespace(verifier_url="https://verifier.test"),
    )
    state = {"token": "chan-own"}

    async def channel():
        if state["token"] is None:
            raise RuntimeError("no channel")
        return SimpleNamespace(channel_token=state["token"])

    monkeypatch.setattr(attestation, "get_or_create_channel", channel)
    return SimpleNamespace(requests=requests, state=state)


def _resolved(requests):
    return [
        (str(r.url), r.headers.get("X-Spellguard-Channel-Token"))
        for r in requests
        if "/agents/resolve/" in str(r.url)
    ]


@pytest.mark.asyncio
async def test_sends_an_org_agent_address_as_one_encoded_segment(verifier):
    url = await discovery._discover_agent_by_name("Acme/Report Generator")
    assert url == "https://peer.test/.well-known/agent.json"
    assert _resolved(verifier.requests) == [
        ("https://verifier.test/agents/resolve/acme%2Freport-generator", "chan-own")
    ]


@pytest.mark.asyncio
async def test_sends_a_bare_name_with_the_channel_token(verifier):
    await discovery._discover_agent_by_name("report-generator")
    assert _resolved(verifier.requests) == [
        ("https://verifier.test/agents/resolve/report-generator", "chan-own")
    ]


@pytest.mark.asyncio
async def test_looks_up_anonymously_without_a_channel(verifier):
    verifier.state["token"] = None
    await discovery._discover_agent_by_name("acme/report-generator")
    assert _resolved(verifier.requests) == [
        ("https://verifier.test/agents/resolve/acme%2Freport-generator", None)
    ]


@pytest.mark.asyncio
async def test_does_not_resolve_a_malformed_address(verifier):
    assert await discovery._discover_agent_by_name("a/b/c") is None
    assert verifier.requests == []
