@echo off
chcp 65001 >nul
title Ve'a
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js est necessaire : https://nodejs.org & pause & exit /b 1)
node serveur.mjs --ouvrir || pause
