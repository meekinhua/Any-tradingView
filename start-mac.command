#!/bin/bash
# ดับเบิลคลิกเพื่อเปิด Any TradingView
cd "$(dirname "$0")" || exit 1
[ -f app/boot.py ] || { [ -f app.old/boot.py ] && mv app.old app; }  # อัปเดตค้างกลางทาง: ใช้รุ่นเดิม
PY=python/bin/python3
[ -x "$PY" ] || PY=.venv/bin/python
if [ ! -x "$PY" ]; then
  echo "กำลังเตรียม Python ครั้งแรก ..."
  python3 -m venv .venv || { echo "ใช้ตัวติดตั้งแทน: https://github.com/meekinhua/Any-tradingView#mac"; exit 1; }
fi
exec "$PY" -X utf8 app/boot.py "$@"
