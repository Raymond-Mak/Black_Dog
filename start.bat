@echo off
cd /d "%~dp0backend"
start "backend" npm run dev

cd /d "%~dp0frontend"
start "frontend" npm run dev