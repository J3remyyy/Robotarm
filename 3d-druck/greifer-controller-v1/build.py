"""Greifer-Controller: alle Druckteile als STL.
Maße in mm. Druckraum-Ziel: <= 180 mm (passt auch auf Bambu A1 mini).
"""
import math, os, json
import numpy as np
import manifold3d as m3
import trimesh

M = m3.Manifold
SEG = 72
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "druck")   # Druckteile, flach aufs Bett gelegt
os.makedirs(OUT, exist_ok=True)

# ---------- Grundformen ----------
def box(x0, x1, y0, y1, z0, z1):
    return M.cube((x1 - x0, y1 - y0, z1 - z0)).translate((x0, y0, z0))

def cyl_z(r, z0, z1, x=0, y=0, seg=SEG):
    return M.cylinder(z1 - z0, r, r, seg).translate((x, y, z0))

def cyl_y(r, y0, y1, x=0, z=0, seg=SEG):
    # Zylinder entlang Y
    return M.cylinder(y1 - y0, r, r, seg).rotate((-90, 0, 0)).translate((x, y0, z))

def cyl_x(r, x0, x1, y=0, z=0, seg=SEG):
    return M.cylinder(x1 - x0, r, r, seg).rotate((0, 90, 0)).translate((x0, y, z))

def tube_z(ro, ri, z0, z1):
    return cyl_z(ro, z0, z1) - cyl_z(ri, z0 - 1, z1 + 1)

def d_hole_z(z0, z1, x=0, y=0):
    """Loch fuer 6-mm-D-Welle (Abflachung 4,5 mm), Spiel 0,15."""
    c = cyl_z(3.15, z0, z1, x, y, 48)
    keep = box(x - 4, x + 1.65, y - 4, y + 4, z0 - 1, z1 + 1)
    return c ^ keep

def d_hole_y(y0, y1, x=0, z=0):
    c = cyl_y(3.15, y0, y1, x, z, 48)
    keep = box(x - 4, x + 4, y0 - 1, y1 + 1, z - 4, z + 1.65)
    return c ^ keep

# ---------- Kennmaße ----------
AXLE_Z = 280.0          # Hoehe Scharnierachse ueber Tisch
BASE_H = 40.0
COL_R, COL_RI = 18.0, 12.0
A_LEN = 120.0           # Saeule unten, Rohrteil
HUB_W = 24.0            # Breite Nabe = Breite Teleskoprohr
FORK_GAP = 32.0
FORK_T = 8.0
TUBE_O, TUBE_I = 24.0, 18.4
BAR = 17.6
TEL_LEN = 200.0
GRIP_R, GRIP_H = 25.0, 115.0
GRIP_AXLE = 95.0        # Hoehe der Bügelachse in der Griffdose

# ---------- 1 Fuß ----------
def fuss():
    b = cyl_z(85, 0, BASE_H)
    # Gewichtskammer (Ring) + Absätze für Deckelring
    b -= tube_z(75, 23, 8, BASE_H + 1)
    b -= tube_z(77, 75 - 0.01, BASE_H - 4, BASE_H + 1)    # Außenabsatz
    b -= tube_z(23.01, 21, BASE_H - 4, BASE_H + 1)        # Innenabsatz
    # Lagerbuchse für die Säule
    b -= cyl_z(15.3, 14, BASE_H + 1)
    # Steg mit Poti-Bohrung (M7-Gewindehals)
    b -= cyl_z(3.7, 9, 15)
    b -= cyl_z(1.6, 9, 15, x=7.8)                         # Verdrehsicherung Poti-Nase
    # Poti-Kammer von unten + Kabelkanal
    b -= cyl_z(13, -1, 10)
    b -= box(-90, 0, -4, 4, -1, 5)
    # Schraubdome für den Deckelring (2 × M4×16, selbstschneidend in Ø 3,4)
    for x in (49, -49):
        b += cyl_z(5, 7, BASE_H - 4, x=x)
        b -= cyl_z(1.7, BASE_H - 18, BASE_H + 1, x=x)
    # Fasen-Ersatz: kleine Abrundung oben außen
    return b

def deckelring():
    return tube_z(76.8, 21.2, 0, 4) - cyl_z(2.2, -1, 5, x=49) - cyl_z(2.2, -1, 5, x=-49)

