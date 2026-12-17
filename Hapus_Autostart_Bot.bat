@echo off
setlocal

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$startup = [Environment]::GetFolderPath('Startup');" ^
  "$lnkPath = Join-Path $startup 'Bot_WA_BAZNAS.lnk';" ^
  "if (Test-Path $lnkPath) {" ^
  "  Remove-Item $lnkPath -Force;" ^
  "  Write-Host '[BERHASIL] Autostart Bot_WA_BAZNAS sudah dihapus.' -ForegroundColor Green;" ^
  "} else {" ^
  "  Write-Host '[INFO] Autostart tidak ditemukan atau sudah dihapus.' -ForegroundColor Yellow;" ^
  "}"

echo.
pause
