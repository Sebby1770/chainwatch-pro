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
    exposure_share,
    exposure_usd,
    max_edge,
    shortest_exposure_path,
    terminal_edge,
    trace_usd,
    trace_address,
    trace_compare,
    trace_wallet,
)

LOCKED_CHILD = "0x000a4b4e0004035e000a5d1900064e8b0009c299"
LOCKED_EXPOSURE_PATH = [
    "0xabc",
    LOCKED_CHILD,
    "0x00013ec1000a927e000d30a00008057100054d44",
]
LOCKED_EXPOSURE_USD = 7605
LOCKED_EXPOSURE_SHARE = 2377 / 10000
LOCKED_MAX_EDGE_USD = 8898
LOCKED_MAX_EDGE_SHARE = 2781 / 10000
LOCKED_MAX_EDGE_FROM = "0x000a4b70000407c1000aeddd0009b58d000f3a07"
LOCKED_MAX_EDGE_TO = "0x0002b8ec000d8b40000471cd0009573700031101"
LOCKED_TERMINAL_USD = 2546
LOCKED_TERMINAL_SHARE = 3348 / 10000
LOCKED_TERMINAL_FROM = LOCKED_CHILD
LOCKED_TERMINAL_TO = "0x00013ec1000a927e000d30a00008057100054d44"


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


def test_shortest_path_stops_at_root_hit_and_skips_clean_graphs():
    clean = {
        "root": "0xroot",
        "nodes": [
            {"address": "0xroot", "hop": 0, "kind": "wallet", "sanctions_status": "clear"},
            {"address": "0xchild", "hop": 1, "kind": "exchange", "sanctions_status": "watch"},
        ],
        "edges": [{"from": "0xroot", "to": "0xchild"}],
    }
    assert shortest_exposure_path(clean) == []
    direct = {
        "root": "0xroot",
        "nodes": [{"address": "0xroot", "hop": 0, "kind": "mixer", "sanctions_status": "hit"}],
        "edges": [],
    }
    assert shortest_exposure_path(direct) == ["0xroot"]
    assert exposure_usd(direct) == 0
    assert exposure_usd(clean) == 0
    assert exposure_share(direct) == 0
    assert exposure_share(clean) == 0
    assert max_edge(direct) == {"amount_usd": 0, "share": 0.0, "from": "", "to": ""}
    assert terminal_edge(direct) == {"amount_usd": 0, "share": 0.0, "from": "", "to": ""}
    assert terminal_edge(clean) == {"amount_usd": 0, "share": 0.0, "from": "", "to": ""}
    nearer = {
        "root": "0xroot",
        "nodes": [
            {"address": "0xroot", "hop": 0, "kind": "wallet", "sanctions_status": "clear"},
            {"address": "0xmix", "hop": 1, "kind": "mixer", "sanctions_status": "clear"},
            {"address": "0xfar", "hop": 2, "kind": "wallet", "sanctions_status": "hit"},
        ],
        "edges": [
            {"from": "0xroot", "to": "0xmix", "amount_usd": 10},
            {"from": "0xmix", "to": "0xfar", "amount_usd": 50},
        ],
    }
    assert shortest_exposure_path(nearer) == ["0xroot", "0xmix"]
    assert exposure_usd(nearer) == 10
    assert trace_usd(nearer) == 60
    assert exposure_share(nearer) == 1667 / 10000
    assert max_edge(nearer)["amount_usd"] == 50
    assert max_edge(nearer)["share"] == 8333 / 10000
    assert max_edge(nearer)["from"] == "0xmix"
    assert max_edge(nearer)["to"] == "0xfar"
    assert terminal_edge(nearer) == {"amount_usd": 10, "share": 1.0, "from": "0xroot", "to": "0xmix"}
    cased = {
        "root": "0xroot",
        "nodes": [
            {"address": "0xroot", "kind": "wallet", "sanctions_status": "clear"},
            {"address": "0xmix", "kind": "mixer", "sanctions_status": "clear"},
        ],
        "edges": [{"from": "0xRoot", "to": "0xMix", "amount_usd": 4}],
    }
    assert terminal_edge(cased) == {"amount_usd": 4, "share": 1.0, "from": "0xRoot", "to": "0xMix"}
    missing = {
        "root": "0xroot",
        "nodes": [
            {"address": "0xroot", "kind": "wallet", "sanctions_status": "clear"},
            {"address": "0xmix", "kind": "mixer", "sanctions_status": "hit"},
        ],
        "edges": [{"from": "0xroot", "to": "0xmix"}],
    }
    assert terminal_edge(missing) == {"amount_usd": 0, "share": 0.0, "from": "0xroot", "to": "0xmix"}
    stored = {"exposure_path": ["0xroot", "0xmix"], "edges": []}
    assert terminal_edge(stored) == {"amount_usd": 0, "share": 0.0, "from": "0xroot", "to": "0xmix"}
    tied = {
        "edges": [
            {"from": "a", "to": "b", "amount_usd": 5},
            {"from": "a", "to": "c", "amount_usd": 5},
        ]
    }
    assert max_edge(tied)["to"] == "b"


def test_exposure_path_for_0xabc_matches_the_graph():
    graph = trace_address("0xabc", 2)
    path = graph["exposure_path"]
    assert path == LOCKED_EXPOSURE_PATH
    assert path[0] == "0xabc"
    assert len(path) > 1
    by_address = {node["address"]: node for node in graph["nodes"]}
    terminal = by_address[path[-1]]
    assert terminal["kind"] == "mixer" or terminal["sanctions_status"] == "hit"
    for address in path[1:-1]:
        node = by_address[address]
        assert node["kind"] != "mixer"
        assert node["sanctions_status"] != "hit"
    assert path == shortest_exposure_path(graph)
    assert graph["exposure_usd"] == exposure_usd(graph)
    assert graph["exposure_usd"] == LOCKED_EXPOSURE_USD
    assert graph["trace_usd"] == trace_usd(graph)
    assert graph["trace_usd"] > LOCKED_EXPOSURE_USD
    assert graph["exposure_share"] == exposure_share(graph)
    assert graph["exposure_share"] == LOCKED_EXPOSURE_SHARE
    assert graph["max_edge_usd"] == LOCKED_MAX_EDGE_USD
    assert graph["max_edge_share"] == LOCKED_MAX_EDGE_SHARE
    assert graph["max_edge_from"] == LOCKED_MAX_EDGE_FROM
    assert graph["max_edge_to"] == LOCKED_MAX_EDGE_TO
    assert graph["terminal_usd"] == LOCKED_TERMINAL_USD
    assert graph["terminal_share"] == LOCKED_TERMINAL_SHARE
    assert graph["terminal_from"] == LOCKED_TERMINAL_FROM
    assert graph["terminal_to"] == LOCKED_TERMINAL_TO
    assert terminal_edge(graph)["amount_usd"] == LOCKED_TERMINAL_USD


def test_compare_route_rejects_blank_side():
    with pytest.raises(HTTPException) as caught:
        trace_compare(TraceCompareRequest(left="0xabc", right="  "))
    assert caught.value.status_code == 422
