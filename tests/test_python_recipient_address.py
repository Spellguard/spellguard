# SPDX-License-Identifier: Apache-2.0

"""#2323: the Python recipient-address parser agrees with the TS one.

Both read tests/fixtures/recipient-addresses.json; the TS side is
tests/unit/amp/recipient-address.test.ts.
"""

import json
from pathlib import Path

import pytest
from spellguard_amp import (
    RecipientAddress,
    format_recipient_address,
    parse_recipient_address,
)

_CASES = json.loads(
    (Path(__file__).parent / "fixtures" / "recipient-addresses.json").read_text()
)["cases"]


@pytest.mark.parametrize("case", _CASES, ids=[repr(c["input"]) for c in _CASES])
def test_parse_recipient_address_matches_the_shared_table(case):
    parsed = parse_recipient_address(case["input"])
    if case["canonical"] is None:
        assert parsed is None
        return
    assert parsed == RecipientAddress(
        scope=case["scope"], agent=case["agent"], org=case.get("org")
    )
    assert format_recipient_address(parsed) == case["canonical"]
    assert parse_recipient_address(case["canonical"]) == parsed
