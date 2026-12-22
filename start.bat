@echo off
cd /d "%~dp0"
if not exist node_modules call npm install
start "" http://localhost:5173
node serve.mjs
