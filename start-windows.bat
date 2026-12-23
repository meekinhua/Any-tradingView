@echo off
chcp 65001 >nul
title Any TradingView
cd /d "%~dp0"
if not exist "app\boot.py" if exist "app.old\boot.py" ren app.old app
if not exist "app\boot.py" (
  echo.
  echo   ยังไม่ได้แตกไฟล์ ZIP: คลิกขวาที่ไฟล์ ZIP เลือก Extract All ก่อน แล้วเปิดไฟล์นี้ใหม่
  echo   Please extract the ZIP file first.
  pause
  exit /b 1
)
set "PY=python\python.exe"
if not exist "%PY%" set "PY=.venv\Scripts\python.exe"
if not exist "%PY%" (
  echo   กำลังเตรียม Python ครั้งแรก ...
  py -3 -m venv .venv 2>nul || python -m venv .venv 2>nul
)
if not exist "%PY%" (
  echo.
  echo   เครื่องนี้ยังไม่มี Python ใช้ตัวติดตั้งแทน ง่ายกว่า:
  echo   https://github.com/meekinhua/Any-tradingView#windows
  pause
  exit /b 1
)
"%PY%" -X utf8 app\boot.py %*
if errorlevel 1 pause
