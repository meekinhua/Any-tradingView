import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1] / "app"))
from providers import DemoProvider  # noqa: E402
from server import create_app  # noqa: E402

BASE = "http://127.0.0.1"
OK = {"origin": BASE, "x-chart": "1"}
M = {"id": "mark_001", "symbol": "XAUUSD", "side": "buy", "tf": "M5", "entry": {"t": 1000, "p": 10.5}, "seen": 2000}


def client(path):
    return TestClient(create_app(DemoProvider(), marks=path), base_url=BASE)


def test_marks_save_update_delete(tmp_path):
    f = tmp_path / "marks.json"
    c = client(f)
    made = c.post("/api/marks", json=M, headers=OK).json()["made"]
    done = {**M, "exit": {"t": 3000, "p": 12}, "exitTf": "M15", "why": "ย่อจบ"}
    r = c.post("/api/marks", json={**done, "made": 1}, headers=OK)
    assert r.status_code == 200 and r.json()["made"] == made  # เวลาที่จิ้มแก้ย้อนหลังไม่ได้
    assert [m["why"] for m in client(f).get("/api/marks").json()] == ["ย่อจบ"]  # เปิดใหม่ยังอยู่
    assert c.post("/api/marks/delete", json={"id": M["id"]}, headers=OK).status_code == 200
    assert json.loads(f.read_text("utf-8")) == []


def test_marks_reject(tmp_path):
    f = tmp_path / "marks.json"
    c = client(f)
    assert c.post("/api/marks", json=M).status_code == 403
    assert c.post("/api/marks", json=M, headers={**OK, "origin": "http://evil.example"}).status_code == 403
    for bad in ({"tf": "M7"}, {"side": "x"}, {"entry": {"t": 0, "p": 1}}, {"exit": {"t": 500, "p": 1}, "exitTf": "M5"}, {"exit": {"t": 5000, "p": 1}}, {"id": "../x"}):
        assert c.post("/api/marks", json={**M, **bad}, headers=OK).status_code in (400, 422), bad
    assert c.get("/api/marks").json() == [] and not f.exists()


def test_marks_broken_file_kept(tmp_path):
    f = tmp_path / "marks.json"
    f.write_text("{oops", "utf-8")
    assert client(f).get("/api/marks").json() == []
    assert [p.read_text("utf-8") for p in tmp_path.glob("marks.broken-*.json")] == ["{oops"]


def test_marks_replay_fields(tmp_path):
    f = tmp_path / "marks.json"
    c = client(f)
    old = c.post("/api/marks", json=M, headers=OK)
    assert old.status_code == 200
    more = {"id": "mark_002", "sl": 9.5, "replay": True, "at": 1500, "exitAt": None}
    assert c.post("/api/marks", json={**M, **more}, headers=OK).status_code == 200
    a, b = client(f).get("/api/marks").json()
    assert (a["replay"], a["sl"], b["replay"], b["sl"], b["at"]) == (False, None, True, 9.5, 1500)
