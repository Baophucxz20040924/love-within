"""Read Ember Duel's editing workbook. Pass --check-catalog to verify the imported stats."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from posixpath import join, normpath
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_ID = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
BACKEND = Path(__file__).resolve().parents[2]
REVIEWED_SHA256 = "f75f3204f30e1a8895dcd896210cb58464e141c2d38a6fef7155faf48488874c"
REVIEWED_DESCRIPTION_EDITS = set("""
c010 c020 c024 c033 c034 c037 c039 c043 c045 c048 c049 c052 c055 c057 c058 c061 c062 c063 c064
c066 c068 c081 c082 c083 c084 c086 c088 c092 c093 c095 c096 c097 c098 c105 c107 c110 c118
""".split())
REVIEWED_STAT_BAND_EXCEPTIONS = set("""
c001 c006 c007 c013 c019 c021 c023 c025 c026 c028 c029 c030 c036 c038 c039 c040 c042 c043 c045
c048 c049 c051 c052 c054 c056 c060 c061 c063 c065 c071 c083 c085 c087 c089 c091 c095 c097 c100
c103 c105 c107 c108 c110
""".split())


def sheets(path):
    with ZipFile(path) as archive:
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            for item in ET.fromstring(archive.read("xl/sharedStrings.xml")):
                strings.append("".join(t.text or "" for t in item.iter(NS + "t")))
        rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))}
        workbook = ET.fromstring(archive.read("xl/workbook.xml"))
        result = {}
        for sheet in workbook.iter(NS + "sheet"):
            target = rels[sheet.get(REL_ID)]
            xml_path = normpath(join("xl", target)).lstrip("/")
            rows = []
            for row in ET.fromstring(archive.read(xml_path)).iter(NS + "row"):
                values = {}
                for cell in row.iter(NS + "c"):
                    value = cell.findtext(NS + "v", "")
                    if cell.get("t") == "s":
                        value = strings[int(value)]
                    elif cell.get("t") == "inlineStr":
                        value = "".join(t.text or "" for t in cell.iter(NS + "t"))
                    if value.strip():
                        column = re.match(r"[A-Z]+", cell.attrib["r"]).group()
                        values[column] = value.strip()
                if values:
                    rows.append(values)
            result[sheet.attrib["name"]] = rows
        return result


def by_id(rows, source):
    result = {}
    for row in rows[1:]:
        card_id = row.get("A")
        if not card_id or card_id in result:
            raise ValueError(f"{source}: missing or duplicate ID {card_id}")
        result[card_id] = row
    return result


def review(path, check):
    book = sheets(path)
    quick = by_id(book["Quick_Edit"], "Quick_Edit")
    base = by_id(book["All_Cards"], "All_Cards")
    code = "console.log(JSON.stringify(require('./src/config/cardGame/cards.ts').CARDS))"
    raw = subprocess.check_output(["node", "--require", "tsx/cjs", "-e", code], cwd=BACKEND)
    catalog = {card["id"]: card for card in json.loads(raw)}
    if set(quick) != set(base) or set(quick) != set(catalog):
        raise ValueError("Workbook and catalog IDs differ")
    updates, texts, exceptions, tens, mismatches = {}, {}, [], [], []
    bands = {}
    for row in book["Rules"][1:]:
        if row["A"] == "Công + máu":
            limits = [int(v) for v in re.findall(r"\d+", row["C"].split("·")[0])]
            bands[int(row["B"].split()[0])] = limits
    for card_id, row in quick.items():
        current = base[card_id]
        card = catalog[card_id]
        fields = ["cost", "attack", "health"] if card["type"] == "minion" else ["cost"]
        proposed = row["E"].split("/")
        if len(proposed) != len(fields) or (len(fields) == 1 and ("G" in row or "H" in row)):
            raise ValueError(f"{card_id}: invalid stat columns")
        final = {}
        for key, column, default in zip(fields, "FGH", proposed):
            value = int(row.get(column, default))
            if value < 0 or (key == "health" and value == 0):
                raise ValueError(f"{card_id}: invalid {key}={value}")
            final[key] = value
        mana = final["cost"]
        if not card.get("token"):
            if not 1 <= mana <= 10:
                raise ValueError(f"{card_id}: invalid mana {mana}")
            if mana == 10:
                tens.append((card_id, card["type"], card["rarity"]))
            if card["type"] == "minion":
                band = bands[mana]
                total = final["attack"] + final["health"]
                if total < band[0] or (len(band) > 1 and total > band[1]):
                    exceptions.append(card_id)
        if any(final[key] != int(current[c]) for key, c in zip(fields, "FGH")):
            updates[card_id] = final
        if row.get("C", "") != current.get("J", ""):
            texts[card_id] = {"before": current.get("J", ""), "after": row.get("C", "")}
        if check and any(final[key] != card.get(key) for key in fields):
            mismatches.append(card_id)
    if sorted(tens) != [("c048", "minion", "legendary"), ("c110", "minion", "legendary")]:
        raise ValueError(f"Unexpected 10 mana cards: {tens}")
    if mismatches:
        raise ValueError(f"Stats differ from catalog: {', '.join(mismatches)}")
    return {"rows": len(quick), "changedStats": updates, "changedText": texts, "statBandExceptions": exceptions}


def check_reviewed_revision(path, result):
    if hashlib.sha256(path.read_bytes()).hexdigest() != REVIEWED_SHA256:
        raise ValueError("Workbook differs from the reviewed Ember Duel 3.0 snapshot")
    if set(result["changedText"]) != REVIEWED_DESCRIPTION_EDITS:
        raise ValueError("Description changes differ from the reviewed snapshot")
    if set(result["statBandExceptions"]) != REVIEWED_STAT_BAND_EXCEPTIONS:
        raise ValueError("Stat-band exceptions differ from the reviewed snapshot")
    if len(result["changedStats"]) != 82 or result["changedStats"]["c006"]["attack"] != 0:
        raise ValueError("Stat changes differ from the reviewed snapshot")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("workbook", type=Path, nargs="?", default=BACKEND.parent / "plan/Ember_Duel_Chinh_bai.xlsx")
    cli.add_argument("--check-catalog", action="store_true")
    cli.add_argument("--check-reviewed-revision", action="store_true")
    cli.add_argument("--json", action="store_true")
    args = cli.parse_args()
    try:
        result = review(args.workbook, args.check_catalog)
        if args.check_reviewed_revision:
            check_reviewed_revision(args.workbook, result)
    except (ValueError, KeyError, OSError) as error:
        sys.exit(str(error))
    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=True))
    else:
        print(f"{result['rows']} IDs, {len(result['changedStats'])} changed stat rows, "
              f"{len(result['changedText'])} description edits, {len(result['statBandExceptions'])} stat-band exceptions")
