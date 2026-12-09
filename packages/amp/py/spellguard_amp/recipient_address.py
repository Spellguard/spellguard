# SPDX-License-Identifier: Apache-2.0

"""The address an agent sends a message to (#2323).

A bare agent name (``researcher``) means an agent in the sender's own
organization. Reaching an agent in another organization takes that
organization's slug: ``<org>/<agent>`` (``larkspur/ropewalk-upkeep``). The
organization is never inferred: a name that is not in the sender's
organization is not found, even when another organization has an agent by
that name.

Mirror of ``packages/amp/ts/src/recipient-address.ts``; the two must agree.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

RECIPIENT_ADDRESS_SEPARATOR = "/"

_SEGMENT = re.compile(r"^[a-z0-9-]{1,64}$")
_HAS_ALNUM = re.compile(r"[a-z0-9]")
_NOT_SEGMENT_CHAR = re.compile(r"[^a-z0-9-]")


@dataclass(frozen=True)
class RecipientAddress:
    """``scope='own'``: a bare name in the sender's organization.
    ``scope='org'``: ``org/agent``, an agent in the organization ``org``."""

    scope: Literal["own", "org"]
    agent: str
    org: str | None = None


def normalize_address_segment(segment: str) -> str:
    """One address segment as agent ids have always been normalized:
    lowercase, and anything but a letter, digit or hyphen becomes a hyphen.
    Never applied to a whole address: it would turn ``larkspur/upkeep`` into
    the bare name ``larkspur-upkeep``."""
    return _NOT_SEGMENT_CHAR.sub("-", segment.strip().lower())


def parse_recipient_address(raw: str) -> RecipientAddress | None:
    """Parse ``agent`` or ``org/agent``, with an optional leading ``@``.

    Returns ``None`` for anything else (an empty segment, more than one
    ``/``, or a segment with no letter or digit), so a malformed address is
    never read as some other agent's name.
    """
    text = raw.strip()
    text = text.removeprefix("@")
    parts = text.split(RECIPIENT_ADDRESS_SEPARATOR)
    if len(parts) > 2:
        return None
    segments = [normalize_address_segment(p) for p in parts]
    if not all(_SEGMENT.match(s) and _HAS_ALNUM.search(s) for s in segments):
        return None
    if len(segments) == 1:
        return RecipientAddress(scope="own", agent=segments[0])
    return RecipientAddress(scope="org", org=segments[0], agent=segments[1])


def format_recipient_address(address: RecipientAddress) -> str:
    """The canonical text of an address: ``agent`` or ``org/agent``."""
    if address.scope == "org":
        return f"{address.org}{RECIPIENT_ADDRESS_SEPARATOR}{address.agent}"
    return address.agent
