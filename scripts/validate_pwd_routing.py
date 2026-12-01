"""Route audit for the backend router. Run from the LOOKit-backend folder:

    python scripts/validate_pwd_routing.py

It loads the graph the same way the API does (Supabase if configured, GeoJSON fallback otherwise), so with
your normal .env it checks your LIVE data. It routes every room, building, parking lot and gate to every other one and fails if:

  * a route cannot be found (standard, or PWD to a 1st-floor room)
  * a PWD route does not travel ON the PWD ramp of the building it enters or leaves
  * a PWD route uses a stairway (by edge type OR by edge name, e.g. "Lobby Stairs Path")
  * a route walks a one-way road the wrong way, or its steps do not connect

Exit code 0 = all good, 1 = problems found.
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services.graph_service import campus_graph_service as svc  # noqa: E402


def main() -> int:
    svc.ensure_loaded()
    # rooms + buildings + parking lots + gates (the last three used to be missing from this test, which hid
    # the "Parking 1 has no walkable route" bug)
    rooms = {l["id"]: l for l in svc.locations if l.get("type") in ("room", "building", "parking", "gate")}
    problems = {}
    node = {}
    for i, l in rooms.items():
        resolved = svc._resolve_nodes(l)["ids"]
        if resolved:
            node[i] = resolved
        else:
            problems.setdefault("location has no walkable node (pin not connected)", []).append(i)

    def note(kind, detail):
        problems.setdefault(kind, []).append(detail)

    def check_steps(kind, key, p):
        for i, s in enumerate(p["steps"]):
            e, f, t = s["edge"], p["nodeIds"][i], p["nodeIds"][i + 1]
            ok = (e["a"] == f and e["b"] == t) if s["forward"] else (e["b"] == f and e["a"] == t)
            if not ok:
                note(f"{kind}: steps do not connect", key)
                return
            if e.get("oneway") and not s["forward"]:
                note(f"{kind}: one-way road used the wrong way", f"{key} @ {e.get('name')}")
                return

    ids = list(node)
    std_mode = {"avoidStairs": False, "preferRamps": False}
    pwd_mode = {"avoidStairs": True, "preferRamps": True}
    ramp_cache = {}

    def ramps_of(b):
        if b not in ramp_cache:
            ramp_cache[b] = {id(e) for e in svc._building_pwd_ramp_edges(b)}
        return ramp_cache[b]

    n_std = n_pwd = 0
    for a in ids:
        A = rooms[a]
        for b in ids:
            if a == b:
                continue
            B = rooms[b]
            key = f"{a} > {b}"
            p = svc._find_path(A, B, False, node[a], node[b], std_mode)
            n_std += 1
            if not p:
                note("standard: no route", key)
            else:
                check_steps("standard", key, p)
            # PWD: 1st floor to 1st floor (upper floors have no PWD route by design)
            if (A.get("floor") or 1) != 1 or (B.get("floor") or 1) != 1:
                continue
            n_pwd += 1
            p = svc._find_path(A, B, False, node[a], node[b], pwd_mode)
            if not p:
                note("pwd: no route", key)
                continue
            check_steps("pwd", key, p)
            used = {id(s["edge"]) for s in p["steps"]}
            for bld, side in ((B.get("building"), "destination"), (A.get("building"), "source")):
                if A.get("building") != B.get("building") and ramps_of(bld) and not (ramps_of(bld) & used):
                    note(f"pwd: skipped the {side} building's PWD ramp", f"{key} ({bld})")
            for s in p["steps"]:
                e = s["edge"]
                nm = e.get("name") or ""
                if e.get("kind") in ("stairs", "entrance-stairs") or (
                    re.search(r"stair", nm, re.I) and not re.search(r"ramp", nm, re.I)
                ):
                    note("pwd: route uses stairs", f"{key} @ {nm}")
                    break

    print(f"checked {n_std} standard routes and {n_pwd} PWD (1F) routes")
    if not problems:
        print("PASS - no routing problems found")
        return 0
    for kind, items in sorted(problems.items()):
        print(f"\nFAIL [{len(items)}] {kind}")
        for d in items[:8]:
            print("   ", d)
    return 1


if __name__ == "__main__":
    sys.exit(main())
