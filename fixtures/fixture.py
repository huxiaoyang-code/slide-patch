"""Repeatable, synthetic PPTX import fixture and strict edit oracle for SlidePatch."""
import argparse
import hashlib
import io
import json
from datetime import datetime
from pathlib import Path
import zipfile
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
BASE = HERE / "external-20.pptx"
CHECKSUMS = HERE / "external-20.sha256.json"
TARGET_PART = "ppt/slides/slide8.xml"
TARGET_NAME = "SP_CASE_08_EDIT"
BEFORE = "本周已完成系统升级的门店占比达到"
AFTER = "门店升级进度为"
PERCENT = "80%"
NS = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main",
      "a": "http://schemas.openxmlformats.org/drawingml/2006/main"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def build():
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Inches, Pt

    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13 + 1/3), Inches(7.5)
    props = prs.core_properties
    props.title = "SlidePatch · Synthetic regression input"
    props.author = props.last_modified_by = "SlidePatch fixture"
    props.created = props.modified = datetime(2026, 1, 1)

    def line(slide, name, top, chunks, size=20):
        shape = slide.shapes.add_textbox(Inches(.75), Inches(top), Inches(11.85), Inches(.78))
        shape.name = name
        frame = shape.text_frame
        frame.auto_size = None
        paragraph = frame.paragraphs[0]
        for text, color, bold in chunks:
            run = paragraph.add_run()
            run.text = text
            font = run.font
            font.name, font.size, font.bold = "Microsoft YaHei", Pt(size), bold
            font.color.rgb = RGBColor.from_string(color)

    for page in range(1, 21):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        sid = f"SP_CASE_{page:02d}"
        line(slide, sid + "_HEAD", .45, [(f"门店升级测试记录  /  {page:02d}", "172B4D", True)], 28)
        # Page 18 intentionally repeats page 8. Global find-and-replace must fail.
        if page in (8, 18):
            line(slide, sid + "_EDIT", 1.65, [
                ("统计结果：", "43526B", False),
                (BEFORE, "172B4D", False),
                (PERCENT, "08795D", True),
                ("。", "172B4D", False),
            ])
        else:
            line(slide, sid + "_KEEP", 1.65, [
                ("回归样本  ", "43526B", False),
                (f"CASE-{page:02d}", "08795D", True),
                ("  本页内容应原样保留。", "172B4D", False),
            ])
        line(slide, sid + "_NEIGHBOR", 2.48, [("供应商将在周四提供修复包。", "172B4D", False)])
        for index in range(15):
            bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(.85 + index * .76),
                                         Inches(3.55), Inches(.66), Inches(.42))
            bar.name = f"{sid}_BAR_{index+1:02d}"
            bar.fill.solid()
            bar.fill.fore_color.rgb = RGBColor.from_string("08795D" if index < 12 else "D3E2DF")
            bar.line.fill.background()
        box = slide.shapes.add_table(2, 3, Inches(.85), Inches(4.5), Inches(11.3), Inches(1.3))
        box.name = sid + "_TABLE"
        for row, values in enumerate([["计划门店", "完成门店", "完成率"], ["15", "12", PERCENT]]):
            for col, value in enumerate(values):
                box.table.cell(row, col).text = value
        line(slide, sid + "_TERMINAL", 6.45, [(f"回归夹具 · 虚构数据 · {page:02d}/20", "43526B", False)], 14)

    buf = io.BytesIO()
    prs.save(buf)
    # Normalize ZIP headers and order to avoid recording the machine's clock.
    out = io.BytesIO()
    with zipfile.ZipFile(buf) as package, zipfile.ZipFile(out, "w") as archive:
        for path in sorted(package.namelist()):
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.create_system = 0
            archive.writestr(info, package.read(path), zipfile.ZIP_DEFLATED, compresslevel=9)
    raw = out.getvalue()
    reopened = Presentation(io.BytesIO(raw))
    require(len(reopened.slides) == 20, "PPTX reader did not find 20 slides")
    for i, slide in enumerate(reopened.slides, 1):
        require(str(slide.part.partname) == f"/ppt/slides/slide{i}.xml", "unexpected slide order")
        require(len(slide.shapes) == 20, "unexpected object count")
    return raw


def parts(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        paths = [p for p in z.namelist() if not p.endswith("/")]
        require(len(paths) == len(set(paths)), "duplicate part")
        require(sum(i.file_size for i in z.infolist()) < 16 * 1024 * 1024, "oversized fixture")
        entries = {p: z.read(p) for p in paths}
    for path, data in entries.items():
        if path.endswith((".xml", ".rels")):
            ET.fromstring(data)
    slides = ET.fromstring(entries["ppt/presentation.xml"]).findall("p:sldIdLst/p:sldId", NS)
    require(len(slides) == 20, "not a 20-slide deck")
    return entries


def sha(data):
    return hashlib.sha256(data).hexdigest()


def hashes(raw, entries):
    return {"file": sha(raw), "parts": {p: sha(data) for p, data in sorted(entries.items())}}


def text_node(root):
    shapes = [shape for shape in root.findall(".//p:sp", NS)
              if shape.find("p:nvSpPr/p:cNvPr", NS).get("name") == TARGET_NAME]
    require(len(shapes) == 1, "missing or ambiguous shape")
    runs = shapes[0].findall("p:txBody/a:p/a:r/a:t", NS)
    require(len(runs) == 4 and runs[2].text == PERCENT, "locked value or run structure changed")
    return runs[1]


def verify_export(original, exported):
    require(original.keys() == exported.keys(), "package parts added or removed")
    changed = sorted(p for p in original if original[p] != exported[p])
    require(changed == [TARGET_PART], f"expected only slide 8, got {changed}")
    ref, got = [ET.fromstring(doc[TARGET_PART]) for doc in (original, exported)]
    require(text_node(ref).text == BEFORE, "baseline mismatch")
    require(text_node(got).text == AFTER, "incorrect replacement")
    text_node(ref).text = AFTER
    canonical = lambda node: ET.canonicalize(ET.tostring(node, encoding="unicode"))
    require(canonical(ref) == canonical(got), "unexpected slide 8 XML changes")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--build", action="store_true", help="rebuild synthetic baseline")
    action.add_argument("--check", type=Path, help="verify the specified SlidePatch export")
    args = parser.parse_args()
    if args.build:
        payload = build()
        table = hashes(payload, parts(payload))
        BASE.write_bytes(payload)
        CHECKSUMS.write_text(json.dumps(table, indent=2) + chr(10), encoding="utf-8", newline="")
    data = BASE.read_bytes()
    original = parts(data)
    require(hashes(data, original) == json.loads(CHECKSUMS.read_text(encoding="utf-8")),
            "baseline SHA-256 mismatch")
    require(text_node(ET.fromstring(original[TARGET_PART])).text == BEFORE, "missing target")
    print(f"BASE OK / 20 slides / {len(original)} parts / SHA-256 {sha(data)}")
    if args.check:
        verify_export(original, parts(args.check.read_bytes()))
        print("EXPORT OK / only slide8.xml changed / target run verified / 19 other slides unchanged")


if __name__ == "__main__":
    main()