# ---------- 2 Säule unten ----------
def saeule_unten():
    s = tube_z(COL_R, COL_RI, 0, A_LEN)
    # Zapfen in der Fußbuchse
    sp = cyl_z(15.0, -26, 0.5)
    sp -= cyl_z(8.2, -27, -20)            # Platz für Poti-Mutter + Hals
    sp -= d_hole_z(-21, -8)               # D-Welle des Poti
    s += sp
    # Querbohrung M3 für Verbindung zur oberen Säule
    s -= cyl_x(1.6, -20, 20, z=A_LEN - 12)
    # Kabelaustritt unten
    s -= cyl_x(4, 0, 20, z=12)
    return s

# ---------- 3 Säule oben mit Scharniergabel ----------
def saeule_oben():
    top = AXLE_Z - 45 - (BASE_H + A_LEN)   # Rohrlänge bis Kappe = 75
    s = tube_z(COL_R, COL_RI, 0, top)
    sp = tube_z(11.8, 8, -25, 0.5)
    sp -= cyl_x(1.6, -20, 20, z=-12)
    s += sp
    cap_z0 = top - 7
    s += cyl_z(COL_R, cap_z0, top)
    ax = top + 45                          # Achse relativ zum Rohrfuß
    for side in (1, -1):
        y0 = FORK_GAP / 2 if side > 0 else -FORK_GAP / 2 - FORK_T
        y1 = y0 + FORK_T
        plate = box(-15, 15, y0, y1, cap_z0, ax) + cyl_y(15, y0, y1, z=ax)
        s += plate
    # Verbindungssteg der Gabel über der Kappe (steifer)
    s += box(-15, 15, -FORK_GAP / 2 - FORK_T, FORK_GAP / 2 + FORK_T, cap_z0, top + 4)
    s -= box(-16, 16, -FORK_GAP / 2, FORK_GAP / 2, top, ax + 20)   # Spalt frei halten
    # Bohrungen: +Y Poti (M7), -Y Achsschraube M8
    s -= cyl_y(3.7, FORK_GAP / 2 - 1, FORK_GAP / 2 + FORK_T + 1, z=ax)
    s -= cyl_y(1.6, FORK_GAP / 2 - 1, FORK_GAP / 2 + FORK_T + 1, x=7.8, z=ax)
    s -= cyl_y(4.2, -FORK_GAP / 2 - FORK_T - 1, -FORK_GAP / 2 + 1, z=ax)
    return s, ax

# ---------- 4 Teleskop außen (Achse im Ursprung, Rohr entlang +X) ----------
def teleskop_aussen():
    h = HUB_W / 2
    t = cyl_y(15, -h, h)
    t += box(0, TEL_LEN, -TUBE_O / 2, TUBE_O / 2, -TUBE_O / 2, TUBE_O / 2)
    t += box(-20, 0, -h, h, -h, h)                       # Heckblock
    t -= box(22, TEL_LEN + 1, -TUBE_I / 2, TUBE_I / 2, -TUBE_I / 2, TUBE_I / 2)
    t -= box(-21, -8, -10.2, 10.2, -10.2, 10.2)          # Aufnahme Gegengewicht
    t -= cyl_z(1.6, -15, 15, x=-14)                      # M3 Sicherung Gegengewicht
    t -= d_hole_y(1, h + 1)                              # Poti-Welle
    t -= cyl_y(3.5, -h - 1, -1)                          # M8 eindrehen (Ø7)
    # Sensorplatte oben (Jojo + Poti)
    t += box(30, 72, -h, h, h - 0.01, h + 5)
    for x in (38, 64):
        t -= cyl_z(1.4, h - 3, h + 6, x=x)
    # Anschlagschraube M3 vorne (läuft in Nut der Innenstange)
    t += box(184, 196, -6, 6, h - 0.01, h + 4)
    t -= cyl_z(1.4, TUBE_I / 2 - 1, h + 5, x=190)
    return t

# ---------- 5 Teleskop innen ----------
def teleskop_innen():
    a = BAR / 2
    s = box(0, TEL_LEN, -a, a, -a, a)
    s -= box(-1, 185, -(a - 3), a - 3, -(a - 3), a - 3)  # hohl, vorne 15 mm massiv
    s -= box(28, 172, -1.7, 1.7, a - 1.5, a + 1)         # Führungsnut
    s -= cyl_z(1.6, -a - 1, a + 1, x=192)                # M3 Querstift zum Bügel
    return s

# ---------- 6 Gegengewicht ----------
def gegengewicht():
    g = box(-48, 0, -10.0, 10.0, 0, 20.0)               # Stecker 20x20
    g -= cyl_z(1.6, -1, 21, x=-6)                         # M3-Loch passend zum Heckblock
    cup = box(-92, -48, -22, 22, 0, 34) - box(-89, -51, -19, 19, 3, 35)
    return g + cup

