"""
LOOKit Campus Navigation Graph & Location Service.
1-to-1 port of src/features/navigation/services/graph.js,
locationService.js, and routingService.js, with Supabase DB integration.
"""

import os
import re
import json
import heapq
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Set, Tuple

from database import supabase
from services.geo_utils import (
    haversine,
    line_length,
    project_on_line,
    project_on_segment,
    bounds_center,
    polygon_centroid,
    point_in_polygon,
    distance_to_polygon,
    to_xy,
    to_lng_lat,
)
from services.step_builder import build_route_result, STAIRS_LENGTH_M

FLOORS = [1, 2, 3, 4, 5, 6]

# Tunables matching graph.js
NODE_TOL_M = 0.8
SNAP_TOL_M = 3.0
STAIR_ATTACH_MAX_M = 16.0
STAIR_MATCH_MAX_M = 8.0
ROOM_ATTACH_MAX_M = 60.0
MACRO_REDUNDANT_M = 4.5
GATE1_LANE_M = 22.0
# The one-way lanes start only AFTER the Parking 1 / Parking 2 turn-offs (they join 12.5-13.2 m from the gate),
# so both parking entrances and the stretch next to Gate 1 are two-way.
GATE1_LANE_MIN_M = 14.0

JAVIER_BUILDING = "Javier Building"
JAVIER_LOBBY_TAG = "node:JAVIER_LOBBY"
JAVIER_AREA = {JAVIER_BUILDING, "Gymnasium", "Garden"}
EMERGENCY_EXITS = ["Gate 1", "Gate 2"]

BUILDING_ALIASES = {"Canteen Wing": "Canteen"}
TYPE_RANK = {"building": 0, "gate": 0, "parking": 1, "room": 2}

GATE1_LANES = [
    {"re": re.compile(r"^Exit road", re.I), "flow": "in"},
    {"re": re.compile(r"^Entrance walkway", re.I), "flow": "out"},
]
LOBBY_LINE_RE = re.compile(r"^Lobby (column )?to courtyard ring", re.I)


def _norm(s: Optional[str]) -> str:
    cleaned = re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def _levenshtein(a: str, b: str, max_dist: int) -> int:
    if abs(len(a) - len(b)) > max_dist:
        return max_dist + 1
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i]
        row_min = i
        for j in range(1, len(b) + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            val = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
            cur.append(val)
            row_min = min(row_min, val)
        if row_min > max_dist:
            return max_dist + 1
        prev = cur
    return prev[len(b)]


def _lerp(a: List[float], b: List[float], t: float) -> List[float]:
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]


def _infer_building_from_name(name: Optional[str]) -> Optional[str]:
    n = (name or "").lower()
    if not n:
        return None
    if re.search(r"\bm\.?a\.?e\b", n):
        return "M.A.E Building"
    if re.search(r"\b(ced|pced)\b", n):
        return "CED Building"
    if re.search(r"\bcas\b", n):
        return "CAS Building"
    if re.search(r"\b(javier|bfmu)\b", n):
        return "Javier Building"
    if re.search(r"\bcanteen\b", n):
        return "Canteen"
    return None


def _is_pwd_ramp(edge: Dict[str, Any]) -> bool:
    name = (edge.get("name") or "").strip()
    if re.match(r"^PWD RAMP$", name, re.I):
        return False
    if edge.get("kind") == "ramp":
        return True
    return bool(re.search(r"\bramp\b", name, re.I))


def _is_ramp_name(name: Optional[str]) -> bool:
    return bool(re.match(r"^(PWD|PCED) ramp", name or "", re.I))


def _crossing(
    a1: List[float], a2: List[float], b1: List[float], b2: List[float]
) -> Optional[Dict[str, Any]]:
    p = to_xy(a1)
    r = [v - p[i] for i, v in enumerate(to_xy(a2))]
    q = to_xy(b1)
    s = [v - q[i] for i, v in enumerate(to_xy(b2))]
    den = r[0] * s[1] - r[1] * s[0]
    if abs(den) < 1e-9:
        return None
    t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den
    u = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den
    e = 0.02
    if t <= e or t >= 1.0 - e or u <= e or u >= 1.0 - e:
        return None
    return {
        "t": t,
        "u": u,
        "point": to_lng_lat([p[0] + t * r[0], p[1] + t * r[1]]),
    }


def _rise_line(
    struct: Dict[str, Any], kind: str, name: str, candidates: List[Dict[str, Any]]
) -> Dict[str, Any]:
    min_x, min_y, max_x, max_y = struct["bounds"]
    cx, cy = bounds_center(struct["bounds"])
    d = struct.get("direction")
    vertical = d in ("north", "south")
    low_at_min = d in ("north", "east")
    if vertical:
        edge = [
            [min_x, min_y if low_at_min else max_y],
            [max_x, min_y if low_at_min else max_y],
        ]
    else:
        edge = [
            [min_x if low_at_min else max_x, min_y],
            [min_x if low_at_min else max_x, max_y],
        ]

    best = None
    for l in candidates:
        if l.get("kind") == "door":
            continue
        for v in l["coords"]:
            r = project_on_line(v, edge)
            if r and r["distance"] <= 8.0 and (best is None or r["distance"] < best["score"]):
                best = {"score": r["distance"], "point": r["point"]}

    along = (
        (best["point"][0] if vertical else best["point"][1])
        if best
        else (cx if vertical else cy)
    )
    if vertical:
        a = [along, min_y if low_at_min else max_y]
        b = [along, max_y if low_at_min else min_y]
    else:
        a = [min_x if low_at_min else max_x, along]
        b = [max_x if low_at_min else min_x, along]

    # A walkway that joins the ramp 1-3 m before its high end (the building entrance) would otherwise leave a
    # dead stub: routes walked to the end of the ramp and back again. Trim the ramp to that junction.
    if kind == "ramp":
        total = haversine(a, b)
        best_t = None
        for l in candidates:
            if l.get("kind") == "door":
                continue
            for v in l["coords"]:
                r = project_on_line(v, [a, b])
                if not r or r["distance"] > 0.6:
                    continue
                t = haversine(a, r["point"]) / total if total else 0
                if 0.5 < t < 0.995 and (1 - t) * total <= 3.0 and (best_t is None or t > best_t[0]):
                    best_t = (t, r["point"])
        if best_t:
            b = [best_t[1][0], best_t[1][1]]

    return {
        "id": struct.get("id"),
        "name": name,
        "kind": kind,
        "zone": "entrance",
        "oneway": False,
        "building": struct.get("building"),
        "coords": [a, b],
        "snapTol": 8.0,
    }


def _planarize(lines: List[Dict[str, Any]]) -> Dict[str, Any]:
    items = []
    for l in lines:
        verts = [{"c": list(c), "node": False, "tag": None} for c in l["coords"]]
        if verts:
            verts[0]["node"] = True
            verts[-1]["node"] = True
            if l.get("tags", {}).get("start"):
                verts[0]["tag"] = l["tags"]["start"]
            if l.get("tags", {}).get("end"):
                verts[-1]["tag"] = l["tags"]["end"]
            if l.get("startTag"):
                verts[0]["tag"] = l["startTag"]
            for mark in l.get("marks") or []:
                for v in verts:
                    if v["c"] == mark["c"]:
                        v["node"] = True
                        v["tag"] = mark["tag"]
                        break
        items.append({**l, "verts": verts})

    inserts = []
    extensions = []

    # Mid-segment crossings
    for i in range(len(items)):
        for j in range(i + 1, len(items)):
            A = items[i]
            B = items[j]
            if A.get("kind") == "door" or B.get("kind") == "door":
                continue
            for k in range(len(A["coords"]) - 1):
                for m in range(len(B["coords"]) - 1):
                    hit = _crossing(
                        A["coords"][k],
                        A["coords"][k + 1],
                        B["coords"][m],
                        B["coords"][m + 1],
                    )
                    if not hit:
                        continue
                    inserts.append(
                        {
                            "B": A,
                            "ref": A["verts"][k],
                            "t": hit["t"],
                            "vert": {"c": hit["point"], "node": True, "tag": None},
                        }
                    )
                    inserts.append(
                        {
                            "B": B,
                            "ref": B["verts"][m],
                            "t": hit["u"],
                            "vert": {"c": hit["point"], "node": True, "tag": None},
                        }
                    )

    # T-junction dead-end snapping
    for A in items:
        for at_start in (True, False):
            e = A["verts"][0] if at_start else A["verts"][-1]
            special = (not A.get("snapStartOnly")) or at_start
            tol = (A.get("snapTol") if A.get("snapTol") is not None else SNAP_TOL_M) if special else SNAP_TOL_M
            flt = A.get("snapFilter") if special else None
            best = None
            for B in items:
                if B is A or B.get("kind") == "door" or (flt and not flt(B)):
                    continue
                r = project_on_line(e["c"], B["coords"])
                score = r["distance"] if r else float("inf")
                if r and r["distance"] <= tol and (best is None or score < best["score"]):
                    best = {"B": B, "r": r, "score": score}
            if not best:
                continue
            B = best["B"]
            r = best["r"]
            seg_idx = r["segmentIndex"]
            ref = next((v for v in B["verts"] if v["c"] == B["coords"][seg_idx]), None)
            ref_next = next((v for v in B["verts"] if v["c"] == B["coords"][seg_idx + 1]), None)
            snapped = next(
                (v for v in (ref, ref_next) if v and haversine(v["c"], r["point"]) <= NODE_TOL_M),
                None,
            )
            if snapped:
                snapped["node"] = True
                target = snapped
            else:
                target = {"c": r["point"], "node": True, "tag": None}
                if ref is not None:
                    inserts.append({"B": B, "ref": ref, "t": r["t"], "vert": target})
            if haversine(e["c"], target["c"]) > NODE_TOL_M:
                extensions.append({"A": A, "atStart": at_start, "vert": target})

    by_line: Dict[int, List[Dict[str, Any]]] = {}
    for ins in inserts:
        lid = id(ins["B"])
        by_line.setdefault(lid, []).append(ins)
    for lid, ins_list in by_line.items():
        ins_list.sort(key=lambda x: x["t"], reverse=True)
        B = ins_list[0]["B"]
        for item in ins_list:
            if item["ref"] in B["verts"]:
                idx = B["verts"].index(item["ref"])
                B["verts"].insert(idx + 1, item["vert"])

    for ext in extensions:
        copy_vert = {"c": list(ext["vert"]["c"]), "node": True, "tag": None}
        if ext["atStart"]:
            ext["A"]["verts"].insert(0, copy_vert)
        else:
            ext["A"]["verts"].append(copy_vert)

    node_verts = [v for l in items for v in l["verts"] if v["node"]]
    parent = list(range(len(node_verts)))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(i: int, j: int):
        ri, rj = find(i), find(j)
        if ri != rj:
            parent[ri] = rj

    grid: Dict[str, List[int]] = {}
    for i, v in enumerate(node_verts):
        cx = int(round(v["c"][0] / 0.00001))
        cy = int(round(v["c"][1] / 0.00001))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grid.get(f"{cx + dx}:{cy + dy}", []):
                    if haversine(node_verts[j]["c"], v["c"]) <= NODE_TOL_M:
                        union(i, j)
        key = f"{cx}:{cy}"
        grid.setdefault(key, []).append(i)

    named: Dict[str, int] = {}
    for i, v in enumerate(node_verts):
        tag = v.get("tag")
        if tag and tag.startswith("node:"):
            if tag in named:
                union(i, named[tag])
            else:
                named[tag] = i

    cluster_ids: Dict[int, int] = {}
    nodes: List[Dict[str, Any]] = []
    for i, v in enumerate(node_verts):
        root = find(i)
        if root not in cluster_ids:
            cluster_ids[root] = len(nodes)
            nodes.append({"coord": v["c"]})
        v["nodeIdx"] = cluster_ids[root]

    tag_node: Dict[str, int] = {}
    for v in node_verts:
        if v.get("tag") and v["tag"] not in tag_node:
            tag_node[v["tag"]] = v["nodeIdx"]

    edges: List[Dict[str, Any]] = []
    for l in items:
        start = 0
        for i in range(1, len(l["verts"])):
            if not l["verts"][i]["node"]:
                continue
            a = l["verts"][start]
            b = l["verts"][i]
            coords = [v["c"] for v in l["verts"][start : i + 1]]
            length = line_length(coords)
            if a["nodeIdx"] != b["nodeIdx"] or length > 0.5:
                edges.append(
                    {
                        "lineId": l.get("id"),
                        "name": l.get("name"),
                        "kind": l.get("kind", "walk"),
                        "zone": l.get("zone", "indoor"),
                        "oneway": bool(l.get("oneway", False)),
                        "building": l.get("building"),
                        "spur": bool(l.get("spur", False)),
                        "stairName": l.get("stairName"),
                        "a": a["nodeIdx"],
                        "b": b["nodeIdx"],
                        "coords": coords,
                        "len": length,
                    }
                )
            start = i

    return {"nodes": nodes, "edges": edges, "tagNode": tag_node}


