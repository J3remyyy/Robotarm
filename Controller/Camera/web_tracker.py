"""Grüner Kamera-Tracker im Browser.

Start:  .venv/bin/python web_tracker.py   ->   http://localhost:8000
Python (OpenCV) verarbeitet die Kamera, index.html zeigt das Ergebnis an.
"""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np

from green_tracker import CAMERA_INDEX, MIN_AREA, find_green_objects

HERE = Path(__file__).parent
PORT = 8000

settings = {"h_min": 35, "h_max": 85, "s_min": 80, "v_min": 50, "min_area": MIN_AREA}
state = {"video": None, "mask": None, "objects": []}
lock = threading.Lock()


def camera_loop():
    cap = cv2.VideoCapture(CAMERA_INDEX)
    if not cap.isOpened():
        print("Kamera konnte nicht geöffnet werden (macOS: Kamerazugriff erlauben).")
        return
    while True:
        ok, frame = cap.read()
        if not ok:
            time.sleep(0.05)
            continue
        frame = cv2.flip(frame, 1)
        s = dict(settings)
        lower = np.array([s["h_min"], s["s_min"], s["v_min"]])
        upper = np.array([s["h_max"], 255, 255])
        objects, mask = find_green_objects(frame, lower, upper, s["min_area"])

        out = []
        for i, o in enumerate(objects, 1):
            x, y, w, h = o["bbox"]
            cx, cy = o["center"]
            cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
            cv2.circle(frame, (cx, cy), 5, (0, 0, 255), -1)
            cv2.putText(frame, f"#{i}", (x, y - 8), cv2.FONT_HERSHEY_SIMPLEX,
                        0.6, (0, 255, 0), 2)
            out.append({"id": i, "x": cx, "y": cy, "area": int(o["area"])})

        _, vjpg = cv2.imencode(".jpg", frame)
        _, mjpg = cv2.imencode(".jpg", mask)
        with lock:
            state.update(video=vjpg.tobytes(), mask=mjpg.tobytes(), objects=out)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, body, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            self._send((HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif self.path in ("/video", "/mask"):
            self.stream(self.path[1:])
        elif self.path == "/objects":
            with lock:
                body = json.dumps({"objects": state["objects"], "settings": settings})
            self._send(body.encode(), "application/json")
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path == "/settings":
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            for k in settings:
                if k in data:
                    settings[k] = int(data[k])
            self._send(b"{}", "application/json")
        else:
            self.send_error(404)

    def stream(self, key):
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.end_headers()
        try:
            while True:
                with lock:
                    jpg = state[key]
                if jpg:
                    self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\n"
                                     b"Content-Length: " + str(len(jpg)).encode()
                                     + b"\r\n\r\n" + jpg + b"\r\n")
                time.sleep(0.03)
        except (BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    threading.Thread(target=camera_loop, daemon=True).start()
    print(f"Öffne im Browser: http://localhost:{PORT}  (Beenden mit Strg+C)")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
