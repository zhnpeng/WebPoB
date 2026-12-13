#!/usr/bin/env python3
"""
Extracts per-base-category x per-ModId exact integer spawn weights from the
Prohibited Library / Krakenbul PoE 2 Recombinator (.xlsx) workbook (`W+I` sheet)
and injects `modWeights` into `poe2-craft-meta.json`.

Usage:
  python3 scripts/sync-data/import-recomb-weights.py \
    --xlsx <path-to-recombinator.xlsx> \
    --data-dir apps/web/public/data
"""
from __future__ import annotations
import argparse
import json
import os
import re
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def col_idx(cell_ref: str) -> int:
    m = re.match(r"([A-Z]+)", cell_ref)
    letters = m.group(1) if m else "A"
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def norm_tmpl(s: str) -> str:
    s = re.sub(r"[+-]?\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)", "#", s)
    s = re.sub(r"(?<![A-Za-z])[+-]?\d+(?:\.\d+)?", "#", s)
    s = s.lower().strip()
    s = re.sub(r"\s+", " ", s)
    return s


def classify_base(b: dict) -> str | None:
    c = b.get("c", b.get("t", ""))
    st = b.get("st", "")
    tg = set(b.get("tg", b.get("g", [])))
    if c == "Quarterstaff":
        c = "Warstaff"
    if c == "Shield" and "buckler" in tg:
        c = "Buckler"
    attr = {
        "Armour": "STR",
        "Evasion": "DEX",
        "Energy Shield": "INT",
        "Armour/Evasion": "STR/DEX",
        "Armour/Energy Shield": "STR/INT",
        "Evasion/Energy Shield": "DEX/INT",
    }.get(st, "")
    if c == "Boots" and attr:
        return f"BOOTS ({attr})"
    if c == "Helmet" and attr:
        return f"HELMET ({attr})"
    if c == "Body Armour" and attr:
        return f"BODY ARMOUR ({attr})"
    if c == "Gloves" and attr:
        return f"GLOVES ({attr})"
    if c == "Buckler":
        return "BUCKLER"
    if c in ("Shield", "Tower Shield", "Crest Shield", "Targe") and attr in ("STR", "STR/INT", "STR/DEX"):
        return f"SHIELD ({attr})"
    if c in (
        "Belt",
        "Ring",
        "Amulet",
        "Spear",
        "Crossbow",
        "Bow",
        "Warstaff",
        "Two Hand Mace",
        "One Hand Mace",
        "Focus",
        "Sceptre",
        "Quiver",
        "Talisman",
    ):
        return c.upper()
    if c == "Wand":
        if "fire_implicit_skill" in tg:
            return "FIRE WAND"
        if "cold_implicit_skill" in tg:
            return "ICE WAND"
        if "lightning_implicit_skill" in tg:
            return "LIGHTNING WAND"
        if "physical_implicit_skill" in tg:
            return "PHYSICAL WAND"
        if "chaos_implicit_skill" in tg:
            return "CHAOS WAND"
        return "WAND"
    if c == "Staff":
        if "fire_implicit_skill" in tg:
            return "FIRE STAFF"
        if "cold_implicit_skill" in tg:
            return "ICE STAFF"
        if "lightning_implicit_skill" in tg:
            return "LIGHTNING STAFF"
        if "physical_implicit_skill" in tg:
            return "PHYSICAL STAFF"
        if "chaos_implicit_skill" in tg:
            return "CHAOS STAFF"
        return "STAFF"
    return None


def eval_wk(mod: dict, tagset: set[str]) -> bool:
    for k, v in mod.get("wk", []):
        if k == "default" or k in tagset:
            return v > 0
    return False


