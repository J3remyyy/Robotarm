import math, sys
import numpy as np
from build import *

def arm_parts(pitch, b):
    """Teile im Arm-Koordinatensystem -> Welt. pitch: Grad, + = Spitze nach unten."""
    so, ax_rel = saeule_oben()
    rot = lambda m: m.rotate((0, pitch, 0)).translate((0, 0, AXLE_Z))
    out = {
        "Teleskop außen": rot(teleskop_aussen()),
        "Teleskop innen": rot(teleskop_innen().translate((b, 0, 0))),
        "Gegengewicht": rot(gegengewicht().translate((-8, 0, -10))),
        "Gabelkopf": rot(gabelkopf().translate((b + TEL_LEN + 15, 0, -FORK_H))),
    }
    # Achse der Griffdose in Welt
    p = np.array([b + TEL_LEN + 15, 0, -FORK_H])
    t = math.radians(pitch)
    axle = np.array([p[0] * math.cos(t) + p[2] * math.sin(t), 0, -p[0] * math.sin(t) + p[2] * math.cos(t) + AXLE_Z])
    g0 = (axle[0], 0, axle[2] - EYE_Z)
    out["Griffdose"] = griffdose().translate(g0)
    out["Kopfteil"] = kopfteil().translate((g0[0], 0, g0[2] + PLATE_Z))
    out["Drehdeckel"] = drehdeckel().translate((g0[0], 0, g0[2] + LID_Z))
    out["Ritzel"] = ritzel().translate((g0[0] + POTI_X, 0, g0[2] + PLATE_Z + 4 + 7.5))
    return out, axle

def fixed_parts():
    so, _ = saeule_oben()
    return {
        "Fuß": fuss(),
        "Deckelring": deckelring().translate((0, 0, BASE_H - 4)),
        "Säule unten": saeule_unten().translate((0, 0, BASE_H)),
        "Säule oben": so.translate((0, 0, BASE_H + A_LEN)),
    }

def clash(a, b):
    return (a ^ b).volume()

if __name__ == "__main__":
    fx = fixed_parts()
    print("Achse Scharnier z =", BASE_H + A_LEN + saeule_oben()[1])
    for k1 in fx:
        for k2 in fx:
            if k1 < k2:
                v = clash(fx[k1], fx[k2])
                if v > 1: print("FEST", k1, k2, round(v, 1))
    for pitch in (-25, 0, 20, 45, 60):
        for b in (22, 160):
            ap, axle = arm_parts(pitch, b)
            allp = {**fx, **ap}
            names = list(allp)
            hits = []
            for i in range(len(names)):
                for j in range(i + 1, len(names)):
                    v = clash(allp[names[i]], allp[names[j]])
                    if v > 1: hits.append((names[i], names[j], round(v, 1)))
            reach = TEL_LEN + b + 14
            print(f"pitch {pitch:>3}° b={b:>3}: Griffachse x={axle[0]:.0f} z={axle[2]:.0f}  Kollisionen: {hits or 'keine'}")
