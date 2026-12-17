@echo off
title Bot WhatsApp BAZNAS - Auto Balas Bukti Transfer
cd /d "%~dp0"

set "NODE_BIN=node"
if exist "%~dp0node.exe" (
    set "NODE_BIN=%~dp0node.exe"
)

if not exist "node_modules" (
    where npm >nul 2>&1
    if %errorlevel% neq 0 (
        echo [ERROR] Folder node_modules tidak ditemukan dan npm belum terpasang.
        echo Pastikan menyalin seluruh folder Bot_WA_BAZNAS beserta isinya.
        pause
        exit /b 1
    )
    echo [1/2] Menginstall komponen Bot WhatsApp pertama kali...
    call npm install
    if %errorlevel% neq 0 (
        echo [GAGAL] npm install gagal.
        pause
        exit /b 1
    )
)

echo Menjalankan Bot WhatsApp BAZNAS (Mode Portabel)...
echo (Tekan Ctrl+C untuk menghentikan bot)
echo.
"%NODE_BIN%" index.js
pause
