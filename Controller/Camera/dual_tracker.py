"""Zwei-Kamera-Tracker für den Greifer (grüne Markierung).

Kamera SEITE  sieht:  horizontal = Tiefe (Y, vor/zurück),  vertikal = Höhe (Z)
Kamera VORNE  sieht:  horizontal = seitlich (X, links/rechts), vertikal = Höhe (Z)
Zusammen ergibt das eine 3D-Position (X, Y, Z).

Start:
  .venv/bin/python dual_tracker.py        ->   http://localhost:8001
Auf der Seite "Kameras suchen" klicken, pro Ansicht eine Kamera wählen und
"Verbinden" drücken.

Optional direkt beim Start verbinden:
  .venv/bin/python dual_tracker.py --side 0 --front 1

Andere Programme (z. B. der Robot-Controller im Browser) können die Position
unter http://localhost:8001/position als JSON abholen.
"""
import argparse
import json
import queue
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np

from green_tracker import MIN_AREA, find_green_objects

HERE = Path(__file__).parent
PORT = 8001
SMOOTHING = 0.4      # 0 = keine Glättung, 0.9 = sehr träge
MAX_SCAN_INDEX = 6   # so viele Kamera-Indizes werden beim Suchen ausprobiert

lock = threading.Lock()

# --- Haupt-Thread-Aufgaben ---------------------------------------------------
# macOS fragt nur dann nach Kamerazugriff, wenn die Kamera im Haupt-Thread
# geöffnet wird. Deshalb läuft der Webserver nebenher, und Aufgaben wie
# "Kamera öffnen" werden über diese Warteschlange an den Haupt-Thread gegeben.
jobs = queue.Queue()


def run_in_main(fn, timeout=20):
    result = {}
    done = threading.Event()

    def job():
        try:
            result["value"] = fn()
        except Exception as e:  # Fehler an den Browser weitergeben
            result["error"] = str(e)
        done.set()

    jobs.put(job)
    if not done.wait(timeout):
        return {"ok": False, "error": "Zeitüberschreitung – macOS-Kameradialog offen?"}
    if "error" in result:
        return {"ok": False, "error": result["error"]}
    return result["value"]


def default_settings():
    return {
        "h_min": 35, "h_max": 85, "s_min": 80, "v_min": 50, "min_area": MIN_AREA,
        "flip": 0,        # 1 = Bild spiegeln
        "invert_h": 0,    # 1 = horizontale Achse umdrehen
        "mm_per_px": 0.0, # 0 = Ausgabe in Pixeln, sonst in mm
        "origin_x": None, "origin_y": None,  # Nullpunkt in Pixeln
    }


