from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import (
    TraceCompareRequest,
    TraceRequest,
    child_address,
    hash_text,
    trace_address,
    trace_compare,
    trace_wallet,
)

LOCKED_CHILD = "0x000a4b4e0004035e000a5d1900064e8b0009c299"


def test_hash_text_matches_javascript():
    assert hash_text("0xabc") == 694247


def test_child_address_matches_frontend_vector():
    assert child_address("0xabc", 1, 0) == LOCKED_CHILD


def test_depth_two_graph():
    graph = trace_address("0xabc", 2)
    assert graph["root"] == "0xabc"
    assert graph["depth"] == 2
    assert "exposure" in graph
    assert graph["exposure"] == "indirect"
    assert len(graph["nodes"]) == 7
    assert len(graph["edges"]) == 6
    hops = [sum(node["hop"] == hop for node in graph["nodes"]) for hop in (0, 1, 2)]
    assert hops == [1, 2, 4]
    assert graph["nodes"][1]["address"] == LOCKED_CHILD
    assert graph["edges"][0]["from"] == "0xabc"
    assert graph["edges"][0]["to"] == LOCKED_CHILD
    assert graph["edges"][0]["amount_usd"] == 5059
    assert graph["edges"][0]["asset"] == "USDC"
    assert graph["nodes"][1]["sanctions_status"] in {"clear", "watch", "hit"}


def test_depth_is_clamped_and_root_is_trimmed():
    assert trace_address("0xabc", 0)["depth"] == 1
    assert trace_address("0xabc", 9)["depth"] == 3
    trimmed = trace_address("  0xabc  ", 1)
    assert trimmed["root"] == "0xabc"
    assert trimmed["nodes"][1]["address"] == LOCKED_CHILD


def test_trace_route_rejects_blank_address():
    with pytest.raises(HTTPException) as caught:
        trace_wallet(TraceRequest(address="   "))
    assert caught.value.status_code == 422


def test_compare_shares_the_shallower_graph():
    body = trace_compare(TraceCompareRequest(left="0xabc", right="0xabc", depth=2))
    shallow = trace_address("0xabc", 1)
    assert body["only_left"] == 0
    assert body["only_right"] == 0
    assert set(body["shared"]) == {node["address"] for node in body["left"]["nodes"]}
    assert all(address in body["shared"] for address in (node["address"] for node in shallow["nodes"]))


def test_compare_route_rejects_blank_side():
    with pytest.raises(HTTPException) as caught:
        trace_compare(TraceCompareRequest(left="0xabc", right="  "))
    assert caught.value.status_code == 422
