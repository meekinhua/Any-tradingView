import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1] / "app"))
import addons  # noqa: E402

CODE = '//@version=6\nindicator("ทดสอบ")\nplot(close)\n'


def put(p, text=""):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, "utf-8")


def test_scripts_are_kept_as_files_and_removed(tmp_path):
    addons.pine_put(tmp_path, "EMA 9.5 ของฉัน", CODE)
    assert addons.pine(tmp_path) == [{"name": "EMA 9.5 ของฉัน", "code": CODE, "from": ""}]
    addons.pine_put(tmp_path, "EMA 9.5 ของฉัน", CODE + "//2")
    assert addons.pine(tmp_path)[0]["code"].endswith("//2")
    addons.pine_drop(tmp_path, "EMA 9.5 ของฉัน")
    assert addons.pine(tmp_path) == [] and list((tmp_path / "pine").iterdir()) == []


@pytest.mark.parametrize("name", ["../x", "a/b", "a\\b", "c:x", ".x", "_x", " ", "x.", "CON", "nul.a", "a\nb"])
def test_names_cannot_leave_the_folder(tmp_path, name):
    with pytest.raises(ValueError):
        addons.pine_put(tmp_path, name, CODE)
    with pytest.raises(ValueError):
        addons.pine_drop(tmp_path, name)
    assert not (tmp_path / "pine").exists()


def test_plugins_load_in_order_and_bad_ones_are_told(tmp_path):
    for f in ("b.js", "a.js", "a.css", "_off.js", "note.md", "pine/ของเสริม.pine"):
        put(tmp_path / "plugins/one" / f, CODE)
    put(tmp_path / "plugins/two/plugin.json", json.dumps({"name": "สอง", "files": ["z.js", "../../secret.js", "no.js"]}))
    put(tmp_path / "plugins/two/z.js"), put(tmp_path / "secret.js")
    put(tmp_path / "plugins/off/plugin.json", '{"off": true}'), put(tmp_path / "plugins/off/x.js")
    put(tmp_path / "plugins/bad/plugin.json", "{"), put(tmp_path / "plugins/_no/x.js"), put(tmp_path / "indicators/i.js")
    out, bad = addons.files(tmp_path)
    assert [p.relative_to(tmp_path).as_posix() for p in out] == ["indicators/i.js", "plugins/one/a.css", "plugins/one/a.js", "plugins/one/b.js", "plugins/two/z.js"]
    assert len(bad) == 3 and any("bad" in b for b in bad) and any("secret" in b for b in bad)
    assert addons.pine(tmp_path)[0]["from"] == "one"
    addons.pine_put(tmp_path, "ของเสริม", CODE + "//mine")
    assert [(s["from"], s["code"][-6:]) for s in addons.pine(tmp_path)] == [("", "//mine")]


def test_no_folder(tmp_path):
    assert addons.files(None) == ([], []) and addons.pine(None) == [] and addons.files(tmp_path / "x") == ([], [])