class Cam:
    def __init__(self, name):
        self.name = name
        self.index = None
        self.settings = default_settings()
        self.running = False
        self.thread = None
        self.error = None
        self._clear()

    def _clear(self):
        self.video = None
        self.mask = None
        self.size = (0, 0)
        self.raw = None      # (px, py) Mittelpunkt des Greifers im Bild
        self.smooth = None
        self.fps = 0.0

    # Pixel -> Achsenwerte relativ zum Nullpunkt (h = horizontal, v = nach oben)
    def axes(self):
        if self.smooth is None:
            return None
        s = self.settings
        w, h = self.size
        ox = s["origin_x"] if s["origin_x"] is not None else w / 2
        oy = s["origin_y"] if s["origin_y"] is not None else h / 2
        dh = self.smooth[0] - ox
        dv = oy - self.smooth[1]  # Bild-y zeigt nach unten -> umdrehen
        if s["invert_h"]:
            dh = -dh
        k = s["mm_per_px"] or 1.0
        return {"h": round(dh * k, 1), "v": round(dv * k, 1)}

    def info(self):
        return {
            "index": self.index, "ok": self.running, "error": self.error,
            "found": self.raw is not None, "fps": round(self.fps, 1),
            "pixel": None if self.raw is None else [int(self.raw[0]), int(self.raw[1])],
            "axes": self.axes(), "size": list(self.size),
            "unit": "mm" if self.settings["mm_per_px"] else "px",
            "settings": self.settings,
        }

    # Nur im Haupt-Thread aufrufen (über run_in_main)
    def connect(self, index):
        self.disconnect()
        cap = cv2.VideoCapture(index)
        if not cap.isOpened():
            cap.release()
            self.index = None
            self.error = (f"Kamera {index} konnte nicht geöffnet werden "
                          "(angeschlossen? macOS-Kamerazugriff erlaubt?)")
            print(f"[{self.name}] {self.error}")
            return {"ok": False, "error": self.error}
        self.index = index
        self.error = None
        self.running = True
        self.thread = threading.Thread(target=self.loop, args=(cap,), daemon=True)
        self.thread.start()
        print(f"[{self.name}] Kamera {index} verbunden")
        return {"ok": True}

    def disconnect(self):
        self.running = False
        if self.thread is not None:
            self.thread.join(timeout=2)
            self.thread = None
        with lock:
            self._clear()
        return {"ok": True}

    def loop(self, cap):
        last = time.time()
        fails = 0
        try:
            while self.running:
                ok, frame = cap.read()
                if not ok:
                    fails += 1
                    if fails > 100:  # ca. 5 s keine Bilder -> Kamera weg
                        self.error = f"Kamera {self.index} liefert keine Bilder mehr"
                        self.running = False
                        break
                    time.sleep(0.05)
                    continue
                fails = 0
                self.process(frame, last)
                last = time.time()
        finally:
            cap.release()
            with lock:
                self._clear()

    def process(self, frame, last):
        s = dict(self.settings)
        if s["flip"]:
            frame = cv2.flip(frame, 1)
        lower = np.array([s["h_min"], s["s_min"], s["v_min"]])
        upper = np.array([s["h_max"], 255, 255])
        objects, mask = find_green_objects(frame, lower, upper, s["min_area"])

        h, w = frame.shape[:2]
        # Nur das größte grüne Objekt = Greifer
        best = max(objects, key=lambda o: o["area"]) if objects else None
        if best:
            cx, cy = best["center"]
            if self.smooth is None:
                self.smooth = (cx, cy)
            else:
                a = SMOOTHING
                self.smooth = (a * self.smooth[0] + (1 - a) * cx,
                               a * self.smooth[1] + (1 - a) * cy)
            x, y, bw, bh = best["bbox"]
            cv2.rectangle(frame, (x, y), (x + bw, y + bh), (0, 255, 0), 2)
            cv2.circle(frame, (cx, cy), 6, (0, 0, 255), -1)
        else:
            self.smooth = None

        # Nullpunkt-Fadenkreuz
        ox = s["origin_x"] if s["origin_x"] is not None else w // 2
        oy = s["origin_y"] if s["origin_y"] is not None else h // 2
        cv2.line(frame, (int(ox), 0), (int(ox), h), (255, 200, 0), 1)
        cv2.line(frame, (0, int(oy)), (w, int(oy)), (255, 200, 0), 1)

        self.fps = 0.9 * self.fps + 0.1 * (1 / max(time.time() - last, 1e-3))

        _, vjpg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 70])
        _, mjpg = cv2.imencode(".jpg", mask, [cv2.IMWRITE_JPEG_QUALITY, 60])
        with lock:
            self.video, self.mask = vjpg.tobytes(), mjpg.tobytes()
            self.size = (w, h)
            self.raw = best["center"] if best else None


cams = {"side": Cam("side"), "front": Cam("front")}
previews = {}  # Index -> JPEG-Vorschaubild aus der letzten Suche


def scan_cameras():
    """Nur im Haupt-Thread: probiert Kamera-Indizes aus und merkt sich ein Vorschaubild."""
    in_use = {c.index: name for name, c in cams.items() if c.running}
    found = []
    for i in range(MAX_SCAN_INDEX):
        if i in in_use:
            found.append({"index": i, "in_use": in_use[i]})
            continue
        cap = cv2.VideoCapture(i)
        if cap.isOpened():
            frame = None
            for _ in range(5):  # erste Bilder sind oft schwarz
                ok, f = cap.read()
                if ok:
                    frame = f
            if frame is not None:
                h, w = frame.shape[:2]
                small = cv2.resize(frame, (160, int(160 * h / w)))
                previews[i] = cv2.imencode(".jpg", small)[1].tobytes()
                found.append({"index": i, "size": [w, h]})
        cap.release()
    print("Gefundene Kameras:", [c["index"] for c in found])
    return {"ok": True, "cameras": found}


