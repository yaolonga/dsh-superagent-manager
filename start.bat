@echo off
cd /d "%~dp0"
node dist\server\cli.mjs %*
