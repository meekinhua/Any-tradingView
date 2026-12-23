@echo off
chcp 65001 >nul
setlocal
set "BAD="
title Any TradingView Setup
set "DIR=%LOCALAPPDATA%\AnyTradingView"
if defined ATV_DIR set "DIR=%ATV_DIR%"
set "URL=https://github.com/meekinhua/Any-tradingView/releases/latest/download/AnyTradingView-Windows.zip"
if defined ATV_URL set "URL=%ATV_URL%"
set "TMPD=%TEMP%\atv-setup-%RANDOM%%RANDOM%"
echo.
echo   Any TradingView  กำลังติดตั้งให้ ใช้เวลาประมาณ 1-2 นาที
echo.
echo   [1/3] ดาวน์โหลด
mkdir "%TMPD%"
cd /d "%TMPD%"
curl.exe -L --fail --retry 3 --progress-bar -o app.zip "%URL%"
if errorlevel 1 (
  echo   ดาวน์โหลดไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วเปิดไฟล์นี้ใหม่
  pause
  exit /b 1
)
echo   [2/3] แตกไฟล์
"%SystemRoot%\System32\tar.exe" -xf app.zip
if not exist "AnyTradingView\app\boot.py" (
  echo   ไฟล์ที่โหลดมาไม่ครบ เปิดไฟล์นี้ใหม่อีกครั้ง
  pause
  exit /b 1
)
if exist "%DIR%\python" (
  if exist "%DIR%\python.old" rmdir /s /q "%DIR%\python.old"
  ren "%DIR%\python" python.old 2>nul
)
if exist "%DIR%\python" (
  echo   โปรแกรมเปิดค้างอยู่ ปิดหน้าต่าง Any TradingView ก่อน แล้วเปิดไฟล์นี้ใหม่
  pause
  exit /b 1
)
echo   [3/3] ติดตั้ง
rem app และ python แทนที่ทั้งโฟลเดอร์; custom เติมเฉพาะไฟล์ที่ยังไม่มี; data ไม่แตะ
robocopy "AnyTradingView\python" "%DIR%\python" /E /MT /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 set "BAD=1"
robocopy "AnyTradingView\app" "%DIR%\app" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 set "BAD=1"
robocopy "AnyTradingView\custom" "%DIR%\custom" /E /XC /XN /XO /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 set "BAD=1"
robocopy "AnyTradingView" "%DIR%" /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 set "BAD=1"
if defined BAD (
  echo   เขียนไฟล์ไม่สำเร็จ พื้นที่ดิสก์อาจเต็ม
  pause
  exit /b 1
)
cd /d "%DIR%"
if exist python.old rmdir /s /q python.old
rmdir /s /q "%TMPD%" 2>nul
"python\python.exe" -X utf8 app\boot.py --shortcut
if errorlevel 1 (
  echo   ติดตั้งไม่สำเร็จ ลองเปิดไฟล์นี้ใหม่อีกครั้ง
  pause
  exit /b 1
)
echo.
echo   เสร็จแล้ว ครั้งต่อไปดับเบิลคลิกไอคอน Any TradingView บนหน้าจอ
if defined ATV_NOSTART exit /b 0
start "Any TradingView" /min cmd /c ".\start-windows.bat"
timeout /t 5 >nul