def position():
    side, front = cams["side"].axes(), cams["front"].axes()
    z_vals = [a["v"] for a in (side, front) if a]
    return {
        "x": front["h"] if front else None,   # links/rechts  (Kamera vorne)
        "y": side["h"] if side else None,     # vor/zurück    (Kamera Seite)
        "z": round(sum(z_vals) / len(z_vals), 1) if z_vals else None,  # Höhe
        "z_side": side["v"] if side else None,
        "z_front": front["v"] if front else None,
        "valid": bool(side and front),
        "unit": "mm" if cams["front"].settings["mm_per_px"] else "px",
        "t": time.time(),
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, body, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, data):
        self._send(json.dumps(data).encode(), "application/json")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self):
        p = self.path.split("?")[0]
        if p == "/":
            self._send((HERE / "dual.html").read_bytes(), "text/html; charset=utf-8")
        elif p == "/position":
            self._json(position())
        elif p == "/state":
            with lock:
                self._json({"position": position(),
                            "cams": {k: c.info() for k, c in cams.items()}})
        elif p.startswith("/preview/"):
            jpg = previews.get(int(p.rsplit("/", 1)[1]) if p.rsplit("/", 1)[1].isdigit() else -1)
            if jpg:
                self._send(jpg, "image/jpeg")
            else:
                self.send_error(404)
        elif p.startswith("/video/") or p.startswith("/mask/"):
            kind, name = p.strip("/").split("/", 1)
            if name in cams:
                self.stream(cams[name], kind)
            else:
                self.send_error(404)
        else:
            self.send_error(404)

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path == "/scan":
            return self._json(run_in_main(scan_cameras, timeout=60))

        name = data.get("cam")
        if name not in cams:
            return self.send_error(400)
        cam = cams[name]
        if self.path == "/connect":
            index = int(data.get("index", -1))
            other = [c for n, c in cams.items() if n != name and c.running and c.index == index]
            if other:
                return self._json({"ok": False, "error": f"Kamera {index} wird schon von der anderen Ansicht benutzt"})
            return self._json(run_in_main(lambda: cam.connect(index)))
        if self.path == "/disconnect":
            return self._json(run_in_main(cam.disconnect))
        if self.path == "/settings":
            for k, v in data.items():
                if k in cam.settings and k not in ("origin_x", "origin_y"):
                    cam.settings[k] = float(v) if k == "mm_per_px" else int(v)
        elif self.path == "/origin":
            # Aktuelle Greifer-Position wird zum Nullpunkt (oder zurücksetzen)
            if data.get("reset") or cam.smooth is None:
                cam.settings["origin_x"] = cam.settings["origin_y"] = None
            else:
                cam.settings["origin_x"], cam.settings["origin_y"] = cam.smooth
        else:
            return self.send_error(404)
        self._json({"ok": True})

    def stream(self, cam, kind):
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.end_headers()
        try:
            while True:
                with lock:
                    jpg = cam.video if kind == "video" else cam.mask
                if jpg:
                    self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\n"
                                     b"Content-Length: " + str(len(jpg)).encode()
                                     + b"\r\n\r\n" + jpg + b"\r\n")
                time.sleep(0.04)
        except (BrokenPipeError, ConnectionResetError):
            pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--side", type=int, help="Kamera-Index der seitlichen Kamera direkt verbinden")
    ap.add_argument("--front", type=int, help="Kamera-Index der vorderen Kamera direkt verbinden")
    ap.add_argument("--no-browser", action="store_true", help="Browser nicht automatisch öffnen")
    args = ap.parse_args()

    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Öffne im Browser: http://localhost:{PORT}  (Beenden mit Strg+C)")
    print(f"Position als JSON: http://localhost:{PORT}/position")
    if not args.no_browser:
        import webbrowser
        threading.Timer(0.8, lambda: webbrowser.open(f"http://localhost:{PORT}")).start()

    if args.side is not None:
        cams["side"].connect(args.side)
    if args.front is not None and args.front != args.side:
        cams["front"].connect(args.front)

    # Haupt-Thread arbeitet die Kamera-Aufgaben aus dem Browser ab
    try:
        while True:
            try:
                jobs.get(timeout=0.5)()
            except queue.Empty:
                pass
    except KeyboardInterrupt:
        print("\nBeende ...")
        for c in cams.values():
            c.disconnect()
