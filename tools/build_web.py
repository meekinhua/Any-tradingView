"""สร้างรุ่นเว็บ (ไฟล์นิ่งล้วน วางที่ไหนก็ได้): python tools/build_web.py [โฟลเดอร์ปลายทาง]"""
import hashlib
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist" / "web"


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(ROOT / "app" / "static", OUT)
    for f in ("sources.js", "backend.js", "install.js"):
        shutil.copy(ROOT / "web" / f, OUT / f)
    config = json.loads((ROOT / "app" / "config.json").read_text("utf-8"))
    info = {"version": (ROOT / "app" / "VERSION").read_text("utf-8").strip(), "repo": config["repo"], "exness_link": config["exness_link"],
            "notes": (ROOT / "docs" / "WHATSNEW.txt").read_text("utf-8").strip()}
    (OUT / "about.js").write_text(f"const APP = {json.dumps(info, ensure_ascii=False)};\n", "utf-8")
    html = (OUT / "index.html").read_text("utf-8")
    head = '<link rel="icon" href="data:,">'
    custom = '<script src="custom/list.js"></script>'
    first = '<script src="vendor/klinecharts.min.js">'
    assert html.count(head) == html.count(custom) == html.count(first) == 1
    html = html.replace(head, '<link rel="icon" href="icon-192.png"><link rel="apple-touch-icon" href="icon-apple.png"><meta name="apple-mobile-web-app-title" content="Any TV"><link rel="manifest" href="app.webmanifest"><meta name="theme-color" content="#ffffff">'
                              '<meta name="description" content="กราฟราคาแบบ real-time ทอง หุ้น คริปโต เปิดลิงก์ใช้ได้เลย รันในเครื่องคุณ">')
    assert html.count("</body>") == 1
    html = html.replace("</body>", '<script src="install.js"></script></body>').replace(custom, "").replace(first, '<script src="about.js"></script><script src="sources.js"></script><script src="backend.js"></script>' + first)
    (OUT / "index.html").write_text(html, "utf-8")
    (OUT / "app.webmanifest").write_text(json.dumps({"name": "Any TradingView", "short_name": "Any TV", "lang": "th", "description": "กราฟราคาแบบ real-time ทอง หุ้น คริปโต", "categories": ["finance"], "start_url": "./", "scope": "./", "display": "standalone", "background_color": "#ffffff", "theme_color": "#ffffff",
                                                     "icons": [{"src": f"icon-{n}.png", "sizes": f"{n}x{n}", "type": "image/png"} for n in (192, 512)]
                                                     + [{"src": f"icon-full-{n}.png", "sizes": f"{n}x{n}", "type": "image/png", "purpose": "maskable"} for n in (192, 512)],
                                                     "screenshots": [{"src": "mobile.png", "sizes": "420x855", "type": "image/png", "form_factor": "narrow", "label": "กราฟบนมือถือ"}]}, ensure_ascii=False), "utf-8")
    for f in ("icon-192", "icon-512", "icon-full-192", "icon-full-512", "icon-apple", "mobile"):
        shutil.copy(ROOT / "docs" / "img" / f"{f}.png", OUT)
    files = sorted(p.relative_to(OUT).as_posix() for p in OUT.rglob("*") if p.is_file())
    mark = hashlib.sha256(b"".join((OUT / f).read_bytes() for f in files)).hexdigest()[:12]
    sw = (ROOT / "web" / "sw.js").read_text("utf-8")
    listed = ["./"] + [f for f in files if f != "index.html"]
    (OUT / "sw.js").write_text(sw.replace("__BUILD__", f"{info['version']}-{mark}").replace("__FILES__", json.dumps(listed)), "utf-8")
    (OUT / ".nojekyll").write_text("")
    print(f"web {info['version']}-{mark}: {len(files) + 1} ไฟล์ -> {OUT}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
