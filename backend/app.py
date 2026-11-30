from __future__ import annotations

import logging
from collections import deque
from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("chainwatch")

app = FastAPI(title="ChainWatch Pro API", version="6.6.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ChainId = Literal["ethereum", "base", "arbitrum", "polygon", "solana"]
RiskMode = Literal["conservative", "balanced", "aggressive"]
VulnSeverity = Literal["low", "medium", "high", "critical"]

CHAIN_BASE_RISK = {
    "ethereum": 34,
    "base": 24,
    "arbitrum": 29,
    "polygon": 31,
    "solana": 38,
}

MODE_DELTA = {
    "conservative": -7,
    "balanced": 0,
    "aggressive": 9,
}

VAULTS = [
    {
        "id": "stable-delta",
        "name": "Stablecoin Delta Vault",
        "chain": "base",
        "apy": 8.4,
        "tvl": 8_100_000,
        "tvl_label": "$8.1M",
        "risk_score": 22,
        "capacity": "$8.1M",
        "protocol": "Aave v3",
        "auditors": ["OpenZeppelin", "Trail of Bits"],
        "depositors": 412,
        "status": "Low drawdown",
        "revenue_model": "$129/mo pro signal",
    },
    {
        "id": "lst-loop",
        "name": "LST Loop Monitor",
        "chain": "ethereum",
        "apy": 6.9,
        "tvl": 24_800_000,
        "tvl_label": "$24.8M",
        "risk_score": 31,
        "capacity": "$24.8M",
        "protocol": "Lido + Curve",
        "auditors": ["Spearbit", "Consensys Diligence"],
        "depositors": 1284,
        "status": "Crowded trade",
        "revenue_model": "$349/mo desk plan",
    },
    {
        "id": "perps-funding",
        "name": "Perps Funding Sweep",
        "chain": "arbitrum",
        "apy": 14.7,
        "tvl": 3_700_000,
        "tvl_label": "$3.7M",
        "risk_score": 57,
        "capacity": "$3.7M",
        "protocol": "GMX v2",
        "auditors": ["Sherlock"],
        "depositors": 198,
        "status": "Active watchlist",
        "revenue_model": "2% success fee",
    },
    {
        "id": "treasury-rebalance",
        "name": "Treasury Rebalance Bot",
        "chain": "solana",
        "apy": 10.2,
        "tvl": 5_900_000,
        "tvl_label": "$5.9M",
        "risk_score": 44,
        "capacity": "$5.9M",
        "protocol": "Jupiter + Marinade",
        "auditors": ["OtterSec"],
        "depositors": 67,
        "status": "API gated",
        "revenue_model": "$799/mo enterprise",
    },
    {
        "id": "polygon-yield",
        "name": "Polygon Yield Optimizer",
        "chain": "polygon",
        "apy": 11.3,
        "tvl": 4_200_000,
        "tvl_label": "$4.2M",
        "risk_score": 38,
        "capacity": "$4.2M",
        "protocol": "Balancer",
        "auditors": ["Halborn"],
        "depositors": 523,
        "status": "Rebalancing",
        "revenue_model": "$199/mo pro signal",
    },
    {
        "id": "eth-restake",
        "name": "ETH Restake Sentinel",
        "chain": "ethereum",
        "apy": 5.8,
        "tvl": 31_200_000,
        "tvl_label": "$31.2M",
        "risk_score": 28,
        "capacity": "$31.2M",
        "protocol": "EigenLayer",
        "auditors": ["Sigma Prime", "OpenZeppelin"],
        "depositors": 2104,
        "status": "Stable inflow",
        "revenue_model": "$449/mo desk plan",
    },
]

VULN_TEMPLATES = [
    {
        "severity": "critical",
        "title": "Unchecked external call return value",
        "detail": "Low-level call result is not validated before state update.",
        "line": 142,
    },
    {
        "severity": "high",
        "title": "Centralized admin role",
        "detail": "Single EOA holds DEFAULT_ADMIN_ROLE without timelock.",
        "line": 58,
    },
    {
        "severity": "medium",
        "title": "Missing events on privileged functions",
        "detail": "Role grants and parameter updates emit no indexed events.",
        "line": 201,
    },
    {
        "severity": "low",
        "title": "Floating pragma",
        "detail": "Contract allows any compiler version >=0.8.0.",
    },
]

COMPILER_VERSIONS = [
    "v0.8.19+commit.7dd6d404",
    "v0.8.20+commit.a1b79de6",
    "v0.8.24+commit.e11b9ed9",
]
CONTRACT_NAMES = [
    "VaultStrategy",
    "TimelockController",
    "RewardDistributor",
    "LiquidityRouter",
    "AccessManager",
]


def hash_text(value: str) -> int:
    hash_value = 17
    for char in value:
        hash_value = (hash_value * 31 + ord(char)) % 1_000_003
    return hash_value


def clamp(value: float, minimum: float, maximum: float) -> float:
    return max(minimum, min(maximum, value))


class ScanRequest(BaseModel):
    address: str = Field(..., min_length=3)
    chain: ChainId = "base"
    mode: RiskMode = "balanced"


class ScanResponse(BaseModel):
    address: str
    chain: ChainId
    mode: RiskMode
    risk_score: int
    health_score: int
    portfolio_value: int
    active_positions: int
    wallet_age_days: int


class ContractScanRequest(BaseModel):
    address: str = Field(..., min_length=3)
    chain: ChainId = "ethereum"


class CompilerInfo(BaseModel):
    version: str
    optimization: bool
    runs: int
    evm_version: str


class Vulnerability(BaseModel):
    id: str
    severity: VulnSeverity
    title: str
    detail: str
    line: int | None = None


class ContractScanResponse(BaseModel):
    address: str
    chain: ChainId
    audit_score: int
    risk_grade: str
    compiler: CompilerInfo
    contract_name: str
    is_verified: bool
    proxy_detected: bool
    vulnerabilities: list[Vulnerability]
    scanned_at: str


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "ok",
        "version": "6.6.0",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.post("/v1/scan", response_model=ScanResponse)
def scan_wallet(payload: ScanRequest) -> ScanResponse:
    seed = hash_text(f"{payload.address}-{payload.chain}-{payload.mode}")
    base_risk = CHAIN_BASE_RISK[payload.chain]
    mode_delta = MODE_DELTA[payload.mode]
    risk_score = int(clamp(base_risk + mode_delta + (seed % 43) - 13, 12, 94))
    health_score = int(clamp(105 - risk_score + (seed % 9) - 4, 8, 99))

    return ScanResponse(
        address=payload.address,
        chain=payload.chain,
        mode=payload.mode,
        risk_score=risk_score,
        health_score=health_score,
        portfolio_value=18000 + (seed % 420000),
        active_positions=5 + (seed % 18),
        wallet_age_days=80 + (seed % 1320),
    )


@app.post("/v1/scan/contract", response_model=ContractScanResponse)
def scan_contract(payload: ContractScanRequest) -> ContractScanResponse:
    seed = hash_text(f"{payload.address}-{payload.chain}")
    audit_score = int(clamp(38 + (seed % 58) - (len(payload.address) % 7), 22, 96))
    risk_grade = (
        "A"
        if audit_score >= 85
        else "B"
        if audit_score >= 70
        else "C"
        if audit_score >= 55
        else "D"
        if audit_score >= 40
        else "F"
    )

    vuln_count = 1 if audit_score >= 80 else 2 if audit_score >= 60 else 3 if audit_score >= 45 else 4
    vulnerabilities = [
        Vulnerability(
            id=f"vuln-{index + 1}",
            severity=template["severity"],
            title=template["title"],
            detail=template["detail"],
            line=template.get("line"),
        )
        for index in range(vuln_count)
        for template in [VULN_TEMPLATES[(seed + index * 3) % len(VULN_TEMPLATES)]]
    ]

    return ContractScanResponse(
        address=payload.address,
        chain=payload.chain,
        audit_score=audit_score,
        risk_grade=risk_grade,
        compiler=CompilerInfo(
            version=COMPILER_VERSIONS[seed % len(COMPILER_VERSIONS)],
            optimization=seed % 3 != 0,
            runs=200 + (seed % 800),
            evm_version="paris" if seed % 2 == 0 else "shanghai",
        ),
        contract_name=CONTRACT_NAMES[seed % len(CONTRACT_NAMES)],
        is_verified=seed % 5 != 0,
        proxy_detected=seed % 4 == 0,
        vulnerabilities=vulnerabilities,
        scanned_at=datetime.now(timezone.utc).isoformat(),
    )


class BatchScanRequest(BaseModel):
    addresses: list[str] = Field(..., min_length=1, max_length=25)
    chain: ChainId = "ethereum"
    mode: RiskMode = "balanced"


SANCTION_LISTS = ["OFAC SDN", "EU Restrictive", "UN 1267"]
ENTITY_KINDS = ("wallet", "exchange", "mixer", "bridge", "treasury")


def screen_address(address: str) -> dict[str, Any]:
    seed = hash_text(address.strip().lower())
    status = "hit" if seed % 17 == 0 else "watch" if seed % 7 == 0 else "clear"
    return {
        "address": address,
        "status": status,
        "score": 92 if status == "hit" else 58 if status == "watch" else 8,
        "lists": [] if status == "clear" else [SANCTION_LISTS[seed % len(SANCTION_LISTS)]],
    }


def child_address(parent: str, hop: int, slot: int) -> str:
    hash_value = hash_text(f"{parent.strip().lower()}|{hop}|{slot}")
    body = ""
    for index in range(5):
        hash_value = (hash_value * 33 + hop * 17 + slot + index) % 1_000_003
        body += format(hash_value, "08x")
    return "0x" + body[:40]


def clamp_depth(depth: int) -> int:
    if depth < 1:
        return 1
    if depth > 3:
        return 3
    return depth


def short_address(address: str) -> str:
    return f"{address[:6]}…{address[-4:]}"


def trace_address(root: str, depth: int = 2) -> dict[str, Any]:
    normalized = root.strip()
    clamped = clamp_depth(depth)
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []
    seen: set[str] = {normalized.lower()}
    queue: deque[tuple[str, int]] = deque([(normalized, 0)])

    while queue:
        address, hop = queue.popleft()
        kind = ENTITY_KINDS[hash_text(address.lower()) % len(ENTITY_KINDS)]
        status = screen_address(address)["status"]
        nodes.append(
            {
                "address": address,
                "hop": hop,
                "kind": kind,
                "label": f"{kind} {short_address(address)}",
                "sanctions_status": status,
            }
        )
        if hop >= clamped:
            continue
        for slot in (0, 1):
            child = child_address(address, hop + 1, slot)
            if child.lower() in seen:
                continue
            seen.add(child.lower())
            edges.append(
                {
                    "from": address,
                    "to": child,
                    "amount_usd": 100 + (hash_text(f"{address}|{child}") % 9000),
                    "asset": "USDC",
                }
            )
            queue.append((child, hop + 1))

    root_status = nodes[0]["sanctions_status"] if nodes else "clear"
    if root_status == "hit":
        exposure = "direct"
    elif any(node["kind"] == "mixer" or node["sanctions_status"] == "hit" for node in nodes[1:]):
        exposure = "indirect"
    else:
        exposure = "none"

    graph = {
        "root": normalized,
        "depth": clamped,
        "exposure": exposure,
        "nodes": nodes,
        "edges": edges,
    }
    graph["exposure_path"] = shortest_exposure_path(graph)
    graph["exposure_usd"] = exposure_usd(graph)
    graph["trace_usd"] = trace_usd(graph)
    graph["exposure_share"] = exposure_share(graph)
    peak = max_edge(graph)
    graph["max_edge_usd"] = peak["amount_usd"]
    graph["max_edge_share"] = peak["share"]
    graph["max_edge_from"] = peak["from"]
    graph["max_edge_to"] = peak["to"]
    terminal = terminal_edge(graph)
    graph["terminal_usd"] = terminal["amount_usd"]
    graph["terminal_share"] = terminal["share"]
    graph["terminal_from"] = terminal["from"]
    graph["terminal_to"] = terminal["to"]
    return graph


def shortest_exposure_path(graph: dict[str, Any]) -> list[str]:
    """Addresses from the root to the nearest sanctions hit, or a later mixer."""

    nodes = graph.get("nodes") or []
    if not nodes:
        return []
    by_address = {node["address"].lower(): node for node in nodes}
    root = by_address.get(str(graph.get("root", "")).lower(), nodes[0])

    def is_stop(node: dict[str, Any], is_root: bool) -> bool:
        if is_root:
            return node["sanctions_status"] == "hit"
        return node["kind"] == "mixer" or node["sanctions_status"] == "hit"

    if is_stop(root, True):
        return [root["address"]]

    children: dict[str, list[str]] = {}
    for edge in graph.get("edges") or []:
        children.setdefault(str(edge["from"]).lower(), []).append(str(edge["to"]))

    queue: deque[list[dict[str, Any]]] = deque([[root]])
    seen = {root["address"].lower()}
    while queue:
        path = queue.popleft()
        tail = path[-1]
        for next_address in children.get(tail["address"].lower(), []):
            key = next_address.lower()
            if key in seen:
                continue
            seen.add(key)
            node = by_address.get(key)
            if node is None:
                continue
            next_path = [*path, node]
            if is_stop(node, False):
                return [item["address"] for item in next_path]
            queue.append(next_path)
    return []


def exposure_usd(graph: dict[str, Any]) -> int:
    """Sum edge amounts along the exposure path. A root-only hit is 0."""

    path = list(graph.get("exposure_path") or shortest_exposure_path(graph))
    if len(path) < 2:
        return 0
    amounts = {
        (str(edge["from"]).lower(), str(edge["to"]).lower()): int(edge.get("amount_usd") or 0)
        for edge in graph.get("edges") or []
    }
    total = 0
    for left, right in zip(path, path[1:]):
        total += amounts.get((str(left).lower(), str(right).lower()), 0)
    return total


def trace_usd(graph: dict[str, Any]) -> int:
    """Sum of every edge amount in the trace."""

    return sum(int(edge.get("amount_usd") or 0) for edge in graph.get("edges") or [])


def _share(part: int, total: int) -> float:
    """part / total to 4 decimals, half away from zero. Matches roundShare in JS."""

    if total <= 0 or part <= 0:
        return 0.0
    scaled = (part * 10000 + total // 2) // total
    return scaled / 10000


def exposure_share(graph: dict[str, Any]) -> float:
    """Exposure dollars over traced volume, 4 decimals. Zero when the path is root-only."""

    return _share(exposure_usd(graph), trace_usd(graph))


def max_edge(graph: dict[str, Any]) -> dict[str, Any]:
    """Largest edge. The first edge wins a tie. Zeros when the trace has no edges."""

    traced = trace_usd(graph)
    best: dict[str, Any] | None = None
    for edge in graph.get("edges") or []:
        amount = int(edge.get("amount_usd") or 0)
        if best is None or amount > int(best["amount_usd"]):
            best = {
                "amount_usd": amount,
                "from": str(edge.get("from") or ""),
                "to": str(edge.get("to") or ""),
            }
    if best is None:
        return {"amount_usd": 0, "share": 0.0, "from": "", "to": ""}
    best["share"] = _share(int(best["amount_usd"]), traced)
    return best


def terminal_edge(graph: dict[str, Any]) -> dict[str, Any]:
    """Last edge of the shortest exposure path. Share is of path dollars.

    A direct hit or an empty path is zero. A missing edge amount is 0.
    Lookup is case-insensitive; the returned addresses keep the edge's case.
    """

    path = list(graph.get("exposure_path") or shortest_exposure_path(graph))
    if len(path) < 2:
        return {"amount_usd": 0, "share": 0.0, "from": "", "to": ""}
    left = str(path[-2])
    right = str(path[-1])
    matched: dict[str, Any] | None = None
    for edge in graph.get("edges") or []:
        if str(edge.get("from") or "").lower() == left.lower() and str(edge.get("to") or "").lower() == right.lower():
            matched = edge
            break
    amount = int(matched.get("amount_usd") or 0) if matched else 0
    return {
        "amount_usd": amount,
        "share": _share(amount, exposure_usd(graph)),
        "from": str(matched.get("from") or "") if matched else left,
        "to": str(matched.get("to") or "") if matched else right,
    }


@app.post("/v1/scan/batch")
def scan_batch(payload: BatchScanRequest) -> dict[str, Any]:
    unique = []
    seen: set[str] = set()
    for address in payload.addresses:
        key = address.strip()
        if not key or key.lower() in seen:
            continue
        seen.add(key.lower())
        unique.append(key)

    results = [
        scan_wallet(ScanRequest(address=address, chain=payload.chain, mode=payload.mode))
        for address in unique
    ]
    average = round(sum(item.risk_score for item in results) / len(results)) if results else 0
    return {
        "count": len(results),
        "average_risk": average,
        "results": [item.model_dump() for item in results],
    }


@app.get("/v1/sanctions/{address}")
def sanctions_screen(address: str) -> dict[str, Any]:
    return screen_address(address)


class TraceRequest(BaseModel):
    address: str
    depth: int = 2


@app.post("/v1/trace")
def trace_wallet(payload: TraceRequest) -> dict[str, Any]:
    """Counterparty trace. Response fields are snake_case (`sanctions_status`, `amount_usd`)."""
    address = payload.address.strip()
    if not address:
        raise HTTPException(status_code=422, detail="address is required")
    return trace_address(address, payload.depth)


class TraceCompareRequest(BaseModel):
    left: str
    right: str
    depth: int = 2


def compare_traces(left: dict[str, Any], right: dict[str, Any]) -> dict[str, Any]:
    right_keys = {node["address"].lower() for node in right["nodes"]}
    left_keys = {node["address"].lower() for node in left["nodes"]}
    shared = [node["address"] for node in left["nodes"] if node["address"].lower() in right_keys]
    return {
        "shared": shared,
        "only_left": sum(1 for node in left["nodes"] if node["address"].lower() not in right_keys),
        "only_right": sum(1 for node in right["nodes"] if node["address"].lower() not in left_keys),
        "left": left,
        "right": right,
    }


@app.post("/v1/trace/compare")
def trace_compare(payload: TraceCompareRequest) -> dict[str, Any]:
    """Shared counterparties between two deterministic traces."""
    left = payload.left.strip()
    right = payload.right.strip()
    if not left or not right:
        raise HTTPException(status_code=422, detail="left and right addresses are required")
    return compare_traces(trace_address(left, payload.depth), trace_address(right, payload.depth))


@app.get("/v1/vaults")
def list_vaults() -> dict[str, Any]:
    total_tvl = sum(vault["tvl"] for vault in VAULTS)
    return {
        "vaults": VAULTS,
        "total_tvl": total_tvl,
        "count": len(VAULTS),
    }


@app.get("/v1/usage")
def usage_stats() -> dict[str, Any]:
    return {
        "period": "30d",
        "api_calls": 1240,
        "wallet_scans": 318,
        "contract_scans": 74,
        "alerts_sent": 56,
        "plan": "pro",
        "quota": {"api_calls": 1000, "scans": "unlimited"},
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/v1/alerts")
def list_alerts() -> dict[str, list[dict]]:
    return {
        "alerts": [
            {
                "id": "1",
                "severity": "watch",
                "chain": "base",
                "message": "Slippage exceeded 2.5% on swap route",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
            {
                "id": "2",
                "severity": "critical",
                "chain": "ethereum",
                "message": "Contract admin role transferred",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
            {
                "id": "3",
                "severity": "healthy",
                "chain": "arbitrum",
                "message": "Gas window efficient for batch execution",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            },
        ]
    }


@app.post("/v1/webhooks/receive")
async def receive_webhook(request: Request) -> dict[str, Any]:
    payload = await request.json()
    api_key = request.headers.get("X-API-Key", "none")
    logger.info(
        "Webhook received | api_key=%s | payload=%s",
        api_key[:12] + "..." if len(api_key) > 12 else api_key,
        payload,
    )
    return {
        "status": "received",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "event": payload.get("event", "unknown"),
        "logged": True,
    }