def assign_room_ids(raw: Dict[str, Any]) -> Dict[int, str]:
    ids: Dict[int, str] = {}
    taken: Set[str] = set()
    for floor in FLOORS:
        rooms = (raw.get("floors", {}).get(floor, {}) or {}).get("rooms", {}) or {}
        for f in rooms.get("features", []):
            props = f.get("properties") or {}
            base = f"{props.get('code') or props.get('name') or 'room'}@F{floor}"
            room_id = base
            n = 2
            while room_id in taken:
                room_id = f"{base}#{n}"
                n += 1
            taken.add(room_id)
            ids[id(f)] = room_id
    return ids


def anchor_entries(anchors: Optional[Dict[str, Any]]) -> List[Any]:
    """[(key, entry)] from macro/location_anchors.json; key matches the location id (building:NAME / parking:NAME)."""
    out = []
    for group, prefix in (("buildings", "building"), ("parking", "parking")):
        for name, entry in ((anchors or {}).get(group) or {}).items():
            out.append((f"{prefix}:{name}", {**entry, "name": name}))
    return out


def apply_route_preferences(edges: List[Dict[str, Any]], prefs: Optional[Dict[str, Any]]) -> int:
    """Marks 'discouraged' walkways (macro/route_preferences.json) with a cost factor. Returns how many edges."""
    n = 0
    for rule in (prefs or {}).get("discouraged", []) or []:
        names = [str(x).lower() for x in rule.get("names", [])]
        box = rule.get("box")
        factor = float(rule.get("factor", 1))
        for e in edges:
            nm = (e.get("name") or "").lower()
            if not any(x in nm for x in names):
                continue
            if box:
                co = e.get("coords") or []
                if not co:
                    continue
                mx, my = (co[0][0] + co[-1][0]) / 2, (co[0][1] + co[-1][1]) / 2
                if not (box[0] <= mx <= box[2] and box[1] <= my <= box[3]):
                    continue
            if factor > (e.get("costFactor") or 1):
                e["costFactor"] = factor
                n += 1
    return n


def load_raw_geojson(data_dir: Path) -> Dict[str, Any]:
    """Reads all static GeoJSON files from the frontend public/data directory."""
    def read_json(rel_path: str) -> Optional[Dict[str, Any]]:
        full = data_dir / rel_path
        if not full.exists():
            return None
        with open(full, "r", encoding="utf-8") as fp:
            return json.load(fp)

    campus = read_json("macro/rtu_pasig_campus.geojson") or {"features": []}
    site = read_json("macro/site_features.geojson") or {"features": []}
    macro_paths = read_json("macro/paths.geojson") or {"features": []}

    floors: Dict[int, Dict[str, Any]] = {}
    for n in FLOORS:
        floors[n] = {
            "rooms": read_json(f"floor{n}/buildings_f{n}.geojson"),
            "paths": read_json(f"floor{n}/paths_f{n}.geojson"),
            "structures": read_json(f"floor{n}/structures_f{n}.json"),
        }
    prefs = read_json("macro/route_preferences.json") or {}
    anchors = read_json("macro/location_anchors.json") or {}
    return {"campus": campus, "site": site, "macroPaths": macro_paths, "floors": floors, "prefs": prefs, "anchors": anchors}


