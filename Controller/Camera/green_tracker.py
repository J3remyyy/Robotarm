"""Tracker für grüne Gegenstände per Webcam (OpenCV, HSV-Farbfilter).

Tasten:
  q / ESC  beenden
  m        Maskenfenster ein/aus
"""
import cv2
import numpy as np

# Grün-Bereich in HSV (OpenCV: H 0-179, S/V 0-255). Bei Bedarf anpassen.
LOWER_GREEN = np.array([35, 80, 50])
UPPER_GREEN = np.array([85, 255, 255])
MIN_AREA = 500  # kleinere Flächen gelten als Rauschen
CAMERA_INDEX = 0


def find_green_objects(frame, lower=LOWER_GREEN, upper=UPPER_GREEN, min_area=MIN_AREA):
    blurred = cv2.GaussianBlur(frame, (11, 11), 0)
    hsv = cv2.cvtColor(blurred, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, lower, upper)
    mask = cv2.erode(mask, None, iterations=2)
    mask = cv2.dilate(mask, None, iterations=2)

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    objects = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < min_area:
            continue
        x, y, w, h = cv2.boundingRect(c)
        m = cv2.moments(c)
        cx, cy = int(m["m10"] / m["m00"]), int(m["m01"] / m["m00"])
        objects.append({"bbox": (x, y, w, h), "center": (cx, cy), "area": area})
    return objects, mask


def main():
    cap = cv2.VideoCapture(CAMERA_INDEX)
    if not cap.isOpened():
        raise SystemExit(
            "Kamera konnte nicht geöffnet werden. Auf macOS: Terminal/VS Code "
            "unter Systemeinstellungen > Datenschutz > Kamera erlauben."
        )

    show_mask = False
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        frame = cv2.flip(frame, 1)  # Spiegelbild, fühlt sich natürlicher an

        objects, mask = find_green_objects(frame)
        for i, o in enumerate(objects, 1):
            x, y, w, h = o["bbox"]
            cx, cy = o["center"]
            cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 255, 0), 2)
            cv2.circle(frame, (cx, cy), 5, (0, 0, 255), -1)
            cv2.putText(frame, f"#{i} ({cx},{cy})", (x, y - 8),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 0), 2)

        cv2.putText(frame, f"Gruene Objekte: {len(objects)}", (10, 25),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        cv2.imshow("Green Tracker", frame)
        if show_mask:
            cv2.imshow("Maske", mask)

        key = cv2.waitKey(1) & 0xFF
        if key in (ord("q"), 27):
            break
        if key == ord("m"):
            show_mask = not show_mask
            if not show_mask:
                cv2.destroyWindow("Maske")

    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
