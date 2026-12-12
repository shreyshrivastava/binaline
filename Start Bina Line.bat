@echo off
rem Double-click to start Bina Line on Windows. Keep this window open while the hospital is using it.
cd /d "%~dp0"
echo Starting Bina Line...

where docker >nul 2>nul || (echo Docker Desktop is not installed. Install it from https://www.docker.com/products/docker-desktop/ & pause & exit /b 1)
docker info >nul 2>nul
if errorlevel 1 (
  echo Opening Docker Desktop...
  start "" "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  for /l %%i in (1,1,60) do (docker info >nul 2>nul && goto docker_ok & timeout /t 2 >nul)
  docker info >nul 2>nul || (echo Docker did not start. Open Docker Desktop yourself, then try again. & pause & exit /b 1)
)
:docker_ok

for /f %%a in ('powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.PrefixOrigin -eq 'Dhcp' } | Select-Object -First 1).IPAddress"') do set HOST_IP=%%a
docker compose up -d --build || (echo Could not start Bina Line. & pause & exit /b 1)

echo Waiting for the app (the first start downloads the AI models and can take several minutes)...
:wait
curl -s -o nul http://localhost:3000 || (timeout /t 3 >nul & goto wait)

start "" chrome "http://localhost:3000/" "http://localhost:3000/#staff" "http://localhost:3000/#display" || start "" "http://localhost:3000/#staff"
echo.
echo Bina Line is running.
echo   Kiosk (this computer):  http://localhost:3000
echo   Staff phone:            http://%HOST_IP%:3000/#staff
echo   Hall TV:                http://%HOST_IP%:3000/#display
echo.
echo Press any key to stop Bina Line at the end of the day.
pause >nul
docker compose down
