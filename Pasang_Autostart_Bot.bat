@echo off
setlocal
cd /d "%~dp0"

echo ====================================================
echo   Pasang Autostart Bot WhatsApp BAZNAS
echo ====================================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$startup = [Environment]::GetFolderPath('Startup');" ^
  "$lnkPath = Join-Path $startup 'Bot_WA_BAZNAS.lnk';" ^
  "$target = Join-Path '%~dp0' 'Jalankan_Bot_BAZNAS.bat';" ^
  "$wsh = New-Object -ComObject WScript.Shell;" ^
  "$sc = $wsh.CreateShortcut($lnkPath);" ^
  "$sc.TargetPath = $target;" ^
  "$sc.WorkingDirectory = '%~dp0';" ^
  "$sc.WindowStyle = 7;" ^
  "$sc.Description = 'Auto-jalankan Bot WA BAZNAS saat Windows menyala';" ^
  "$sc.Save();" ^
  "Write-Host '[BERHASIL] Autostart sudah dipasang di:' -ForegroundColor Green;" ^
  "Write-Host ('           ' + $lnkPath) -ForegroundColor Cyan;"

echo.
echo Setiap kali Windows menyala dan masuk desktop, bot otomatis berjalan (minimized di taskbar).
echo Jika ingin menonaktifkan nanti, jalankan Hapus_Autostart_Bot.bat.
echo.
pause
