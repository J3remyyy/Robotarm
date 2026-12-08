# Prompt: STL-Dateien neu erzeugen

In claude.ai einen neuen Chat öffnen, **build.py** und **assembly.py** aus diesem Ordner hochladen und den Text unten einfügen.
Die heruntergeladene ZIP danach entpacken und die Ordner `druck/` und `montage/` hier ersetzen.

---

Ich habe dir zwei Python-Dateien hochgeladen: `build.py` und `assembly.py`. Sie beschreiben die 3D-druckbaren Teile eines Greifer-Controllers (Maße in mm). Bitte erzeuge daraus alle STL-Dateien neu. Ändere dabei nichts an der Geometrie in den Dateien.

1. Lege beide Dateien zusammen in einen Ordner und installiere die Pakete: `pip install manifold3d trimesh numpy`
2. Erzeuge die Druckteile: `python3 build.py`. Die 12 STL-Dateien landen im Ordner `druck/`. Gib die JSON-Ausgabe des Skripts (Datei, Maße, wasserdicht, Volumen) vollständig wieder.
3. Erzeuge die Teile in Montage-Lage: `python3 assembly.py --export`. Die 12 STL-Dateien landen im Ordner `montage/`.
4. Prüfe die Kollisionen: `python3 assembly.py` (ohne `--export`) und gib die Ausgabe wieder.
5. Prüfe diese zwei Korrekturen und sage jeweils, ob sie stimmen:
   - Im Gabelkopf (`08_Gabelkopf.stl` in `montage/`) liegt das senkrechte M3-Loch genau über dem M3-Querloch der Innenstange (`06_Teleskop_innen.stl` in `montage/`). Beide Löcher haben Ø 3,2 mm, der Versatz sollte unter 0,2 mm liegen.
   - Im Fuß (`01_Fuss.stl`) gibt es bei x = ±49 mm zwei Schraubdome mit Ø 3,4-mm-Loch, und sie liegen genau unter den zwei Löchern im Deckelring (`02_Fuss_Deckelring.stl`, in Montage-Lage).
6. Prüfe, dass alle 24 Dateien wasserdicht (watertight) sind.
7. Packe beide Ordner `druck/` und `montage/` in eine ZIP-Datei `greifer-controller-v1-stl.zip` und gib sie mir zum Herunterladen.
8. Gib mir am Ende eine Tabelle aller 12 Druckteile mit: Dateiname, Maße B × T × H (mm, aus `druck/`), Volumen (cm³), Dateigröße (Bytes).

Wenn ein Schritt fehlschlägt, schreib mir die genaue Fehlermeldung, statt die Dateien selbst zu ändern.
