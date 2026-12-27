@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" exit /b 0
docker compose -f compose.yaml -p rvb-kro stop
if errorlevel 1 exit /b 1
echo RVB-KRO stopped. Data saved.
