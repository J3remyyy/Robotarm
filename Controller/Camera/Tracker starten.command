#!/bin/bash
# Doppelklick im Finder startet den Zwei-Kamera-Tracker und öffnet den Browser.
# Zum Beenden einfach dieses Terminal-Fenster schließen.
cd "$(dirname "$0")" || exit 1

# Läuft schon einer? Dann nur den Browser öffnen.
if curl -s -m 1 http://localhost:8001/position >/dev/null 2>&1; then
  open "http://localhost:8001"
  exit 0
fi

# Beim allerersten Start Python-Umgebung einrichten
if [ ! -x .venv/bin/python ]; then
  echo "Richte einmalig alles ein (dauert etwa eine Minute) ..."
  python3 -m venv .venv && .venv/bin/pip install -q -r requirements.txt || {
    echo "Einrichtung fehlgeschlagen."; read -r -p "Enter zum Schließen"; exit 1; }
fi

echo "Greifer-Tracker läuft. Dieses Fenster offen lassen – schließen beendet den Tracker."
echo
.venv/bin/python dual_tracker.py
