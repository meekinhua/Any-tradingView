"""ของที่ผู้ใช้เสียบเพิ่มในโฟลเดอร์ custom: ตัวชี้วัด (.js), ของเสริมทั้งโฟลเดอร์ (plugins), สคริปต์ Pine (.pine)"""
import json
import os
import re
from pathlib import Path

LIMIT = 600_000
BAD = re.compile(r'[\\/:*?"<>|\x00-\x1f]')
DEVICE = re.compile(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", re.I)


def _on(folder, *ends):
    return sorted((p for p in folder.glob("*") if p.is_file() and p.suffix.lower() in ends and p.name[0] not in "_."), key=lambda p: p.name.lower()) if folder.is_dir() else []


def plugins(custom):
    """[(โฟลเดอร์, plugin.json)] ข้ามโฟลเดอร์ที่ขึ้นต้นด้วย _ หรือปิดไว้ด้วย "off": true"""
    found, bad = [], []
    root = custom / "plugins" if custom else None
    for d in sorted(p for p in root.iterdir() if p.is_dir() and p.name[0] not in "_.") if root and root.is_dir() else []:
        info = {}
        try:
            if (d / "plugin.json").exists():
                info = json.loads((d / "plugin.json").read_text("utf-8-sig"))
                if not isinstance(info, dict):
                    raise ValueError("ต้องเป็น { ... }")
        except (OSError, ValueError) as e:
            bad.append(f"plugins/{d.name}/plugin.json: {e}")
            continue
        if info.get("off") is not True:
            found.append((d, info))
    return found, bad


def files(custom):
    """ไฟล์ .js/.css ที่หน้ากราฟต้องโหลด เรียงตามลำดับ และเรื่องที่ต้องบอกผู้ใช้"""
    if not custom:
        return [], []
    out = _on(custom / "indicators", ".js")
    more, bad = plugins(custom)
    for d, info in more:
        names = info.get("files")
        if names is None:
            out += _on(d, ".css") + _on(d, ".js")
        else:
            for n in names if isinstance(names, list) else []:
                p = (d / str(n)).resolve()
                if p.is_file() and p.is_relative_to(d.resolve()) and p.suffix.lower() in (".js", ".css"):
                    out.append(d / p.relative_to(d.resolve()))
                else:
                    bad.append(f"plugins/{d.name}: ไม่พบไฟล์ {n}")
        out += _on(d / "indicators", ".js")
    return out, bad


def pine(custom):
    """สคริปต์ทั้งหมด: ของผู้ใช้มาก่อน ชื่อซ้ำกับของในของเสริมใช้ของผู้ใช้"""
    out = {}
    for d, owner in [(custom / "pine", "")] + [(d / "pine", info.get("name") or d.name) for d, info in plugins(custom)[0]] if custom else []:
        for p in _on(d, ".pine", ".txt"):
            if p.stem not in out and p.stat().st_size <= LIMIT * 4:
                out[p.stem] = {"name": p.stem, "code": p.read_text("utf-8-sig", errors="replace"), "from": str(owner)}
    return list(out.values())


def _path(custom, name):
    if not custom:
        raise ValueError("โปรแกรมนี้ไม่มีโฟลเดอร์ custom ให้เก็บ")
    name = name.strip()
    if not name or name[0] in "._" or name[-1] == "." or BAD.search(name) or DEVICE.fullmatch(name):
        raise ValueError('ตั้งชื่อนี้ไม่ได้ อย่าขึ้นต้นด้วย . หรือ _ และอย่าใช้ \\ / : * ? " < > |')
    return custom / "pine" / f"{name}.pine"


def pine_put(custom, name, code):
    p = _path(custom, name)
    if not code.strip():
        raise ValueError("ยังไม่มีโค้ด")
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f"_{p.name}.tmp")
    tmp.write_text(code, "utf-8", newline="\n")
    os.replace(tmp, p)


def pine_drop(custom, name):
    p = _path(custom, name)
    for f in (p, p.with_suffix(".txt") if p.suffix == ".pine" else p):
        Path(f).unlink(missing_ok=True)
