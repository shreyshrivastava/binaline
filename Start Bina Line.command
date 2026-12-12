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

IP=$(ipconfig getifaddr en0 || ipconfig getifaddr en1)
export HOST_IP="$IP"
HOST_IP="$IP" docker compose up -d || { echo "Could not start Bina Line."; read -r -p "Press Enter to close."; exit 1; }

echo "Waiting for the app (the first start downloads the AI models and can take several minutes)..."
until curl -s -o /dev/null http://localhost:3000; do sleep 3; done

open -a "Google Chrome" "http://localhost:3000/#staff" 2>/dev/null || open "http://localhost:3000/#staff"
echo
echo "Bina Line is running."
echo "  Kiosk (this computer):  http://localhost:3000"
[ -n "$IP" ] && echo "  Staff phone:            http://$IP:3000/#staff"
[ -n "$IP" ] && echo "  Hall TV:                http://$IP:3000/#display"
echo
read -r -p "Press Enter to stop Bina Line at the end of the day. " _
docker compose down