# ---------- 7 Griff-Aufhängung: Zapfen mittig durch den Drehdeckel ----------
# Griffdose-Koordinaten: Boden z=0, Oberkante z=115.
PLATE_Z = 106.0          # Unterseite Kopfteil
LID_Z = 115.5            # Unterseite Drehdeckel
LID_H = 15.0
SW_W, SW_D, SW_H = 24.0, 20.0, 16.0  # Drehgelenk (Y-Breite, X-Tiefe, Höhe)
EYE_Z = LID_Z + LID_H + 1 + SW_H / 2   # Kippachse = Mitte Drehgelenk, 1 mm über dem Deckel
POST_R = 5.5
WASH_R, WASH_H = 9.0, 4.5   # gedruckte Sicherungsscheibe Ø 18 × 4,5
GM = 0.9                 # Zahnmodul
RING_N, PIN_N = 40, 12
POTI_X = GM * (RING_N - PIN_N) / 2  # 12,6 mm Achsabstand
FORK_H = 30.0            # Höhe der Stangenaufnahme über der Gelenkachse

def gear_poly(N, rp, r_top, r_bot, thick):
    pts = []
    pitch = 2 * math.pi / N
    tan_a = math.tan(math.radians(20))
    def half(r):
        w = thick / 2 - (r - rp) * tan_a
        return min(max(w, 0.05) / r, pitch * 0.48)
    for i in range(N):
        c = i * pitch
        for r, sgn in ((r_bot, -1), (r_top, -1), (r_top, 1), (r_bot, 1)):
            a = c + sgn * half(r)
            pts.append((r * math.cos(a), r * math.sin(a)))
    return m3.CrossSection([pts])

def ritzel():
    rp = GM * PIN_N / 2
    g = gear_poly(PIN_N, rp, rp + GM, rp - 1.25 * GM, math.pi * GM / 2 - 0.1).extrude(6)
    g += cyl_z(3.6, 0, 6)
    return g - d_hole_z(-1, 7)

def griffdose():
    g = tube_z(GRIP_R, GRIP_R - 3, 0, GRIP_H) + cyl_z(GRIP_R, 0, 3)
    g += tube_z(GRIP_R - 0.5, 20, 103, PLATE_Z)          # Auflage Kopfteil
    g -= box(GRIP_R - 1.2, GRIP_R + 2, -10, 10, 25, 85)  # Mulde Drucksensor
    g -= box(GRIP_R - 4, GRIP_R + 2, -2, 2, 85, 90)
    g -= cyl_x(3, -GRIP_R - 1, -GRIP_R + 5, z=80)        # Kabelausgang
    return g

def kopfteil():
    """Platte in der Griffdose + Zapfen nach oben (Boden der Platte z=0).
    Der Zapfen dreht sich frei im Drehgelenk; oben hält ihn eine M3-Schraube mit Karosseriescheibe Ø 15 mm
    (muss größer als die Bohrung im Drehgelenk, Ø 11,6 mm, sein)."""
    top = EYE_Z + SW_H / 2 + 0.3 - PLATE_Z
    p = cyl_z(21.8, 0, 4)
    p += M.cylinder(3, 7, POST_R, SEG).translate((0, 0, 4))
    p += cyl_z(POST_R, 4, top)
    p -= cyl_z(1.3, top - 10, top + 1)                    # M3 axial, selbstschneidend
    p -= cyl_z(3.7, -1, 5, x=POTI_X)                      # Poti
    p -= cyl_z(3, -1, 5, x=-13)                           # Kabel
    return p

def drehgelenk():
    """Kardan-Mittelstück: senkrechte Bohrung für den Zapfen (Drehen), seitliche M4-Zapfen (Kippen). Mitte im Ursprung."""
    d = box(-SW_D / 2, SW_D / 2, -SW_W / 2, SW_W / 2, -SW_H / 2, SW_H / 2)
    d -= cyl_z(POST_R + 0.3, -SW_H, SW_H)                 # Zapfen dreht frei
    for s in (1, -1):
        y0, y1 = (SW_W / 2 - 6, SW_W / 2 + 1) if s > 0 else (-SW_W / 2 - 1, -SW_W / 2 + 6)
        d -= cyl_y(1.7, y0, y1)                           # M4 selbstschneidend, 6 mm tief
    return d

