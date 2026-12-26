@echo off
title WEIKAV Local Driver
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto nonode

node server.mjs
goto end

:nonode
echo.
echo  [WEIKAV Local Driver] 未检测到 Node.js。
echo  请先安装 Node.js 18 或更高版本，然后重新双击本文件。
echo.

:end
echo.
pause
