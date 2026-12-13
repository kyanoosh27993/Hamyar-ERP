@echo off
rem ASCII-named copy of the Persian-named diagnostic script (Tashkhis-Moshkel.bat)
rem This file only prints ASCII text so it renders correctly in every CMD font.
chcp 65001 >nul
title Hamyar-ERP Diagnostics
cd /d "%~dp0"
echo.
echo ============================================================
echo   Hamyar-ERP - Diagnostic tool (v1.2.0)
echo ============================================================
echo.
echo This tool checks:
echo   1) required files next to HamyarERP.exe (dist folder, .env)
echo   2) which program, if any, is using the configured port
echo   3) whether the ERP server answers the health check
echo.
echo It writes a full report (with Persian explanations) to:
echo     logs\diagnose-report.txt
echo.
echo Running diagnostics... please wait a few seconds.
echo.
"HamyarERP.exe" --diagnose
echo.
echo If Notepad did not open automatically, the report is at:
echo     logs\diagnose-report.txt
start "" notepad.exe "logs\diagnose-report.txt"
echo.
pause
