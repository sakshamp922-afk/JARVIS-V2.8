@echo off
title J.A.R.V.I.S  MARK XL
cd /d "%~dp0"
python main.py %*
if errorlevel 1 pause
