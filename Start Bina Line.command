#!/bin/bash
# Double-click to start Bina Line on a Mac. Keep this window open while the hospital is using it.
cd "$(dirname "$0")" || exit 1
echo "Starting Bina Line..."

if ! command -v docker >/dev/null; then
  echo "Docker Desktop is not installed. Install it from https://www.docker.com/products/docker-desktop/ and try again."
  read -r -p "Press Enter to close." ; exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo "Opening Docker Desktop..."
  open -a Docker
  for i in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || { echo "Docker did not start. Open Docker Desktop yourself, then double-click this file again."; read -r -p "Press Enter to close."; exit 1; }
fi

export PORT="${PORT:-3000}"
# Another program on the port would answer the wait below and open the wrong app
if ! docker compose ps -q web 2>/dev/null | grep -q . && lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is already used by another program ($(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN | awk 'NR==2{print $1}')). Close it, then double-click this file again."
  read -r -p "Press Enter to close." ; exit 1
fi

IP=$(ipconfig getifaddr en0 || ipconfig getifaddr en1)
export HOST_IP="$IP"
HOST_IP="$IP" docker compose up -d --build || { echo "Could not start Bina Line."; read -r -p "Press Enter to close."; exit 1; }

echo "Waiting for the app (the first start downloads the AI models and can take several minutes)..."
until curl -s -o /dev/null http://localhost:$PORT; do sleep 3; done

# three tabs: kiosk, staff screen, hall TV (a new install opens on setup in each)
open -a "Google Chrome" "http://localhost:$PORT/" "http://localhost:$PORT/#staff" "http://localhost:$PORT/#display" 2>/dev/null || open "http://localhost:$PORT/#staff"
echo
echo "Bina Line is running."
echo "  Kiosk (this computer):  http://localhost:$PORT"
[ -n "$IP" ] && echo "  Staff phone:            http://$IP:$PORT/#staff"
[ -n "$IP" ] && echo "  Hall TV:                http://$IP:$PORT/#display"
echo
read -r -p "Press Enter to stop Bina Line at the end of the day. " _
docker compose down