def sicherungsscheibe():
    """Gedruckte Scheibe statt Karosseriescheibe: liegt oben auf dem Drehgelenk und hält den Zapfen
    (muss größer sein als die Bohrung im Drehgelenk, Ø 11,6). Senkung für den M3-Kopf (Ø 5,5 × 3).
    Unterseite z=0 liegt auf der Zapfenspitze, 0,3 mm über dem Drehgelenk."""
    s = cyl_z(WASH_R, 0, WASH_H)
    s -= cyl_z(1.7, -1, WASH_H + 1)                       # M3 Durchgang
    s -= cyl_z(3.2, WASH_H - 2.5, WASH_H + 1)             # Senkung Schraubenkopf
    return s

def drehdeckel():
    d = cyl_z(25, 0, LID_H - 1.5) + M.cylinder(1.5, 25, 23.5, SEG).translate((0, 0, LID_H - 1.5))
    for i in range(30):
        a = 2 * math.pi * i / 30
        d -= cyl_z(1.5, 1.5, LID_H + 1, x=25.6 * math.cos(a), y=25.6 * math.sin(a), seg=16)
    rp = GM * RING_N / 2
    d -= gear_poly(RING_N, rp, rp + 1.25 * GM + 0.1, rp - GM, math.pi * GM / 2 + 0.15).extrude(8.6).translate((0, 0, -0.1))
    d -= cyl_z(POST_R + 0.35, -1, LID_H + 1)
    d -= box(-1, 1, 15, 26, LID_H - 0.8, LID_H + 1)        # Markierung
    return d

def gabelkopf():
    """Stangenende -> Kippgelenk über dem Deckel. Kippachse im Ursprung (Y)."""
    ci = SW_W / 2 + 0.6
    co = ci + 6
    f = M()
    for s in (1, -1):
        y0, y1 = (ci, co) if s > 0 else (-co, -ci)
        f += box(-7, 7, y0, y1, 0, FORK_H) + cyl_y(7, y0, y1)
    blk = box(-36, 7, -co, co, FORK_H - 13, FORK_H + 13)
    blk -= box(-37, -15, -9.0, 9.0, FORK_H - 9.0, FORK_H + 9.0)
    # M3-Querloch fluchtet mit dem Loch der Innenstange (8 mm vor ihrem Ende, Stangenende bei x=-15)
    blk -= cyl_z(1.6, FORK_H - 14, FORK_H + 14, x=-23)
    f += blk
    f -= box(-14, 14, -ci, ci, -15, FORK_H - 13)          # Raum für das Drehgelenk
    f -= cyl_y(2.2, -co - 1, co + 1)                      # M4-Zapfen
    return f

# ---------- Export ----------
def to_trimesh(man):
    mesh = man.to_mesh()
    v = np.asarray(mesh.vert_properties)[:, :3]
    f = np.asarray(mesh.tri_verts)
    return trimesh.Trimesh(v, f, process=True)

def export(name, man, rot=None):
    tm = to_trimesh(man)
    if rot is not None:
        tm.apply_transform(rot)
    tm.apply_translation(-tm.bounds[0])                  # auf Druckbett legen
    path = os.path.join(OUT, name)
    tm.export(path)
    ext = tm.bounds[1] - tm.bounds[0]
    return dict(file=name, size=[round(float(e), 1) for e in ext],
                watertight=bool(tm.is_watertight), volume_cm3=round(tm.volume / 1000, 1))

if __name__ == "__main__":
    R = trimesh.transformations.rotation_matrix
    parts = {}
    so, ax_rel = saeule_oben()
    rep = [
        export("01_Fuss.stl", fuss()),
        export("02_Fuss_Deckelring.stl", deckelring()),
        export("03_Saeule_unten.stl", saeule_unten()),
        export("04_Saeule_oben_Scharnier.stl", so),
        export("05_Teleskop_aussen.stl", teleskop_aussen(), R(math.pi / 2, [1, 0, 0])),
        export("06_Teleskop_innen.stl", teleskop_innen()),
        export("07_Gegengewicht.stl", gegengewicht()),
        export("08_Gabelkopf.stl", gabelkopf(), R(math.pi / 2, [1, 0, 0])),
        export("09_Griffdose.stl", griffdose()),
        export("10_Kopfteil_mit_Zapfen.stl", kopfteil()),
        export("11_Drehdeckel.stl", drehdeckel(), R(math.pi, [1, 0, 0])),
        export("12_Ritzel.stl", ritzel()),
        export("13_Drehgelenk.stl", drehgelenk()),
        export("14_Sicherungsscheibe.stl", sicherungsscheibe()),
    ]
    print(json.dumps(rep, indent=1))
