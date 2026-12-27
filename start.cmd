@echo off
setlocal
cd /d "%~dp0"
docker info >nul 2>&1
if errorlevel 1 (
  echo Start Docker Desktop in Linux container mode and try again.
  goto error
)
if not exist ".env" (
  docker run --rm --mount "type=bind,source=%CD%,target=/project" -w /project node:24.16.0-alpine node tools/setup.js
  if errorlevel 1 goto error
)
docker compose -f compose.yaml -p rvb-kro up --build -d --wait --wait-timeout 120
if errorlevel 1 goto error
echo RVB-KRO is ready at http://127.0.0.1:8087
if /I not "%~1"=="--no-browser" start "" "http://127.0.0.1:8087"
exit /b 0
:error
echo Startup failed. Check Docker Desktop, ports 8087 and 8447, and README.md.
if /I not "%~1"=="--no-browser" pause
exit /b 1