def build_graph_from_raw(raw: Dict[str, Any]) -> Dict[str, Any]:
    """Builds the planar multi-floor routing graph and location index from raw GeoJSON."""
    nodes: List[Dict[str, Any]] = []
    edges: List[Dict[str, Any]] = []
    tags: Dict[str, int] = {}
    room_ids = assign_room_ids(raw)

    def add_planar(floor: int, lines: List[Dict[str, Any]]):
        res = _planarize(lines)
        base_idx = len(nodes)
        for n in res["nodes"]:
            nodes.append({"id": len(nodes), "floor": floor, "coord": n["coord"]})
        for e in res["edges"]:
            edges.append(
                {
                    **e,
                    "id": len(edges),
                    "floor": floor,
                    "floorTo": floor,
                    "a": e["a"] + base_idx,
                    "b": e["b"] + base_idx,
                }
            )
        for tag, idx in res["tagNode"].items():
            if tag not in tags:
                tags[tag] = idx + base_idx

    macro_features = (raw.get("macroPaths") or {}).get("features", [])
    macro_lines = []
    for f in macro_features:
        p = f.get("properties") or {}
        t_dict = (
            {"start": f"node:{p['from']}", "end": f"node:{p['to']}"}
            if p.get("from")
            else {}
        )
        macro_lines.append(
            {
                "id": p.get("id"),
                "name": p.get("name"),
                "kind": "walk",
                "zone": "outdoor",
                "oneway": False,
                "coords": [[c[0], c[1]] for c in f["geometry"]["coordinates"]],
                "tags": t_dict,
            }
        )

    site_features = (raw.get("site") or {}).get("features", [])
    campus_features = (raw.get("campus") or {}).get("features", [])

    gate1_geom = next(
        (f["geometry"] for f in site_features if (f.get("properties") or {}).get("name") == "Gate 1"),
        None,
    )
    javier_geom = next(
        (f["geometry"] for f in campus_features if (f.get("properties") or {}).get("name") == JAVIER_BUILDING),
        None,
    )

    for floor in FLOORS:
        fd = (raw.get("floors") or {}).get(floor) or {}
        if not fd.get("paths") and floor != 1:
            continue

        own_lines = []
        for i, f in enumerate((fd.get("paths") or {}).get("features", [])):
            p = f.get("properties") or {}
            name = p.get("name") or f"Floor {floor} path"
            ramp = _is_ramp_name(name)
            is_conn = bool(re.match(r"^Connector", name, re.I))
            is_spur = bool(re.search(r"(Access|Entrance) — ", name))
            own_lines.append(
                {
                    "id": p.get("id") or f"f{floor}_path_{i}",
                    "name": name,
                    "kind": "ramp" if ramp else "walk",
                    "zone": "outdoor" if (floor == 1 and not re.search(r"corridor", name, re.I) and not ramp) else "indoor",
                    "oneway": False,
                    "building": p.get("building"),
                    "spur": is_spur,
                    "coords": [[c[0], c[1]] for c in f["geometry"]["coordinates"]],
                    "snapTol": 10.0 if (is_conn or is_spur) else None,
                    "snapFilter": (
                        (lambda t: t.get("kind") == "ramp" or bool(re.search(r"corridor", t.get("name") or "", re.I)))
                        if is_conn
                        else None
                    ),
                    "snapStartOnly": is_conn,
                }
            )

        # A connector drawn in pieces (Connector 2 = part 1 + part 2) must not "snap" the start of part 2 to a
        # far ramp/corridor: that created a diagonal shortcut across obstacles (stone blocks).
        for l in own_lines:
            if l.get("snapStartOnly") and l.get("snapTol"):
                start = l["coords"][0]
                for o in own_lines:
                    if o is l:
                        continue
                    if any(haversine(start, oc) <= 0.8 for oc in (o["coords"][0], o["coords"][-1])):
                        l["snapTol"] = None
                        break

        # Drop redundant macro lines on floor 1
        combined = list(own_lines)
        if floor == 1:
            ground = [l for l in own_lines if l.get("kind") != "door"]
            for m in macro_lines:
                if re.match(r"^Gate \d", m.get("name") or "", re.I):
                    combined.append(m)
                    continue
                keep = False
                for idx_c in range(len(m["coords"]) - 1):
                    for k in range(9):
                        pt = _lerp(m["coords"][idx_c], m["coords"][idx_c + 1], k / 8.0)
                        if not any(
                            (project_on_line(pt, g["coords"]) or {"distance": 999})["distance"] <= MACRO_REDUNDANT_M
                            for g in ground
                        ):
                            keep = True
                            break
                    if keep:
                        break
                if keep:
                    combined.append(m)

        # Dedupe lines
        base: List[Dict[str, Any]] = []
        for l in combined:
            is_dup = False
            for k in base:
                if len(k["coords"]) == len(l["coords"]):
                    fwd = all(haversine(c, l["coords"][i]) < 0.5 for i, c in enumerate(k["coords"]))
                    rev = all(
                        haversine(c, l["coords"][len(l["coords"]) - 1 - i]) < 0.5
                        for i, c in enumerate(k["coords"])
                    )
                    if fwd or rev:
                        is_dup = True
                        break
            if not is_dup:
                base.append(l)

        # Apply Gate 1 lanes and Javier Lobby mark on floor 1
        if floor == 1:
            if gate1_geom:
                new_base = []
                for idx, l in enumerate(base):
                    rule = next((r for r in GATE1_LANES if r["re"].search(l.get("name") or "")), None)
                    if not rule:
                        new_base.append({**l, "oneway": False})
                        continue
                    parts = []
                    cur = [l["coords"][0]]
                    for i_c in range(1, len(l["coords"])):
                        p_pt = l["coords"][i_c - 1]
                        q_pt = l["coords"][i_c]
                        dp = distance_to_polygon(p_pt, gate1_geom)
                        dq = distance_to_polygon(q_pt, gate1_geom)
                        for limit in sorted((GATE1_LANE_MIN_M, GATE1_LANE_M), key=lambda v: (v - dp) / ((dq - dp) or 1e-9)):
                            if (dp <= limit) != (dq <= limit):
                                cut = _lerp(p_pt, q_pt, (limit - dp) / (dq - dp))
                                cur.append(cut)
                                parts.append(cur)
                                cur = [cut]
                        cur.append(q_pt)
                    parts.append(cur)
                    for k_idx, coords_part in enumerate(parts):
                        ds = [distance_to_polygon(c, gate1_geom) for c in coords_part]
                        near = max(ds) <= GATE1_LANE_M + 0.01 and min(ds) >= GATE1_LANE_MIN_M - 0.01
                        part_id = f"{l['id']}_p{k_idx}" if len(parts) > 1 else l["id"]
                        if not near:
                            new_base.append({**l, "id": part_id, "coords": coords_part, "oneway": False})
                        else:
                            towards_gate = ds[0] > ds[-1]
                            want_towards = rule["flow"] == "in"
                            oriented = coords_part if (towards_gate == want_towards) else list(reversed(coords_part))
                            new_base.append({**l, "id": part_id, "coords": oriented, "oneway": True, "order": idx})
                base = new_base

            if javier_geom:
                for l in base:
                    if not LOBBY_LINE_RE.search(l.get("name") or ""):
                        continue
                    first_pt = None
                    last_pt = None
                    for i_c in range(len(l["coords"]) - 1):
                        a_pt = l["coords"][i_c]
                        b_pt = l["coords"][i_c + 1]
                        steps_n = max(1, int(round(haversine(a_pt, b_pt) / 0.25)))
                        for k_s in range(steps_n + 1):
                            pt = _lerp(a_pt, b_pt, k_s / float(steps_n))
                            if point_in_polygon(pt, javier_geom):
                                if first_pt is None:
                                    first_pt = pt
                                last_pt = pt
                    if first_pt and last_pt:
                        mid = _lerp(first_pt, last_pt, 0.5)
                        r = project_on_line(mid, l["coords"])
                        if r:
                            seg_i = r["segmentIndex"]
                            l["coords"] = [*l["coords"][: seg_i + 1], mid, *l["coords"][seg_i + 1 :]]
                            l["marks"] = [{"c": mid, "tag": JAVIER_LOBBY_TAG}]

        extra: List[Dict[str, Any]] = []
        structs = fd.get("structures") or []

        def nearest_on_lines(point: List[float], pool: List[Dict[str, Any]], flt: Optional[Callable] = None):
            best_hit = None
            for line_item in pool:
                if flt and not flt(line_item):
                    continue
                r = project_on_line(point, line_item["coords"])
                if r and (best_hit is None or r["distance"] < best_hit["score"]):
                    best_hit = {**r, "score": r["distance"]}
            return best_hit

        if floor == 1:
            for s in structs:
                if s.get("type") == "stairs" and s.get("layout") == "single":
                    extra.append(_rise_line(s, "entrance-stairs", s.get("full_name") or s.get("name"), base))
                elif s.get("type") == "ramp":
                    c = bounds_center(s["bounds"])
                    cov = nearest_on_lines(c, base, lambda l: l.get("kind") == "ramp")
                    if not cov or cov["distance"] > 6.0:
                        extra.append(_rise_line(s, "ramp", s.get("label") or s.get("name"), base))

        for s in structs:
            if not re.match(r"^stairs", s.get("type") or "") or s.get("layout") == "single":
                continue
            c = bounds_center(s["bounds"])
            hit = nearest_on_lines(c, [*base, *extra], lambda l: l.get("kind") != "entrance-stairs")
            if not hit or hit["distance"] > STAIR_ATTACH_MAX_M:
                continue
            extra.append(
                {
                    "id": f"landing_{s['id']}",
                    "name": s.get("name"),
                    "stairName": s.get("name"),
                    "kind": "landing",
                    "zone": "indoor",
                    "oneway": False,
                    "building": s.get("building"),
                    "coords": [c, hit["point"]],
                    "startTag": f"stair:{floor}:{s['id']}",
                    "snapTol": 0.5,
                }
            )

        for f in (fd.get("rooms") or {}).get("features", []):
            props = f.get("properties") or {}
            c = polygon_centroid(f["geometry"])
            same = [l for l in base if l.get("building") and l.get("building") == props.get("building")]
            pool = same if same else [l for l in base if l.get("zone") != "outdoor" or floor == 1]
            # An explicitly drawn door ("f<floor>_door_<code>_<n>" path) always wins over the
            # nearest-corridor guess, so rooms are entered through the door that was drawn for them.
            room_code = props.get("code")
            explicit_doors = [
                l for l in base
                if room_code
                and str(l.get("id") or "").startswith(f"f{floor}_door_{room_code}_")
            ]
            any_hit = nearest_on_lines(c, [*pool, *[l for l in extra if l.get("kind") == "ramp"]])
            hit = nearest_on_lines(c, explicit_doors) if explicit_doors else None
            # ...but not when the drawn door is much farther than the nearest corridor (PCED walked out its
            # east door and back again): then the nearest corridor wins.
            if hit and any_hit and hit["distance"] > any_hit["distance"] + 3.0:
                hit = any_hit
            if not hit:
                hit = any_hit
            if not hit or hit["distance"] > ROOM_ATTACH_MAX_M:
                continue
            rid = room_ids[id(f)]
            extra.append(
                {
                    "id": f"door_{rid}",
                    "name": props.get("name") or props.get("code"),
                    "kind": "door",
                    "zone": "indoor",
                    "oneway": False,
                    "building": props.get("building"),
                    "coords": [c, hit["point"]],
                    "startTag": f"room:{rid}",
                    "snapTol": 0.5,
                }
            )

        if floor == 1:
            anchor_pool = [l for l in base if l.get("kind") != "entrance-stairs"]
            for a_key, a_entry in anchor_entries(raw.get("anchors")):
                if a_entry.get("mode") != "link":
                    continue
                a_pt = a_entry["point"]
                a_hits = []
                for target in a_entry.get("links") or []:
                    h = nearest_on_lines(target, anchor_pool)
                    if h:
                        a_hits.append(h)
                if not a_hits:
                    h = nearest_on_lines(a_pt, anchor_pool)
                    if h:
                        a_hits.append(h)
                for n_hit, h in enumerate(a_hits):
                    extra.append(
                        {
                            "id": f"anchor_{a_key}_{n_hit}",
                            "name": a_entry["name"],
                            "kind": "door",
                            "zone": "outdoor" if a_key.startswith("parking") else "indoor",
                            "oneway": False,
                            "building": None,
                            "coords": [a_pt, h["point"]],
                            "startTag": f"anchor:{a_key}",
                            "snapTol": 0.5,
                        }
                    )

        add_planar(floor, [*base, *extra])

    # Vertical stair links across consecutive floors
    for floor in FLOORS:
        lower = [
            s
            for s in ((raw.get("floors", {}).get(floor) or {}).get("structures") or [])
            if s.get("type") == "stairs" and s.get("layout") != "single"
        ]
        upper = [
            s
            for s in ((raw.get("floors", {}).get(floor + 1) or {}).get("structures") or [])
            if re.match(r"^stairs", s.get("type") or "") and s.get("layout") != "single"
        ]
        for s in lower:
            c = bounds_center(s["bounds"])
            best_u = None
            for u in upper:
                d = haversine(c, bounds_center(u["bounds"]))
                if d <= STAIR_MATCH_MAX_M and (best_u is None or d < best_u["d"]):
                    best_u = {"u": u, "d": d}
            if not best_u:
                continue
            a_idx = tags.get(f"stair:{floor}:{s['id']}")
            b_idx = tags.get(f"stair:{floor + 1}:{best_u['u']['id']}")
            if a_idx is None or b_idx is None:
                continue
            edges.append(
                {
                    "id": len(edges),
                    "lineId": f"stairs_{s['id']}_{best_u['u']['id']}",
                    "name": s.get("full_name") or s.get("name"),
                    "stairName": s.get("name"),
                    "kind": "stairs",
                    "zone": "indoor",
                    "oneway": False,
                    "building": s.get("building"),
                    "a": a_idx,
                    "b": b_idx,
                    "floor": floor,
                    "floorTo": floor + 1,
                    "coords": [nodes[a_idx]["coord"]],
                    "coordsTo": [nodes[b_idx]["coord"]],
                    "len": STAIRS_LENGTH_M,
                }
            )

    # Pins for buildings / parking lots (macro/location_anchors.json)
    anchor_pos: Dict[str, List[float]] = {}
    for a_key, a_entry in anchor_entries(raw.get("anchors")):
        if a_entry.get("mode") == "link":
            if tags.get(f"anchor:{a_key}") is not None:
                anchor_pos[a_key] = list(a_entry["point"])
            continue
        best_n = None
        for n_i, n_v in enumerate(nodes):
            if n_v["floor"] == 1:
                dd = haversine(n_v["coord"], a_entry["point"])
                if dd <= 6.0 and (best_n is None or dd < best_n[0]):
                    best_n = (dd, n_i)
        if best_n:
            tags[f"anchor:{a_key}"] = best_n[1]
            anchor_pos[a_key] = list(nodes[best_n[1]]["coord"])

    # Build searchable locations index matching locationService.js
    locations: List[Dict[str, Any]] = []

    def building_for(b_name: Optional[str], coord: List[float]) -> Optional[str]:
        if b_name and b_name in BUILDING_ALIASES:
            return BUILDING_ALIASES[b_name]
        hit = next(
            (
                f["properties"]["name"]
                for f in campus_features
                if f.get("properties", {}).get("category") == "building"
                and f.get("properties", {}).get("name") == b_name
            ),
            None,
        )
        if hit:
            return hit
        inside = next(
            (
                f["properties"]["name"]
                for f in campus_features
                if f.get("properties", {}).get("category") != "outdoor_structure"
                and point_in_polygon(coord, f.get("geometry"))
            ),
            None,
        )
        return inside or b_name or None

    for f in campus_features:
        p = f.get("properties") or {}
        locations.append(
            {
                "id": f"building:{p['name']}",
                "name": p.get("label") or p["name"],
                "fullName": p["name"],
                "type": "building",
                "building": p["name"],
                "floor": None,
                "floors": p.get("floors") or 0,
                "coordinates": anchor_pos.get(f"building:{p['name']}") or polygon_centroid(f["geometry"]),
                "geometry": f["geometry"],
                "keywords": _norm(f"{p['name']} {p.get('label') or ''} {p.get('amenity') or ''} {p.get('category') or ''}"),
            }
        )

    for f in site_features:
        p = f.get("properties") or {}
        is_gate = p.get("category") == "gate"
        locations.append(
            {
                "id": f"{'gate' if is_gate else 'parking'}:{p['name']}",
                "name": p["name"],
                "fullName": p["name"],
                "type": "gate" if is_gate else "parking",
                "building": None,
                "floor": 1,
                "coordinates": (None if is_gate else anchor_pos.get(f"parking:{p['name']}")) or polygon_centroid(f["geometry"]),
                "geometry": f["geometry"],
                "keywords": _norm(f"{p['name']} {'gate entrance exit' if is_gate else 'parking lot'}"),
            }
        )

    # Gate 1 exit is a distinct search destination, without duplicating the map gate.
    for f in site_features:
        p = f.get("properties") or {}
        if p.get("name") == "Gate 1" and p.get("exit_geometry"):
            geometry = p["exit_geometry"]
            locations.append({"id": "gate:Gate 1 Exit", "name": "Gate 1 Exit",
                              "fullName": "Gate 1 Exit", "type": "gate", "building": None,
                              "floor": 1, "coordinates": polygon_centroid(geometry),
                              "geometry": geometry, "keywords": "gate 1 exit outbound"})

    for floor in FLOORS:
        rooms = ((raw.get("floors") or {}).get(floor) or {}).get("rooms") or {}
        for f in rooms.get("features", []):
            p = f.get("properties") or {}
            coords = polygon_centroid(f["geometry"])
            rid = room_ids[id(f)]
            locations.append(
                {
                    "id": rid,
                    "name": p.get("name") or p.get("label") or p.get("code"),
                    "fullName": p.get("full_name") or p.get("description") or p.get("name"),
                    "type": "room",
                    "building": building_for(p.get("building"), coords),
                    "floor": floor,
                    "category": p.get("category"),
                    "code": p.get("code"),
                    "coordinates": coords,
                    "keywords": _norm(
                        f"{p.get('code') or ''} {p.get('label') or ''} {p.get('acronym') or ''} {p.get('category') or ''} {p.get('building') or ''}"
                    ),
                }
            )

    apply_route_preferences(edges, raw.get("prefs"))

    adj: List[List[Dict[str, Any]]] = [[] for _ in nodes]
    for e in edges:
        adj[e["a"]].append({"edge": e, "to": e["b"], "forward": True})
        if not e.get("oneway"):
            adj[e["b"]].append({"edge": e, "to": e["a"], "forward": False})

    return {
        "nodes": nodes,
        "edges": edges,
        "adj": adj,
        "tags": tags,
        "locations": locations,
        "campusFeatures": campus_features,
        "siteFeatures": site_features,
    }


