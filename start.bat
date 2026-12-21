@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Bitte zuerst build.bat ausfuehren oder "npm install" starten.
  pause
  exit /b 1
)
call npm start
