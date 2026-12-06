@echo off
net session >nul 2>&1
if %errorLevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall delete rule name="Starisland LAN Collaboration" >nul 2>&1
netsh advfirewall firewall add rule name="Starisland LAN Collaboration" dir=in action=allow protocol=TCP localport=18800 profile=any
echo.
echo [SUCCESS] Firewall TCP 18800 inbound rule has been added!
pause