class CampusGraphService:
    """Singleton-style routing and location service backed by Supabase + GeoJSON."""

    def __init__(self):
        self.nodes: List[Dict[str, Any]] = []
        self.edges: List[Dict[str, Any]] = []
        self.adj: List[List[Dict[str, Any]]] = []
        self.tags: Dict[str, int] = {}
        self.locations: List[Dict[str, Any]] = []
        self.locations_by_id: Dict[str, Dict[str, Any]] = {}
        self.campus_features: List[Dict[str, Any]] = []
        self.site_features: List[Dict[str, Any]] = []
        self.building_geometry: Dict[str, Dict[str, Any]] = {}
        self._loaded = False

    def _find_geojson_dir(self) -> Optional[Path]:
        env_dir = os.getenv("FRONTEND_DATA_DIR")
        workspace_root = Path(__file__).resolve().parent.parent.parent
        candidates = [
            Path(env_dir) if env_dir else None,
            workspace_root / "lookit-frontend" / "public" / "data",
            workspace_root / "public" / "data",
            Path(__file__).resolve().parent.parent / "data",
        ]
        for c in candidates:
            if c and (c / "macro" / "rtu_pasig_campus.geojson").exists():
                return c
        return None

    def _fetch_all_rows(self, table_name: str, page_size: int = 1000) -> List[Dict[str, Any]]:
        """Bypasses PostgREST 1000-row limit by paginating through the table."""
        all_rows = []
        offset = 0
        while True:
            res = supabase.table(table_name).select("*").range(offset, offset + page_size - 1).execute()
            data = res.data or []
            all_rows.extend(data)
            if len(data) < page_size:
                break
            offset += page_size
        return all_rows

    def _load_calibrated_12g2(self, verified_active_graph=None) -> Dict[str, Any]:
        """Explicit, pinned integration preview. Never falls back to the old map or database."""
        from hashlib import sha256
        root = Path(__file__).resolve().parent.parent
        path = root / "integration-12g2" / "graph.json"
        data = path.read_bytes()
        if sha256(data).hexdigest() != "75826f94b4640554b4c693a3572dda79188bf825219369319053b668100bd918":
            raise RuntimeError("12G.2 graph checksum mismatch")
        for rel, expected in {'data/macro/rtu_pasig_campus.geojson': '2d00732cbf460aae4aca6f895ef8dfe8c1ad18ba41a0965515e733d0157ecb70', 'data/macro/site_features.geojson': 'f4662b8fd3a6f16d2e74b5e68df8c2a54961dcbcab6ad78322e76d85395eeb10', 'data/macro/paths.geojson': '98230a3850a5938ce53453c7f82212231558b308a1966245e87bbf3924743a55', 'data/macro/route_preferences.json': '75b79d970645bdba017f178f0ebc1f2606f33259199f4333dcea7a4aad535a69', 'data/macro/location_anchors.json': 'e3b05650bb1f4ffe181710aa2cf8447422573098309a8c5b2a4e873cb35952b5', 'data/floor1/buildings_f1.geojson': 'b2b798915b7967ca1ebb3e7c0f1a191af70c1eb46cb9a448aec7c8a8f1c8d67e', 'data/floor1/paths_f1.geojson': '52979ba80b8dd77e62dbc779ec05b2551cc0eec337f146b3512dad971f01fe18', 'data/floor1/structures_f1.json': '4e06ac0f3aebba78a1d77113d26a37ffd08e2c58bdb8105d6bf547ac9147ef50', 'data/floor2/buildings_f2.geojson': '8ec70c0de1a187b68907757184e6c5e9524a83044dc172cd2e3d31856c41003f', 'data/floor2/paths_f2.geojson': 'cc4ee006a138619aef54bb4c510e00a3b6eeb8ced570709f2802a45d438d0aaa', 'data/floor2/structures_f2.json': '8cfe7bc0892300f3ff47397207a3368122669217d7e23431b9c24da1a1e31d02', 'data/floor3/buildings_f3.geojson': 'bc6bdd6855441a9b6db028ad03797913e9461de244cf2698b9aa55d058cf5a56', 'data/floor3/paths_f3.geojson': '226d13948a5128c72e7975955e17a52bd5097757c098bef67c7caccc2116e10a', 'data/floor3/structures_f3.json': 'fd45b3fe6e778c63e7e9183c100872aece26a03b708d199774aa9799e9fcfa1f', 'data/floor4/buildings_f4.geojson': '785f082ba0a495703bd1d1a503c2e36d6d80e7cbab35f91851575af1961ed1b3', 'data/floor4/paths_f4.geojson': '7b84d3a06f37397a9c9cb52f8696ead55ceb8c02d97c5df63f4ff7841187cdf3', 'data/floor4/structures_f4.json': '43f35dc822b4cf325fcc0c600968f2400bc54ea90a8a57ca2dd08d27abed97cc', 'data/floor5/buildings_f5.geojson': '74ef2722b9874ff7daaf68c9da6db652dab4959da2b30cc73d927b1f9a4477ab', 'data/floor5/paths_f5.geojson': 'f3d1d21f48722a81f1cbb563dfe7a14b1dfdf6fc3b3b004da30aa0dcb282cf34', 'data/floor5/structures_f5.json': 'b3a82f02c2e283f6e8b2e6f9b34f8870ee46e812ce16eb766bfe2661db77f53e', 'data/floor6/buildings_f6.geojson': '2870c58c7d3e2ac1fb8014a22d1e9de115d7128d8ac53031e6da7b741ff11203', 'data/floor6/paths_f6.geojson': '89ac4c595a70a06ccb2378a41792aca68a1343133773073dffa0f2f17e6a7c4e', 'data/floor6/structures_f6.json': '1be2b66c4e3a770de2578f69c4b437646491d334eb508e5aedc1101c82f87cd6', 'data/floor1/calibrated_treads_f1.geojson': '493bbbd66861830df5f4f6d0b435a3762e95356012a3942bb68c5dcb294490dd', 'data/floor2/calibrated_treads_f2.geojson': 'cd48bab29f627b899faf37cb7a07c78dd092b9b50c454e6fe77fa4fac1ab1ac9', 'data/floor3/calibrated_treads_f3.geojson': '303eb60fb809b50cd87ce30853c2c6402f07cc60252a0a694897cb6f1e1a61c7', 'data/floor4/calibrated_treads_f4.geojson': '9819cf501f606b652035d9bb400fa4b12632cffbe200fe448522fbaa1bacd653', 'data/floor5/calibrated_treads_f5.geojson': 'f7cdae8e725b210aa05f86640d7fa635c0ac3fdc4cb193a95e310710cf28e9a0', 'data/floor6/calibrated_treads_f6.geojson': 'd2631b3deb8bb84c2bee13c1654daefc08d9c3929ce27ab8dd62651438cc2b53', 'data/macro/approved_direction_arrows.geojson': 'bb2e78cb5c4215e462175967cce65995fdbbd4565e591a36b6f554a7a04b3fe2'}.items():
            if sha256((root / "integration-12g1" / rel).read_bytes()).hexdigest() != expected:
                raise RuntimeError(f"12G.2 staged data mismatch: {rel}")
        graph = json.loads(data)
        if graph.get("version") != "12G.2":
            raise RuntimeError("Wrong routing snapshot version")
        # 12G.4.5C.4: local corrected preview; original graph and DB snapshot remain pinned.
        corrected = (root / "integration-12g2/graph-map-cleanup-v7.json").read_bytes()
        if sha256(corrected).hexdigest() != "413f06472103d2a13cf515b30ed98deafaee8adad82c7fd67e64032d854c411d":
            raise RuntimeError("ICS corrected preview checksum mismatch")
        graph = json.loads(corrected)
        if verified_active_graph is not None:
            if verified_active_graph != graph:
                raise RuntimeError("Active snapshot differs from pinned V7 graph")
            graph = verified_active_graph
        self.nodes, self.edges, self.tags = graph["nodes"], graph["edges"], graph["tags"]
        self.locations = graph["locations"]
        self.campus_features, self.site_features = graph["campusFeatures"], graph["siteFeatures"]
        self.adj = [[] for _ in self.nodes]
        for e in self.edges:
            self.adj[e["a"]].append({"edge": e, "to": e["b"], "forward": True})
            if not e.get("oneway"):
                self.adj[e["b"]].append({"edge": e, "to": e["a"], "forward": False})
        self.locations_by_id = {str(l["id"]): l for l in self.locations}
        self.building_geometry = {f["properties"]["name"]: f["geometry"] for f in self.campus_features if f.get("properties", {}).get("name") and f.get("geometry")}
        self._calibrated_12g2 = True
        self._alternatives_geojson_ready = True
        self._loaded = True
        mode = "verified active V7 snapshot" if verified_active_graph is not None else "12G.2 calibrated preview"
        print(f"[Graph Service] Explicit {mode} loaded (no database fallback).")
        return {"total_nodes": len(self.nodes), "total_edges": len(self.edges), "total_searchable_locations": len(self.locations)}

    def reload_graph(self) -> Dict[str, Any]:
        """Loads the routing graph and searchable locations.

        GRAPH_SOURCE (environment variable):
          geojson   (default) build the graph from the map GeoJSON files shipped with the backend (./data).
                    This is the maintained source of truth: drawn doors, gates, parking, route preferences.
          supabase  use the graph stored in the Supabase tables (location / path_segments) instead.
        If the chosen source is missing or fails, the other one is used.
        """
        configured_source = os.getenv("GRAPH_SOURCE")

        use_local_default = (
            not configured_source
            and (os.getenv("ENV") or "development").strip().lower() == "development"
            and not os.getenv("RENDER")
            and not os.getenv("RENDER_SERVICE_ID")
        )

        local_snapshot = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "integration-12g2",
            "lookit-local-v7.json",
        )

        source = (
            configured_source
            or ("calibrated12g12_db_active" if use_local_default else "geojson")
        ).strip().lower()
        self._db_preview_aliases = None
        if source in ("calibrated12g12_db_snapshot", "calibrated12g12_db_active"):
            from services.calibrated_db_preview import verify_snapshot
            active_mode = source == "calibrated12g12_db_active"
            self._loaded = False
            root = Path(__file__).resolve().parent.parent
            snapshot = os.environ.get("LOOKIT_DB_SNAPSHOT") or (
                local_snapshot if use_local_default else None
            )
            if not snapshot:
                raise RuntimeError("LOOKIT_DB_SNAPSHOT must be set")
            from hashlib import sha256
            filename = "graph-map-cleanup-v7.json" if active_mode else "graph.json"
            expected_sha = "413f06472103d2a13cf515b30ed98deafaee8adad82c7fd67e64032d854c411d" if active_mode else "75826f94b4640554b4c693a3572dda79188bf825219369319053b668100bd918"
            raw = (root / "integration-12g2" / filename).read_bytes()
            if sha256(raw).hexdigest() != expected_sha:
                raise RuntimeError("Pinned graph checksum mismatch for selected mode")
            graph = json.loads(raw)
            payload = json.loads(Path(snapshot).read_text())
            aliases = verify_snapshot(payload, graph, active=active_mode)
            result = self._load_calibrated_12g2(payload["graph"] if active_mode else None)
            self._db_preview_aliases = aliases

            # 12G.4.5B.1: expose audited destination identities
            # without modifying the pinned graph snapshot.
            from services.calibrated_db_preview import EXPECTED

            mapping_by_code = {
                row["candidate_code"]: row
                for row in EXPECTED
            }

            enriched = []

            for location in self.locations:
                canonical = str(location["id"])
                row = mapping_by_code.get(canonical)

                if row is None:
                    self._loaded = False
                    raise RuntimeError(
                        f"Missing audited mapping: {canonical}"
                    )

                legacy_id = row["legacy_id"]
                legacy_code = row["legacy_code"]

                keys = []

                if legacy_id is not None:
                    keys.append(str(legacy_id))

                if legacy_code and legacy_code != canonical:
                    keys.append(legacy_code)

                enriched.append({
                    **location,
                    "dbId": legacy_id,
                    "legacyCode": legacy_code,
                    "aliases": keys
                })

            self.locations = enriched
            self.locations_by_id = {
                str(location["id"]): location
                for location in enriched
            }

            return result
        if source == "calibrated12g2":
            return self._load_calibrated_12g2()
        self._calibrated_12g2 = False
        data_dir = self._find_geojson_dir()
        built_ok = False

        if source != "supabase" and data_dir:
            try:
                print(f"[Graph Service] Building routing graph from GeoJSON in {data_dir} (GRAPH_SOURCE={source})...")
                raw = load_raw_geojson(data_dir)
                built = build_graph_from_raw(raw)
                self.nodes = built["nodes"]
                self.edges = built["edges"]
                self.adj = built["adj"]
                self.tags = built["tags"]
                self.locations = built["locations"]
                self.campus_features = built["campusFeatures"]
                self.site_features = built["siteFeatures"]
                built_ok = True
            except Exception as e:
                print(f"[Graph Service] GeoJSON build failed ({e}); trying Supabase...")

        self._alternatives_geojson_ready = built_ok
        if not built_ok:
            try:
                loc_rows = self._fetch_all_rows("location")
                edge_rows = self._fetch_all_rows("path_segments")
                bldg_rows = self._fetch_all_rows("buildings")
            except Exception as e:
                print(f"[Graph Service] Supabase load error: {e}")
                loc_rows, edge_rows, bldg_rows = [], [], []

            if loc_rows and edge_rows:
                print(f"[Graph Service] Hydrating routing graph from Supabase DB ({len(loc_rows)} locations, {len(edge_rows)} edges)...")
                self._hydrate_from_supabase(loc_rows, edge_rows, bldg_rows)
                if data_dir:
                    try:
                        prefs_file = data_dir / "macro" / "route_preferences.json"
                        if prefs_file.exists():
                            with open(prefs_file, "r", encoding="utf-8") as fp:
                                apply_route_preferences(self.edges, json.load(fp))
                    except Exception as e:  # preferences are optional
                        print(f"[Graph Service] route_preferences.json ignored: {e}")
            elif data_dir:
                print(f"[Graph Service] DB empty. Falling back to GeoJSON from {data_dir}...")
                raw = load_raw_geojson(data_dir)
                built = build_graph_from_raw(raw)
                self.nodes = built["nodes"]
                self.edges = built["edges"]
                self.adj = built["adj"]
                self.tags = built["tags"]
                self.locations = built["locations"]
                self.campus_features = built["campusFeatures"]
                self.site_features = built["siteFeatures"]

        self.locations_by_id = {str(loc["id"]): loc for loc in self.locations}
        self.building_geometry = {
            f["properties"]["name"]: f["geometry"]
            for f in self.campus_features
            if f.get("properties", {}).get("name") and f.get("geometry")
        }
        self._loaded = True
        return {
            "total_nodes": len(self.nodes),
            "total_edges": len(self.edges),
            "total_searchable_locations": len(self.locations),
        }

    def _hydrate_from_supabase(
        self,
        loc_rows: List[Dict[str, Any]],
        edge_rows: List[Dict[str, Any]],
        bldg_rows: List[Dict[str, Any]],
    ):
        """Rebuilds the in-memory planar graph and POI list strictly from Supabase tables."""
        self.nodes = []
        self.edges = []
        self.tags = {}
        self.locations = []
        self.campus_features = []
        self.site_features = []

        db_id_to_node_idx: Dict[int, int] = {}

        for b in bldg_rows:
            meta = b.get("metadata") or {}
            if meta.get("geometry"):
                self.campus_features.append(
                    {
                        "type": "Feature",
                        "properties": {
                            "name": b["name"],
                            "label": meta.get("label") or b["name"],
                            "category": meta.get("category") or "building",
                            "floors": meta.get("floors") or 0,
                        },
                        "geometry": meta["geometry"],
                    }
                )

        for r in sorted(loc_rows, key=lambda x: x["locationid"]):
            meta = r.get("metadata") or {}
            role = meta.get("role", "graph_node")
            coord = [float(r["x_coordinate"]), float(r["y_coordinate"])]
            floor_lvl = r.get("floor_level") or 1

            if role in ("graph_node", "both"):
                idx = len(self.nodes)
                self.nodes.append({"id": idx, "floor": floor_lvl, "coord": coord})
                db_id_to_node_idx[r["locationid"]] = idx
                for tag in meta.get("tags") or []:
                    if tag not in self.tags:
                        self.tags[tag] = idx

            if role in ("searchable_poi", "both"):
                poi = meta.get("poi") or {
                    "id": r.get("code") or str(r["locationid"]),
                    "name": r.get("label") or r["name"],
                    "fullName": r["name"],
                    "type": r["type"],
                    "building": r.get("building_code"),
                    "floor": floor_lvl,
                    "code": r.get("code"),
                    "coordinates": coord,
                    "geometry": meta.get("geometry"),
                    "keywords": meta.get("keywords") or _norm(f"{r['name']} {r.get('code') or ''}"),
                }
                self.locations.append(poi)
                if poi.get("type") in ("gate", "parking") and poi.get("geometry"):
                    self.site_features.append(
                        {
                            "type": "Feature",
                            "properties": {"name": poi["name"], "category": poi["type"]},
                            "geometry": poi["geometry"],
                        }
                    )

        for e in sorted(edge_rows, key=lambda x: x["pathid"]):
            a_idx = db_id_to_node_idx.get(e["start_location_id"])
            b_idx = db_id_to_node_idx.get(e["end_location_id"])
            if a_idx is None or b_idx is None:
                continue
            meta = e.get("metadata") or {}
            coords = e.get("coords") or [self.nodes[a_idx]["coord"], self.nodes[b_idx]["coord"]]
            self.edges.append(
                {
                    "id": len(self.edges),
                    "lineId": meta.get("lineId") or f"edge_{e['pathid']}",
                    "name": e.get("name") or "Path",
                    "stairName": meta.get("stairName"),
                    "kind": (
                        "stairs" if (
                            (e.get("floor_from") or 1) != (e.get("floor_to") or (e.get("floor_from") or 1))
                            or e.get("kind") == "stairs"
                        ) else
                        "ramp" if (
                            not re.match(r"^PWD RAMP$", (e.get("name") or "").strip(), re.I)
                            and (e.get("kind") == "ramp" or re.search(r"\bramp\b", e.get("name") or "", re.I))
                        ) else
                        "walk" if re.match(r"^Lobby (column )?to courtyard ring", e.get("name") or "", re.I) else
                        "entrance-stairs" if re.search(r"(stair|stairs|staircase|lobby stairs path)", e.get("name") or "", re.I) else
                        (e.get("kind") or "walk")
                    ),
                    "zone": e.get("zone") or "indoor",
                    "oneway": bool(e.get("oneway", False)),
                    "building": meta.get("building"),
                    "spur": bool(meta.get("spur", False)),
                    "a": a_idx,
                    "b": b_idx,
                    "floor": e.get("floor_from") or 1,
                    "floorTo": e.get("floor_to") or (e.get("floor_from") or 1),
                    "coords": coords,
                    "coordsTo": meta.get("coordsTo") or ([self.nodes[b_idx]["coord"]] if e.get("kind") == "stairs" else None),
                    "len": float(e.get("distance") or 0.0),
                }
            )

        ramp_base = [121.100491841, 14.573097]
        base_nodes = [n for n in self.nodes if n["floor"] == 1 and haversine(n["coord"], ramp_base) < 0.8]
        if base_nodes:
            bn = base_nodes[0]
            for other in self.nodes:
                if other["id"] != bn["id"] and other["floor"] == 1:
                    d = haversine(bn["coord"], other["coord"])
                    if 0.8 <= d <= 5.0:
                        self.edges.append({
                            "id": len(self.edges),
                            "lineId": f"storage_ramp_link_{bn['id']}_{other['id']}",
                            "name": "CAS South Walkway to Storage PWD Ramp",
                            "stairName": None,
                            "kind": ("ramp" if (_is_pwd_ramp(e) or re.search(r"(M\.A\.E .*PWD ramp|PCED PWD ramp|Storage PWD ramp|Lobby PWD Ramp)", e.get("name") or "", re.I)) else "walk" if re.match(r"^Lobby (column )?to courtyard ring", e.get("name") or "", re.I) else "entrance-stairs" if (re.search(r"(stair|stairs|staircase|lobby stairs path)", e.get("name") or "", re.I) or re.match(r"^Connector 4$", (e.get("name") or "").strip(), re.I)) else (e.get("kind") or "walk")),
                            "zone": "outdoor",
                            "oneway": False,
                            "building": None,
                            "spur": False,
                            "a": bn["id"],
                            "b": other["id"],
                            "floor": 1,
                            "floorTo": 1,
                            "coords": [bn["coord"], other["coord"]],
                            "coordsTo": None,
                            "len": d,
                        })

        # Ensure Javier Lobby PWD ramp endpoints connect cleanly to the Javier Lobby floor/corridor
        for edge in list(self.edges):
            if re.search(r"Lobby PWD Ramp", edge.get("name") or "", re.I):
                for r_nid in (edge["a"], edge["b"]):
                    r_node = self.nodes[r_nid]
                    for other in self.nodes:
                        if other["id"] == r_nid or other["floor"] != r_node["floor"]:
                            continue
                        d = haversine(r_node["coord"], other["coord"])
                        if 0.05 < d <= 4.5:
                            self.edges.append({
                                "id": len(self.edges),
                                "lineId": f"javier_ramp_link_{r_nid}_{other['id']}",
                                "name": "Javier Lobby PWD Ramp Landing",
                                "stairName": None,
                                "kind": "walk",
                                "zone": "indoor",
                                "oneway": False,
                                "building": "Javier Building",
                                "spur": False,
                                "a": r_nid,
                                "b": other["id"],
                                "floor": r_node["floor"],
                                "floorTo": r_node["floor"],
                                "coords": [r_node["coord"], other["coord"]],
                                "coordsTo": None,
                                "len": d,
                            })

        # Bridge 1st-floor staircase nodes within 6.5m to the nearest 1st-floor walkable corridor node
        # so M.A.E, CED, Javier, and CAS 1st-floor stairs are always reachable from their 1st-floor PWD ramps.
        for s in getattr(self, "structures", []):
            if s.get("type") != "stairs":
                continue
            fl = s.get("floor_level") or s.get("floor") or 1
            if fl not in (1, 2) or not s.get("geometry"):
                continue
            stair_nids = self._nodes_near_geometry(s["geometry"], floor=1, slack=4.0, max_nodes=4)
            for snid in stair_nids:
                snode = self.nodes[snid]
                best_other, best_d = None, 8.5
                for other in self.nodes:
                    if other["id"] == snid or other["floor"] != 1:
                        continue
                    d = haversine(snode["coord"], other["coord"])
                    if 0.01 < d < best_d:
                        best_d, best_other = d, other
                if best_other is not None:
                    self.edges.append({
                        "id": len(self.edges),
                        "lineId": f"f1_stair_corridor_bridge_{snid}_{best_other['id']}",
                        "name": f"{s.get('building') or 'Building'} 1st-Floor Stairway Access",
                        "stairName": s.get("name"),
                        "kind": "walk",
                        "zone": "indoor",
                        "oneway": False,
                        "building": _infer_building_from_name(s.get("building")) or s.get("building"),
                        "spur": False,
                        "a": snid,
                        "b": best_other["id"],
                        "floor": 1,
                        "floorTo": 1,
                        "coords": [snode["coord"], best_other["coord"]],
                        "coordsTo": None,
                        "len": best_d,
                    })

        # Bridge Javier Lobby PWD ramps directly into the interior Javier Lobby breezeway/corridor
        for edge in list(self.edges):
            if (edge.get("floor") or 1) == 1 and re.search(r"Lobby PWD Ramp|JAV-LOBBY", edge.get("name") or "", re.I):
                for ep in (edge["a"], edge["b"]):
                    ep_node = self.nodes[ep]
                    best_in, best_d = None, 8.5
                    for other in self.nodes:
                        if other["id"] == ep or other["floor"] != 1:
                            continue
                        # Target nodes further south inside the Javier Lobby interior (lat < ep_node lat)
                        if other["coord"][1] < ep_node["coord"][1] - 0.00001:
                            d = haversine(ep_node["coord"], other["coord"])
                            if 0.01 < d < best_d:
                                best_d, best_in = d, other
                    if best_in is not None:
                        self.edges.append({
                            "id": len(self.edges),
                            "lineId": f"javier_lobby_interior_bridge_{ep}_{best_in['id']}",
                            "name": "Javier Building Main Lobby Breezeway",
                            "kind": "walk",
                            "zone": "indoor",
                            "oneway": False,
                            "building": "Javier Building",
                            "spur": False,
                            "a": ep,
                            "b": best_in["id"],
                            "floor": 1,
                            "floorTo": 1,
                            "coords": [ep_node["coord"], best_in["coord"]],
                            "coordsTo": None,
                            "len": best_d,
                        })

        self.adj = [[] for _ in self.nodes]
        for edge in self.edges:
            self.adj[edge["a"]].append({"edge": edge, "to": edge["b"], "forward": True})
            if not edge.get("oneway"):
                self.adj[edge["b"]].append({"edge": edge, "to": edge["a"], "forward": False})

    def ensure_loaded(self):
        if not self._loaded:
            self.reload_graph()

    # --- Search & Directory methods ---

    def _score_entry(self, loc: Dict[str, Any], q: str) -> int:
        fields = [_norm(loc.get("name")), _norm(loc.get("fullName")), _norm(loc.get("building"))]
        best = 0
        for f in fields:
            if not f:
                continue
            if f == q:
                best = max(best, 100)
            elif f.startswith(q):
                best = max(best, 80)
            elif any(w.startswith(q) for w in f.split(" ")):
                best = max(best, 65)
            elif q in f:
                best = max(best, 50)
        if not best and q in (loc.get("keywords") or ""):
            best = 40
        if not best and len(q) >= 4:
            max_d = 2 if len(q) >= 7 else 1
            words = [w for w in " ".join([*fields, loc.get("keywords") or ""]).split(" ") if w]
            if words:
                d = min(_levenshtein(q, w[: len(q) + 1], max_d) for w in words)
                if d <= max_d:
                    best = 30 - d * 5
        return best

    def search_locations(self, query: str = "", limit: int = 8) -> List[Dict[str, Any]]:
        self.ensure_loaded()
        q = _norm(query)
        if not q:
            return [l for l in self.locations if l.get("type") in ("building", "gate")][:5]
        scored = [
            (self._score_entry(loc, q), TYPE_RANK.get(loc.get("type", "room"), 2), loc.get("name", ""), loc)
            for loc in self.locations
        ]
        filtered = [item for item in scored if item[0] > 0]
        filtered.sort(key=lambda x: (-x[0], x[1], x[2]))
        return [item[3] for item in filtered[:limit]]

    def get_all_locations(self) -> List[Dict[str, Any]]:
        self.ensure_loaded()
        return self.locations

    def resolve_location_object(self, loc_or_query: Any) -> Optional[Dict[str, Any]]:
        self.ensure_loaded()
        aliases = getattr(self, "_db_preview_aliases", None)
        if aliases is not None:
            from services.calibrated_db_preview import resolve_explicit
            # Explicit identifiers fail closed; free-text search is a separate endpoint.
            return resolve_explicit(loc_or_query, self.locations_by_id, aliases)
        if isinstance(loc_or_query, dict):
            loc_id = loc_or_query.get("id")
            if loc_id and loc_id in self.locations_by_id:
                return self.locations_by_id[loc_id]
            return loc_or_query
        if isinstance(loc_or_query, str):
            if loc_or_query in self.locations_by_id:
                return self.locations_by_id[loc_or_query]
            hits = self.search_locations(loc_or_query, limit=1)
            return hits[0] if hits else None
        return None

    # --- Dijkstra & Routing methods ---

    def _nodes_near_geometry(
        self, geometry: Dict[str, Any], floor: int = 1, slack: float = 6.0, max_nodes: int = 8
    ) -> List[int]:
        scored = [
            (distance_to_polygon(n["coord"], geometry), n["id"])
            for n in self.nodes
            if n["floor"] == floor
        ]
        scored.sort(key=lambda x: x[0])
        if not scored:
            return []
        min_d = scored[0][0]
        return [nid for d, nid in scored if d <= min_d + slack][:max_nodes]

    def _resolve_nodes(self, loc: Dict[str, Any]) -> Dict[str, Any]:
        if getattr(self, "_calibrated_12g2", False) and loc.get("id") in ("gate:Gate 1", "gate:Gate 1 Exit"):
            pin = self.tags.get(f"anchor:{loc.get('id')}")
            return {"ids": [pin] if pin is not None else [], "exact": pin is not None}
        if loc.get("type") in ("building", "parking"):
            pin = self.tags.get(f"anchor:{loc.get('id')}")
            if pin is not None:
                return {"ids": [pin], "exact": True}
        if loc.get("type") == "room":
            own = self.tags.get(f"room:{loc.get('id')}")
            if own is not None:
                return {"ids": [own], "exact": True}
        if loc.get("geometry"):
            # Gates and parking lots only count nodes ON the shape (0.5 m); the default 6 m slack picked
            # up nodes of neighbouring rooms (Gate 2 used to end inside the Security Barracks).
            slack = 0.5 if loc.get("type") in ("gate", "parking") else 6.0
            ids = self._nodes_near_geometry(loc["geometry"], slack=slack)
            if ids:
                return {"ids": ids, "exact": loc.get("type") != "room"}
        b_geom = self.building_geometry.get(loc.get("building") or "")
        ids = self._nodes_near_geometry(b_geom) if b_geom else []
        return {"ids": ids, "exact": False}

    def _edge_distance(self, edge: Dict[str, Any], mode: Dict[str, Any]) -> float:
        if edge.get("previewDisabled"):
            return float("inf")
        d = self._edge_distance_base(edge, mode)
        f = edge.get("costFactor") or 1
        # "Discouraged" walkways (side / back of Javier) cost more, except for emergency routes
        if f > 1 and d != float("inf") and not mode.get("emergency"):
            d *= f
        return d

    def _edge_distance_base(self, edge: Dict[str, Any], mode: Dict[str, Any]) -> float:
        if getattr(self, "_calibrated_12g2", False) and (mode.get("avoidStairs") or mode.get("preferRamps")):
            return float(edge["pwdBaseCost"]) if edge.get("pwdAllowed") and edge.get("pwdBaseCost") is not None else float("inf")
        kind = edge.get("kind")
        if kind in ("stairs", "entrance-stairs") and mode.get("avoidStairs"):
            return float("inf")
        if kind == "entrance-stairs" and mode.get("preferRamps"):
            f1 = edge.get("floor") or 1
            f2 = edge.get("floorTo") or f1
            ename = edge.get("name") or ""
            is_exterior_entry_stair = bool(re.search(r"(connector 4|lobby stairs path|court east line|door - bfmu|staircase approach)", ename, re.I))
            is_interior_stair_landing = (f1 != f2) or (f1 > 1) or (f2 > 1) or bool(re.search(r"(u-stair|stairs - centre path|stairway access)", ename, re.I))
            if mode.get("allowUpperExit") and is_interior_stair_landing and not is_exterior_entry_stair:
                if mode.get("climbBuildingOnly"):
                    eb = self._infer_edge_building(edge) or self._building_at((edge.get("coords") or [[0, 0]])[0])
                    target_b = _infer_building_from_name(mode["climbBuildingOnly"]) or mode["climbBuildingOnly"]
                    if eb and eb != target_b:
                        return float("inf")
            else:
                return float("inf")
        if kind == "stairs" and mode.get("climbBuildingOnly"):
            eb = self._infer_edge_building(edge) or self._building_at((edge.get("coords") or [[0, 0]])[0])
            target_b = _infer_building_from_name(mode["climbBuildingOnly"]) or mode["climbBuildingOnly"]
            if eb and eb != target_b:
                return float("inf")
        # PWD safety net: a stairway edge must stay blocked even if it was typed "walk" when the graph was
        # built (e.g. "Lobby Stairs Path", "Javier East Stairs - Centre Path"). Ramp edges whose name
        # mentions stairs (e.g. "CAS PWD Ramp to Stairs") are not affected.
        if (
            mode.get("avoidStairs")
            and kind not in ("stairs", "entrance-stairs", "ramp")
            and re.search(r"stair", edge.get("name") or "", re.I)
            and not re.search(r"ramp", edge.get("name") or "", re.I)
        ):
            return float("inf")
        raw_len = STAIRS_LENGTH_M if kind == "stairs" else float(edge.get("len", 0.0))
        if mode.get("avoidStairs") or mode.get("preferRamps"):
            ename = (edge.get("name") or "").lower()
            coords = edge.get("coords") or []
            if ename == "east column north" and any(
                abs(c[1] - 14.573206985) < 1e-6 or abs(c[1] - 14.57312078) < 1e-6
                for c in coords
            ):
                return float("inf")
            if "door - pced activity area" in ename and any(
                abs(c[0] - 121.100540851) < 1e-6 for c in coords
            ):
                return float("inf")
            if kind == "ramp":
                return max(0.5, raw_len * 0.65)
        return raw_len

    def _shortest_path(
        self, sources: List[int], targets: List[int], mode: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        dist: Dict[int, float] = {}
        prev: Dict[int, Dict[str, Any]] = {}
        heap: List[Tuple[float, int]] = []
        for s in sources:
            dist[s] = 0.0
            heapq.heappush(heap, (0.0, s))
        target_set = set(targets)
        found: Optional[int] = None

        while heap:
            d, u = heapq.heappop(heap)
            if d > dist.get(u, float("inf")):
                continue
            if u in target_set:
                found = u
                break
            for item in self.adj[u]:
                edge = item["edge"]
                to_node = item["to"]
                forward = item["forward"]
                if mode.get("excludedEdge") == id(edge):
                    continue
                w = self._edge_distance(edge, mode)
                if w == float("inf"):
                    continue
                nd = d + w
                if nd < dist.get(to_node, float("inf")):
                    dist[to_node] = nd
                    prev[to_node] = {"from": u, "edge": edge, "forward": forward}
                    heapq.heappush(heap, (nd, to_node))

        if found is None:
            return None

        steps = []
        node_ids = [found]
        cur = found
        while cur in prev:
            p = prev[cur]
            steps.append({"edge": p["edge"], "forward": p["forward"]})
            node_ids.append(p["from"])
            cur = p["from"]
        steps.reverse()
        node_ids.reverse()
        return {"nodeIds": node_ids, "steps": steps, "cost": dist[found], "target": found}

    def _alternative_paths(self, primary, from_loc, to_loc, mode):
        """Bounded edge-exclusion search, without modifying the shared graph."""
        if not primary or not primary["steps"] or primary["cost"] <= 0:
            return []
        start, end = primary["nodeIds"][0], primary["target"]
        lobby = self.tags.get(JAVIER_LOBBY_TAG)
        cross_javier = (from_loc.get("building") in JAVIER_AREA) != (to_loc.get("building") in JAVIER_AREA)
        require_lobby = cross_javier or (lobby is not None and lobby in primary["nodeIds"])
        if require_lobby and lobby is None:
            return []
        # Avoid tiny door or landing changes. Never add, reverse or reopen an edge.
        candidates = sorted((x["edge"] for x in primary["steps"] if x["edge"].get("kind") == "walk"),
                            key=lambda e: e.get("len", 0), reverse=True)[:20]
        accepted = []
        seen = {tuple(primary["nodeIds"])}
        def distinct(candidate, reference):
            old = {id(x["edge"]) for x in reference["steps"]}
            length = sum(x["edge"].get("len", 0) for x in candidate["steps"])
            new = sum(x["edge"].get("len", 0) for x in candidate["steps"] if id(x["edge"]) not in old)
            return new >= max(5, length * .15)
        pool = []
        for edge in candidates:
            restricted = {**mode, "excludedEdge": id(edge)}
            p = (self._shortest_path_via([start], lobby, [end], restricted)
                 if require_lobby else self._find_path(from_loc, to_loc, False, [start], [end], restricted))
            if not p or len(set(p["nodeIds"])) != len(p["nodeIds"]):
                continue
            key = tuple(p["nodeIds"])
            if key in seen or p["cost"] > primary["cost"] * 1.6 + 10 or not distinct(p, primary):
                continue
            seen.add(key)
            pool.append(p)
        for p in sorted(pool, key=lambda x: x["cost"]):
            if all(distinct(p, other) for other in accepted):
                accepted.append(p)
                if len(accepted) == 2:
                    break
        return accepted

    def _shortest_path_via(
        self, sources: List[int], via: int, targets: List[int], mode: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        first = self._shortest_path(sources, [via], mode)
        if not first:
            return None
        second = self._shortest_path([via], targets, mode)
        if not second:
            return None
        return {
            "nodeIds": [*first["nodeIds"], *second["nodeIds"][1:]],
            "steps": [*first["steps"], *second["steps"]],
            "cost": first["cost"] + second["cost"],
            "target": second["target"],
            "via": via,
        }

    def _infer_edge_building(self, edge: Dict[str, Any]) -> Optional[str]:
        if edge.get("building"):
            return _infer_building_from_name(edge["building"]) or edge["building"]
        ename = edge.get("name") or ""
        if re.search(r"\blobby\b", ename, re.I):
            return "Javier Building"
        if re.search(r"\bstorage\b", ename, re.I):
            return "CAS Building"
        by_name = _infer_building_from_name(ename)
        if by_name:
            return by_name
        coords = edge.get("coords") or []
        if not coords:
            return None
        mid = coords[len(coords) // 2]
        best_b, best_d = None, 12.0
        for loc in self.locations:
            b = loc.get("building")
            c = loc.get("coordinate") or loc.get("coord")
            if not b or not c or (loc.get("floor") or 1) != (edge.get("floor") or 1):
                continue
            d = haversine(mid, c)
            if d < best_d:
                best_d, best_b = d, b
        return _infer_building_from_name(best_b) or best_b


    def _building_f1_stair_nodes(self, building: Optional[str]) -> List[int]:
        if not building:
            return []
        b_norm = _infer_building_from_name(building) or building

        if b_norm == "Javier Building":
            javier_targets = set()
            for n in self.nodes:
                if n["floor"] == 1:
                    lng, lat = n["coord"]
                    # Inside the Javier Lobby interior (between the lobby PWD ramps and the north corridor)
                    if 121.09990 <= lng <= 121.10000 and 14.57288 <= lat <= 14.57297:
                        javier_targets.add(n["id"])
            if javier_targets:
                return sorted(javier_targets)
        stair_nodes = set()
        for e in self.edges:
            f1 = e.get("floor") or 1
            f2 = e.get("floorTo") or f1
            eb = self._infer_edge_building(e)
            if eb not in (building, b_norm):
                continue
            if f1 == 1 and f2 > 1:
                stair_nodes.add(e["a"])
            elif f2 == 1 and f1 > 1:
                stair_nodes.add(e["b"])
            elif f1 == 1 and (e.get("kind") in ("stairs", "entrance-stairs") or re.search(r"stair", e.get("name") or "", re.I)):
                for nid in (e["a"], e["b"]):
                    if any(
                        adj_e["edge"].get("floor", 1) == 1
                        and adj_e["edge"].get("kind") in ("walk", "ramp")
                        for adj_e in self.adj[nid]
                    ):
                        stair_nodes.add(nid)

        for s in getattr(self, "structures", []):
            if s.get("type") != "stairs":
                continue
            fl = s.get("floor_level") or s.get("floor") or 1
            if fl not in (1, 2):
                continue
            sb = _infer_building_from_name(s.get("building")) or s.get("building")
            if sb in (building, b_norm) and s.get("geometry"):
                near = self._nodes_near_geometry(s["geometry"], floor=1, slack=6.0, max_nodes=6)
                for nid in near:
                    if any(
                        adj_e["edge"].get("floor", 1) == 1
                        and adj_e["edge"].get("kind") in ("walk", "ramp")
                        for adj_e in self.adj[nid]
                    ):
                        stair_nodes.add(nid)

        if not stair_nodes:
            stair_nodes.update(self._building_pwd_ramp_nodes(building, indoor_only=True))
        if not stair_nodes:
            for loc in self.locations:
                if (loc.get("floor") or 1) == 1 and loc.get("type") == "room":
                    lb = _infer_building_from_name(loc.get("building")) or loc.get("building")
                    if lb in (building, b_norm):
                        nid = self.tags.get(f"room:{loc.get('id')}")
                        if nid is not None:
                            stair_nodes.add(nid)

        return sorted(stair_nodes)


    def _building_pwd_ramp_nodes(self, building: Optional[str], indoor_only: bool = False) -> List[int]:
        if not building:
            return []
        b = building.lower()
        ramp_keywords = []
        if "m.a.e" in b or "mae" in b:
            ramp_keywords = ["m.a.e west pwd ramp", "m.a.e centre pwd ramp", "m.a.e east pwd ramp"]
        elif "javier" in b:
            ramp_keywords = ["lobby pwd ramp"]
        elif "ced" in b:
            ramp_keywords = ["pced pwd ramp", "pced ramp to activity hall"]
        elif "cas" in b:
            ramp_keywords = ["storage pwd ramp"]
        if not ramp_keywords:
            return []

        node_ids = set()
        for e in self.edges:
            if e.get("floor", 1) != 1:
                continue
            ename = (e.get("name") or "").lower()
            if any(k in ename for k in ramp_keywords):
                node_ids.add(e["a"])
                node_ids.add(e["b"])

        if indoor_only and node_ids:
            # Prefer the upper/indoor end of the ramp (inside the building polygon or closest to building centroid)
            b_geom = self.building_geometry.get(building)
            inside = [
                nid for nid in node_ids
                if (b_geom and point_in_polygon(self.nodes[nid]["coord"], b_geom))
                or self._building_at(self.nodes[nid]["coord"]) == building
            ]
            if inside:
                return sorted(inside)
            if b_geom:
                c = polygon_centroid(b_geom)
                ranked = sorted(node_ids, key=lambda nid: haversine(self.nodes[nid]["coord"], c))
                return ranked[:2]

        return sorted(node_ids)

    def _building_pwd_ramp_edges(self, building: Optional[str]) -> List[Dict[str, Any]]:
        """1F PWD ramp edges of a building. A PWD route must travel ON one of these edges,
        not merely touch a node next to them (that let routes skip the ramp)."""
        if not building:
            return []
        b = building.lower()
        # Calibrated M.A.E ramp spans have explicit kind/building metadata.
        # Legacy names also occur on flat approach paths; forcing those can cause detours.
        if getattr(self, "_calibrated_12g2", False) and ("m.a.e" in b or "mae" in b):
            return [e for e in self.edges
                    if e.get("kind") == "ramp" and e.get("floor") == 1
                    and e.get("floorTo", 1) == 1
                    and e.get("building") == "M.A.E Building"
                    and e.get("pwdAllowed") is True and e["a"] != e["b"]]
        keywords: List[str] = []
        if "m.a.e" in b or "mae" in b:
            keywords = ["m.a.e west pwd ramp", "m.a.e centre pwd ramp", "m.a.e east pwd ramp"]
        elif "javier" in b:
            keywords = ["lobby pwd ramp"]
        elif "ced" in b:
            keywords = ["pced pwd ramp", "pced ramp to activity hall"]
        elif "cas" in b:
            keywords = ["storage pwd ramp"]
        if not keywords:
            return []
        matched = [
            e for e in self.edges
            if (e.get("floor", 1) or 1) == 1
            and any(k in (e.get("name") or "").lower() for k in keywords)
        ]
        real = [e for e in matched if e.get("kind") == "ramp"]
        return real or matched

    def _shortest_path_through_ramp_edge(
        self, sources: List[int], ramp_edges: List[Dict[str, Any]], targets: List[int], mode: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        """Shortest path from sources to targets that travels along one of ramp_edges."""
        best = None
        for r in ramp_edges:
            w = self._edge_distance(r, mode)
            if w == float("inf"):
                continue
            for entry, exit_ in ((r["a"], r["b"]), (r["b"], r["a"])):
                if getattr(self, "_calibrated_12g2", False) and r.get("oneway") and entry != r["a"]:
                    continue
                to_entry = self._shortest_path(sources, [entry], mode)
                if not to_entry:
                    continue
                from_exit = self._shortest_path([exit_], targets, mode)
                if not from_exit:
                    continue
                cost = to_entry["cost"] + w + from_exit["cost"]
                if best is None or cost < best["cost"]:
                    best = {
                        "nodeIds": [*to_entry["nodeIds"], exit_, *from_exit["nodeIds"][1:]],
                        "steps": [*to_entry["steps"], {"edge": r, "forward": r["a"] == entry}, *from_exit["steps"]],
                        "cost": cost,
                        "target": from_exit["target"],
                    }
        return best

    def _shortest_path_through_nodes(
        self, sources: List[int], via_nodes: List[int], targets: List[int], mode: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        best = None
        for v in via_nodes:
            cand = self._shortest_path_via(sources, v, targets, mode)
            if cand and (best is None or cand["cost"] < best["cost"]):
                best = cand
        return best

    def _find_path(
        self,
        from_loc: Dict[str, Any],
        to_loc: Optional[Dict[str, Any]],
        emergency: bool,
        sources: List[int],
        targets: List[int],
        mode: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        if getattr(self, "_calibrated_12g2", False) and (mode.get("avoidStairs") or mode.get("preferRamps")):
            return self._shortest_path(sources, targets, mode)
        if mode.get("avoidStairs") or mode.get("preferRamps"):
            from_bldg = from_loc.get("building")
            to_bldg = to_loc.get("building") if to_loc else None
            src_floor = from_loc.get("floor") or 1
            dst_floor = (to_loc.get("floor") or 1) if to_loc else 1

            # Same building & same floor: stay indoors via direct corridor
            if not emergency and from_bldg and from_bldg == to_bldg and src_floor == dst_floor:
                direct = self._shortest_path(sources, targets, mode)
                if direct:
                    return direct

            from_ramps = self._building_pwd_ramp_edges(from_bldg) if (not emergency and from_bldg != to_bldg) else []
            to_ramps = self._building_pwd_ramp_edges(to_bldg) if (not emergency and to_bldg != from_bldg) else []

            if from_ramps and to_ramps:
                best = None
                for r1 in from_ramps:
                    leg1 = self._shortest_path_through_ramp_edge(sources, [r1], [r1["a"], r1["b"]], mode)
                    if not leg1:
                        continue
                    leg2 = self._shortest_path_through_ramp_edge([leg1["target"]], to_ramps, targets, mode)
                    if not leg2:
                        continue
                    total = leg1["cost"] + leg2["cost"]
                    if best is None or total < best["cost"]:
                        best = {
                            "nodeIds": [*leg1["nodeIds"], *leg2["nodeIds"][1:]],
                            "steps": [*leg1["steps"], *leg2["steps"]],
                            "cost": total,
                            "target": leg2["target"],
                        }
                if best:
                    return best
            if to_ramps:
                via_to = self._shortest_path_through_ramp_edge(sources, to_ramps, targets, mode)
                if via_to:
                    return via_to
            if from_ramps:
                via_from = self._shortest_path_through_ramp_edge(sources, from_ramps, targets, mode)
                if via_from:
                    return via_from

        if getattr(self, "_calibrated_12g2", False) and not emergency and not (mode.get("avoidStairs") or mode.get("preferRamps")) and to_loc and (from_loc.get("building") in JAVIER_AREA) != (to_loc.get("building") in JAVIER_AREA):
            lobby = self.tags.get(JAVIER_LOBBY_TAG)
            if lobby is None:
                return None
            return self._shortest_path_via(sources, lobby, targets, mode)
        return self._shortest_path(sources, targets, mode)

    def _building_at(self, coord: List[float]) -> Optional[str]:
        features = [
            f
            for f in self.campus_features
            if (f.get("properties") or {}).get("category") != "outdoor_structure"
        ]
        for f in features:
            if point_in_polygon(coord, f.get("geometry")):
                return f["properties"]["name"]
        best = None
        for f in features:
            d = haversine(coord, polygon_centroid(f["geometry"]))
            if d < 25.0 and (best is None or d < best["d"]):
                best = {"d": d, "name": f["properties"]["name"]}
        return best["name"] if best else None

    def _inside_building(self, coord: List[float]) -> bool:
        return any(
            (f.get("properties") or {}).get("category") != "outdoor_structure"
            and point_in_polygon(coord, f.get("geometry"))
            for f in self.campus_features
        )

    def _same_building(self, a: Optional[str], b: Optional[str]) -> bool:
        if not a or not b:
            return False
        na = _infer_building_from_name(a) or a
        nb = _infer_building_from_name(b) or b
        return na == nb or na.lower() in nb.lower() or nb.lower() in na.lower()

    def _pwd_stay_route(
        self, from_loc: Dict[str, Any], to_loc: Dict[str, Any], src: Dict[str, Any], warnings: List[str]
    ) -> Dict[str, Any]:
        """PWD user whose destination is on a higher floor of the SAME building: nothing to walk, so the
        'route' only shows a validation message and stays at the starting point."""
        node = src["ids"][0]
        coord = self.nodes[node]["coord"]
        fl = from_loc.get("floor") or 1
        bld = from_loc.get("building") or "this building"
        msg = (
            f"You are already in {bld} (Floor {fl}). {to_loc.get('name')} is on Floor {to_loc.get('floor')}, "
            f"and there is no PWD ramp or elevator going upstairs, so no PWD route is available."
        )
        from_label = f"{from_loc.get('name')} ({bld}, Floor {fl})"
        result = build_route_result(
            {"nodeIds": [node], "steps": [], "cost": 0.0, "target": node},
            {
                "fromLabel": from_label,
                "toLabel": to_loc.get("name"),
                "arriveText": f"Validation: {msg}",
                "mode": {"avoidStairs": True, "preferRamps": True},
                "buildingAt": self._building_at,
                "insideBuilding": self._inside_building,
                "startCoord": coord,
                "startFloor": fl,
                "startZone": "indoor",
                "endFloor": fl,
            },
        )
        result["coordinates"] = [coord, coord]
        result["legs"] = [{"floor": fl, "coords": [coord, coord]}]
        result["floors"] = [fl]
        return {
            **result,
            "nodes": [],
            "warnings": [*warnings, msg],
            "options": {"emergency": False, "pwd": True},
            "from": from_loc,
            "to": to_loc,
            "pwdBlocked": True,
        }

    def compute_route(
        self, from_input: Any, to_input: Any, emergency: bool = False, pwd: bool = False,
        include_alternatives: bool = False
    ) -> Optional[Dict[str, Any]]:
        self.ensure_loaded()
        from_loc = self.resolve_location_object(from_input)
        to_loc = None if emergency else self.resolve_location_object(to_input)

        if not from_loc or (not emergency and not to_loc):
            return None
        if getattr(self, "_calibrated_12g2", False):
            # Preview uses the validated strict Floor 1 PWD contract, never legacy upper-floor stairs fallback.
            if pwd and ((from_loc.get("floor") or 1) != 1 or (to_loc and (to_loc.get("floor") or 1) != 1)):
                return None
            if from_loc.get("id") not in self.locations_by_id or (not emergency and to_loc.get("id") not in self.locations_by_id):
                return None

        src = self._resolve_nodes(from_loc)
        if not src["ids"]:
            return None

        warnings: List[str] = []
        if not src["exact"]:
            warnings.append(
                f"Indoor path to {from_loc.get('name')} is not mapped; the route starts at the {from_loc.get('building') or 'building'} entrance."
            )

        # --- PWD rules for upper floors (a PWD user can never use stairs) -------------------------
        pwd_start_at_entrance = False
        pwd_same_upper_floor = False
        route_from_loc = from_loc
        if pwd and not emergency and to_loc and from_loc.get("type") == "room":
            src_fl0 = from_loc.get("floor") or 1
            dst_fl0 = to_loc.get("floor") or 1
            same_b = self._same_building(from_loc.get("building"), to_loc.get("building"))
            if same_b and src_fl0 != dst_fl0 and dst_fl0 > 1:
                # same building, destination upstairs: validation only, stay where you are
                return self._pwd_stay_route(from_loc, to_loc, src, warnings)
            if same_b and src_fl0 == dst_fl0 and src_fl0 > 1:
                # same upper floor: the route stays on that floor, but the user still gets the validation
                pwd_same_upper_floor = True
            elif src_fl0 > 1:
                # starting upstairs: no stairs for PWD, so the route starts at the building entrance (1F)
                entrance = self._building_f1_stair_nodes(from_loc.get("building"))
                if entrance:
                    src = {"ids": entrance, "exact": True}
                    route_from_loc = {**from_loc, "floor": 1}
                    pwd_start_at_entrance = True

        exits = []
        if emergency:
            for name in EMERGENCY_EXITS:
                f = next(
                    (x for x in self.site_features if (x.get("properties") or {}).get("name") == name),
                    None,
                )
                if getattr(self, "_calibrated_12g2", False) and name == "Gate 1":
                    exits.append({"name": "Gate 1 Exit", "ids": [self.tags["anchor:gate:Gate 1 Exit"]]})
                else:
                    exits.append({"name": name, "ids": self._nodes_near_geometry(f["geometry"], slack=0.5) if f else []})
            targets = [nid for e in exits for nid in e["ids"]]
            if not targets:
                return None
        else:
            dst = self._resolve_nodes(to_loc)
            if not dst["ids"]:
                return None
            targets = dst["ids"]
            if not dst["exact"]:
                warnings.append(
                    f"Indoor path to {to_loc.get('name')} is not mapped; the route ends at the {to_loc.get('building') or 'building'} entrance."
                )

        mode = {"avoidStairs": pwd, "preferRamps": pwd, "emergency": emergency}
        path = self._find_path(route_from_loc, to_loc, emergency, src["ids"], targets, mode)
        pwd_upper_blocked = False
        pwd_down_stairs_used = False
        if not path and pwd and not emergency and to_loc:
            src_fl = route_from_loc.get("floor") or 1
            dst_fl = to_loc.get("floor") or 1
            from_bldg = from_loc.get("building")
            bldg_name = to_loc.get("building")

            # Case 1: Destination is on an upper floor (2F-6F) -> route via 1F PWD ramps into
            #         destination building's 1F staircase and stop there with validation.
            if dst_fl > 1:
                f1_stair_targets = self._building_f1_stair_nodes(bldg_name)
                if not f1_stair_targets and bldg_name:
                    b_ramps = self._building_pwd_ramp_nodes(bldg_name, indoor_only=True)
                    f1_stair_targets = b_ramps or (
                        self._nodes_near_geometry(self.building_geometry[bldg_name], floor=1)
                        if self.building_geometry.get(bldg_name)
                        else []
                    )
                if f1_stair_targets:
                    dst_1f = {**to_loc, "floor": 1, "building": bldg_name}
                    # If starting on Floor 1, keep stairs completely blocked
                    if src_fl == 1:
                        path = self._find_path(route_from_loc, dst_1f, False, src["ids"], f1_stair_targets, mode)
                    # If starting on an upper floor (2F-6F), descend origin building's stairs to 1F,
                    # then strictly use 1F PWD ramps across campus and stop at destination building's 1F stairs!
                    if not path and src_fl > 1:
                        down_mode = {
                            "avoidStairs": False,
                            "preferRamps": True,
                            "allowUpperExit": True,
                            "climbBuildingOnly": from_bldg,
                        }
                        path = self._find_path(from_loc, dst_1f, False, src["ids"], f1_stair_targets, down_mode)
                        if not path:
                            # Fallback if origin stair edge lacked building metadata
                            down_mode.pop("climbBuildingOnly", None)
                            path = self._find_path(from_loc, dst_1f, False, src["ids"], f1_stair_targets, down_mode)
                        if path:
                            pwd_down_stairs_used = True
                    if path:
                        pwd_upper_blocked = True

            # Case 2: Starting on an upper floor (2F-6F) going to a 1st-floor destination ->
            #         descend origin stairs to 1F, then strictly use 1F PWD ramps to the 1F destination.
            if not path and src_fl > 1 and dst_fl == 1:
                down_mode = {
                    "avoidStairs": False,
                    "preferRamps": True,
                    "allowUpperExit": True,
                    "climbBuildingOnly": from_bldg,
                }
                path = self._find_path(from_loc, to_loc, False, src["ids"], targets, down_mode)
                if not path:
                    down_mode.pop("climbBuildingOnly", None)
                    path = self._find_path(from_loc, to_loc, False, src["ids"], targets, down_mode)
                if path:
                    pwd_down_stairs_used = True
        if not path:
            return None

        exit_name = (
            next((e["name"] for e in exits if path["target"] in e["ids"]), "the nearest exit")
            if emergency
            else None
        )
        to_label = f"{exit_name} (emergency exit)" if emergency else to_loc.get("name")
        if not emergency and to_loc.get("type") == "room":
            full_suffix = (
                f" – {to_loc['fullName']}"
                if to_loc.get("fullName") and to_loc["fullName"] != to_loc.get("name")
                else ""
            )
            dest = f"{to_loc.get('name')}{full_suffix} ({to_loc.get('building') or 'building'}, Floor {to_loc.get('floor')})"
        else:
            dest = to_label

        from_label = (
            f"{from_loc.get('name')} ({from_loc.get('building')}, Floor {from_loc.get('floor')})"
            if from_loc.get("type") == "room"
            else from_loc.get("name")
        )

        route_context = {
                "fromLabel": from_label,
                "toLabel": to_label,
                "arriveText": f"You have reached the emergency exit at {exit_name}"
                if emergency
                else f"You have arrived at {dest}",
                "mode": mode,
                "buildingAt": self._building_at,
                "insideBuilding": self._inside_building,
                "startCoord": self.nodes[path["nodeIds"][0]]["coord"],
                "startFloor": self.nodes[path["nodeIds"][0]]["floor"],
                "startZone": "indoor" if from_loc.get("type") == "room" else "outdoor",
                "endFloor": self.nodes[path["target"]]["floor"],
        }
        result = build_route_result(path, route_context)


        pwd_notes: List[str] = []
        src_bldg = from_loc.get("building") or "the starting building"
        src_name = from_loc.get("name") or "the starting room"
        src_floor_label = from_loc.get("floor")
        if pwd_start_at_entrance:
            pwd_notes.append(
                f"Starting on Floor {src_floor_label} ({src_name}) in {src_bldg}: no PWD ramp or elevator from upper floors; "
                f"this route starts at the {src_bldg} entrance on Floor 1."
            )
        elif pwd_down_stairs_used:
            pwd_notes.append(
                f"Starting on Floor {src_floor_label} ({src_name}) in {src_bldg}: "
                f"no PWD ramp or elevator from upper floors; stairs are used to reach the 1st-floor PWD ramp."
            )
        if pwd_same_upper_floor:
            pwd_notes.append(
                f"Floor {src_floor_label} of {src_bldg} has no PWD ramp or elevator, so it can only be reached by stairs. "
                f"This route stays on Floor {src_floor_label}."
            )
        steps = result.get("steps") or []
        for note_msg in reversed(pwd_notes):
            if note_msg not in warnings:
                warnings.insert(0, note_msg)
            if steps:
                steps.insert(1, {
                    "id": "step-pwd-start-note",
                    "distanceMeters": 0,
                    "bearing": None,
                    "type": "note",
                    "instruction": f"Validation: {note_msg}",
                    "floor": steps[0].get("floor"),
                    "coordinate": steps[0].get("coordinate"),
                    "coords": [steps[0].get("coordinate")] if steps[0].get("coordinate") else [],
                })
        if pwd_notes and steps:
            for idx_s, st_s in enumerate(steps):
                st_s["id"] = f"step-{idx_s}"

        if pwd_upper_blocked and to_loc:
            bldg_label = to_loc.get("building") or "the destination building"
            dest_name = to_loc.get("name") or "the destination room"
            dest_floor = to_loc.get("floor")
            val_msg = (
                f"Cannot proceed up to Floor {dest_floor} ({dest_name}) — there is no PWD ramp or elevator going upstairs in {bldg_label}."
            )
            warnings.append(val_msg)
            steps = result.get("steps") or []
            if steps:
                last_st = steps[-1]
                last_st["instruction"] = f"Stop at {bldg_label} 1st-Floor Stairs — {val_msg}"
                steps.append({
                    "id": f"step-{len(steps)}",
                    "distanceMeters": 0,
                    "bearing": None,
                    "type": "note",
                    "instruction": f"Validation: {val_msg}",
                    "floor": 1,
                    "coordinate": last_st.get("coordinate"),
                    "coords": [last_st.get("coordinate")] if last_st.get("coordinate") else [],
                })

        if path.get("via") is not None:
            lobby_coord = self.nodes[path["via"]]["coord"]
            for st in result["steps"]:
                if any(haversine(c, lobby_coord) < 1.5 for c in (st.get("coords") or [])):
                    if "lobby" not in st["instruction"].lower():
                        st["instruction"] += " (through the Javier Building lobby)"
                    break

        named = {
            nid: tag[5:]
            for tag, nid in self.tags.items()
            if tag.startswith("node:")
        }

        alternatives = []
        if (include_alternatives and not emergency and not pwd and to_loc
                and getattr(self, "_alternatives_geojson_ready", False)):
            for candidate in self._alternative_paths(path, from_loc, to_loc, mode):
                alt = build_route_result(candidate, route_context)
                # Same location, exact same start and end, separate complete instructions.
                if (alt["distanceMeters"] <= result["distanceMeters"] * 1.6 + 10
                        and alt["start"] == result["start"] and alt["end"] == result["end"]):
                    alternatives.append({**alt, "warnings": list(warnings),
                        "nodes": [named[n] for n in candidate["nodeIds"] if n in named],
                        "options": {"emergency": False, "pwd": False}, "from": from_loc, "to": to_loc})
        return {
            **result,
            **({"alternatives": alternatives} if include_alternatives else {}),
            "nodes": [named[nid] for nid in path["nodeIds"] if nid in named],
            "warnings": warnings,
            "options": {"emergency": emergency, "pwd": pwd},
            "from": from_loc,
            "to": {**(to_loc or {}), "name": to_label, "type": "gate", "floor": 1}
            if emergency
            else to_loc,
        }


campus_graph_service = CampusGraphService()