def read_wi_rows(xlsx_path: str):
    with zipfile.ZipFile(xlsx_path) as z:
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}
        wi_target = None
        for s in wb.findall(".//m:sheet", NS):
            if s.attrib.get("name") == "W+I":
                rid = s.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
                wi_target = rel_map[rid]
                break
        if not wi_target:
            raise RuntimeError("Sheet 'W+I' not found in workbook")

        ss = []
        if "xl/sharedStrings.xml" in z.namelist():
            sroot = ET.fromstring(z.read("xl/sharedStrings.xml"))
            ss = ["".join(t.text or "" for t in si.findall(".//m:t", NS)) for si in sroot.findall("m:si", NS)]

        root = ET.fromstring(z.read("xl/" + wi_target))
        rows = []
        for r in root.findall(".//m:sheetData/m:row", NS)[1:]:
            vals = {}
            for c in r.findall("m:c", NS):
                ci = col_idx(c.attrib["r"])
                t = c.attrib.get("t", "")
                v = c.find("m:v", NS)
                isel = c.find("m:is", NS)
                if t == "s" and v is not None and v.text is not None:
                    val = ss[int(v.text)]
                elif t == "inlineStr" and isel is not None:
                    val = "".join(x.text or "" for x in isel.findall(".//m:t", NS))
                elif v is not None and v.text is not None:
                    val = v.text
                else:
                    val = ""
                vals[ci] = val
            arr = [vals.get(i, "") for i in range(max(vals.keys()) + 1)] if vals else []
            if len(arr) >= 4 and arr[0] and arr[1] and arr[2]:
                tiers = [x for x in arr[3:] if x and x != "|" and "|" in x]
                if tiers:
                    rows.append((arr[0].strip(), arr[1].strip(), arr[2].strip(), tiers))
        return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--xlsx", required=True, help="Path to Prohibited Library recombinator .xlsx")
    ap.add_argument("--data-dir", default="apps/web/public/data", help="Path to WebPoB public/data dir")
    args = ap.parse_args()

    bases_path = os.path.join(args.data_dir, "poe2-bases.json")
    mods_path = os.path.join(args.data_dir, "poe2-item-mods.json")
    meta_path = os.path.join(args.data_dir, "poe2-craft-meta.json")

    with open(bases_path, "r", encoding="utf-8") as f:
        bases = json.load(f)["bases"]
    with open(mods_path, "r", encoding="utf-8") as f:
        mods = [m for m in json.load(f)["mods"] if m["p"] == "item" and m.get("wk")]
    with open(meta_path, "r", encoding="utf-8") as f:
        meta = json.load(f)

    rep_tags_by_cat: dict[str, set[str]] = {}
    for b in bases.values():
        cat = classify_base(b)
        if cat and cat not in rep_tags_by_cat:
            s = set(b.get("tg", b.get("g", [])))
            s.add("default")
            rep_tags_by_cat[cat] = s

    rows = read_wi_rows(args.xlsx)
    per_mod_cat_weights: dict[str, dict[str, int]] = defaultdict(dict)
    matched_cells = 0
    shifted_cells = 0

    for bcat, side_str, name, tiers in rows:
        tset = rep_tags_by_cat.get(bcat)
        if not tset:
            continue
        side = "P" if side_str == "PREFIX" else "S"
        nt = norm_tmpl(name)
        cands = [
            m
            for m in mods
            if m["t"] == side and eval_wk(m, tset) and norm_tmpl(", ".join(m["s"])) == nt
        ]
        if not cands:
            cands = [m for m in mods if eval_wk(m, tset) and norm_tmpl(", ".join(m["s"])) == nt]
        if not cands:
            continue

        # Sort candidates from highest lv (T1) downwards to align with sheet's 1.0, 2.0, ... columns
        cands_sorted = sorted(cands, key=lambda m: (-m["lv"], m["id"]))

        parsed_tiers = []
        for cell in tiers:
            lv_s, w_s = cell.split("|", 1)
            if lv_s and w_s:
                parsed_tiers.append((int(float(lv_s)), int(float(w_s))))

        for idx, (lv, w) in enumerate(parsed_tiers):
            exact = [m for m in cands_sorted if m["lv"] == lv]
            if exact:
                for em in exact:
                    per_mod_cat_weights[em["id"]][bcat] = w
                matched_cells += 1
            elif idx < len(cands_sorted):
                # Fallback by tier rank when ilvl shifted slightly between 0.4 and 0.5
                target_mod = cands_sorted[idx]
                if bcat not in per_mod_cat_weights[target_mod["id"]]:
                    per_mod_cat_weights[target_mod["id"]][bcat] = w
                shifted_cells += 1

    compact_mod_weights: dict[str, int | dict[str, int]] = {}
    varying_count = 0
    for mod_id in sorted(per_mod_cat_weights.keys()):
        cat_map = per_mod_cat_weights[mod_id]
        counts = Counter(cat_map.values())
        modal_weight, _ = counts.most_common(1)[0]
        overrides = {cat: w for cat, w in sorted(cat_map.items()) if w != modal_weight}
        if not overrides:
            compact_mod_weights[mod_id] = modal_weight
        else:
            varying_count += 1
            compact_mod_weights[mod_id] = {"*": modal_weight, **overrides}

    # Preserve previously calibrated IDs and slot overrides on partial imports.
    merged_weights = dict(meta.get("modWeights", {}))
    for mod_id, weight in compact_mod_weights.items():
        previous = merged_weights.get(mod_id)
        if isinstance(previous, dict):
            weight = {**previous, **(weight if isinstance(weight, dict) else {"*": weight})}
        merged_weights[mod_id] = weight
    meta["modWeights"] = merged_weights
    meta["source"] = "ggg-ggpk+prohibited-library-krakenbul-0.4-w_i+poe2db"
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))

    print("=== Prohibited Library Recombinator Weight Import Summary ===")
    print(f"  Base categories mapped : {len(rep_tags_by_cat)} / 53")
    print(f"  Exact ilvl cells       : {matched_cells}")
    print(f"  Tier-aligned 0.5 cells : {shifted_cells}")
    print(f"  Unique ModIds calibrated: {len(compact_mod_weights)} ({varying_count} w/ per-slot overrides)")


if __name__ == "__main__":
    main()
