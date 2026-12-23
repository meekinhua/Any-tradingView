#!/bin/bash
# ติดตั้ง Any TradingView บน Mac: curl -fsSL https://github.com/meekinhua/Any-tradingView/releases/latest/download/install-mac.sh | bash
set -euo pipefail
main() {
  local dir="${ATV_DIR:-$HOME/AnyTradingView}" arch=arm64 tmp
  if [ "$(uname -m)" = x86_64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" != 1 ]; then arch=x64; fi
  local url="${ATV_URL:-https://github.com/meekinhua/Any-tradingView/releases/latest/download/AnyTradingView-Mac-$arch.tar.gz}"
  tmp="$(mktemp -d)"; trap "rm -rf '$tmp'" EXIT
  echo; echo "  Any TradingView  กำลังติดตั้งให้ ใช้เวลาประมาณ 1-2 นาที"; echo
  echo "  [1/3] ดาวน์โหลด"
  curl -L --fail --retry 3 --progress-bar -o "$tmp/app.tar.gz" "$url" || { echo "  ดาวน์โหลดไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองใหม่"; exit 1; }
  echo "  [2/3] แตกไฟล์"; tar -xzf "$tmp/app.tar.gz" -C "$tmp"
  echo "  [3/3] ติดตั้ง"
  local new="$tmp/AnyTradingView"; mkdir -p "$dir/custom"
  # app และ python แทนที่ทั้งโฟลเดอร์; custom เติมเฉพาะไฟล์ที่ยังไม่มี; data ไม่แตะ
  rm -rf "$dir/python" "$dir/app"; mv "$new/python" "$new/app" "$dir/"
  cp -Rn "$new/custom/." "$dir/custom/" || true
  find "$new" -maxdepth 1 -type f -exec cp {} "$dir/" \;
  chmod +x "$dir/start-mac.command"
  "$dir/python/bin/python3" -X utf8 "$dir/app/boot.py" --shortcut
  echo; echo "  เสร็จแล้ว ครั้งต่อไปดับเบิลคลิก Any TradingView บน Desktop"
  [ -n "${ATV_NOSTART:-}" ] || open "$dir/start-mac.command"
}
main
