# BreakPoint – will my 3D print hold?

**Try it: https://tilwassmer-oss.github.io/BreakPoint/** (runs in your browser, nothing to install, nothing is uploaded)

![BreakPoint result view: an L-bracket coloured by stress, with the weak point marked](docs/screenshot.png)

BreakPoint is a free strength check for 3D-printed parts, made for makers without FEM experience. Load a part,
say where it is held and where the load goes, and BreakPoint tells you whether it holds, roughly at what load it
breaks, and where.

- **Import:** STL, STEP, OBJ, 3MF. A step-by-step guide walks you through material, supports and load.
- **Strength check:** linear finite-element analysis on a voxel mesh; optionally non-linear (plastic flow, large
  deflection, cracking up to the load drop), buckling, compliant supports, loads through a counterpart.
- **3D printing:** print direction and layer adhesion, walls and infill (experimental), common filaments and metals.
- **Topology optimisation / generative design:** let a lighter shape be computed from your part or from scratch,
  export as STL/3MF.
- **Private:** everything is computed locally in your browser (multi-threaded where the browser allows it).

**Please read the limits.** The result is an estimate, not a guarantee. Do not rely on it for anything whose failure
could hurt someone.
- The mesh is made of small cubes; thin walls and small details are resolved coarsely.
- Without a print direction the material is treated as equally strong in all directions. Real prints are weaker
  across the layers, and print quality varies a lot.
- Material values are typical data-sheet values. As a check, the non-linear analysis reproduces the bending test
  of the Bambu Lab PLA Basic data sheet (76 MPa computed vs. 76 ± 5 MPa measured). On a real bracket test it was
  about 25 % on the safe side. More real test results are very welcome.
- Topology optimisation knows no manufacturing rules beyond an optional overhang filter.

**Feedback and bugs:** please open an issue at https://github.com/tilwassmer-oss/BreakPoint/issues. A test result
from a real part (geometry, print settings, how it was loaded, where and at what load it broke) helps most.

**License:** MIT (see [LICENSE](LICENSE)). Third-party parts keep their own licences: three.js and Preact
(MIT), occt-import-js for STEP import (LGPL-2.1, Open CASCADE).

Developed with heavy use of AI coding tools. The detailed documentation below is in German.

---

# Ausführliche Dokumentation (Deutsch)

BreakPoint – Festigkeits-Check für 3D-Druckteile.

Web-App, mit der Maker ohne FEM-Kenntnisse prüfen können, ob ein 3D-Druckteil eine Last aushält
und wo es zuerst versagt. Läuft komplett im Browser – keine Installation, kein Server, keine Uploads.

**Bedienung** in fünf Schritten:

Nach jedem Import bietet BreakPoint einen **Schritt-für-Schritt-Assistenten** für Leute ohne jedes Vorwissen an
(Code: `src/app/Guide.tsx`). Gestaltet nach gängigen Wizard-Regeln (NN/g) und der Frage, was ein völlig
unerfahrener Nutzer braucht:

- **Kurzer Start in der Mitte:** „Hält dein Teil?“, ein Satz, *Ja, führ mich* / *Nein, ich stelle selbst ein*.
  Nach „Ja“ schwebt die Karte in ihre Ecke.
- **Modell bleibt sichtbar:** Die Karte ist rechts angedockt, die 3D-Ansicht zentriert das Teil daneben
  (`Viewer.setInsetRight`); kein abgedunkelter Hintergrund. Auf dem Handy sitzt sie unten.
- **Antworten wählen, dann bestätigen:** Ein Klick auf eine Antwort markiert sie nur; die nächste Seite kommt erst
  mit dem Bestätigungsknopf unten rechts (Doppelklick geht auch). **Ja steht immer links von Nein**, „Weiß ich
  nicht“ darunter; in allen Dialogen der Seite steht Abbrechen/Zurück links, Bestätigen rechts.
- **Fünf nummerierte Schritte** (Material · Befestigung · Belastung · Überprüfen · Ergebnis); erledigte Schritte
  bleiben anklickbar, „Weiter“-Knöpfe sagen, wohin es geht. Was schon gesetzt ist, wird beim Zurückspringen
  angeboten („so lassen / noch eine dazu / neu setzen“).
- **„Weiß ich nicht“** bei jeder Frage, mit sicherer Annahme (PLA, gedruckt wie in der Datei, angeschraubt, ganze
  Fläche).
- **Jeder Klick ins Modell wird bestätigt** („Ist die blau markierte Fläche richtig?“) und lässt sich sofort
  rückgängig machen; Hilfe zum Finden der Fläche (Drehen/Zoomen erklärt, feste Ansichten) steht direkt dabei.
  Während einer Frage tun Klicks ins Modell nichts. Nach jeder Befestigung wird gefragt, ob das Teil noch an
  einer weiteren Stelle befestigt ist.
- **Last mit Alltagsvergleichen** (Handy, 1 l Wasser, Laptop, Getränkekiste, Erwachsener) und dem Hinweis, bei
  ruckartiger Belastung das Doppelte anzugeben; die Richtung erklärt, der Pfeil im Modell zeigt sie.
- **Übersicht vor dem Rechnen:** alle Annahmen in Worten mit „ändern“, fehlende Angaben werden blockiert. Kann
  die Rechnung nicht starten, schlägt sie fehl oder wird abgebrochen, steht das mit Grund oben in der Übersicht.
- **Ergebnis vorgelesen:** Urteil in einem Satz, was Rot bedeutet, konkrete nächste Schritte (festeres Material,
  anders herum drucken wenn die Schichten versagen, Last prüfen, stabilere Form vorschlagen lassen in Advanced,
  bei grün: Material vergleichen / mehr Gewicht), dazu ein Satz, wie weit man der Abschätzung trauen kann.
- **Pausieren und fortsetzen** jederzeit; alles Eingestellte steht normal im linken Panel.

1. **Modell** laden (STL/STEP/OBJ/3MF, mm). Enthält die Datei mehrere Körper, wird jeder als
   *Testobjekt*, *Umgebung* oder *Entfernen* zugeordnet (Knöpfe oder Klick im 3D-Fenster). Mehrere
   Testobjekte werden zu einem Teil vereinigt und gelten an den Berührflächen als fest verbunden (verklebt). Jedes
   Testobjekt kann ein **eigenes Material** bekommen (z. B. PLA-Körper mit Stahlstift; „wie oben“ = Material aus
   Schritt 2). Jede Zelle bekommt das Material des Körpers, der sie am meisten füllt (eigene Strahlen je Körper auf
   demselben Gitter); Steifigkeit und Eigengewicht werden je Zelle skaliert, Spannungen an Materialgrenzen nur aus den
   Elementen des eigenen Materials gemittelt und mit dessen zulässiger Spannung bewertet. Grenzen: ein gemeinsames ν
   (das des Hauptmaterials; Hinweis ab 0,06 Unterschied), kein Kontakt/Gleiten, Materialvergleich und
   Material-Was-wäre-wenn entfallen (ein anderes Hauptmaterial braucht eine neue Rechnung). Prüfung: Kragarm halb PLA,
   halb 10-fach steif → Durchbiegung 0,881 statt 0,8875 (Balkentheorie). Code: `parts` in `src/core/analysis.ts`.
   Umgebungskörper werden halbtransparent angezeigt, nicht
   mitgerechnet, und ihre Berührflächen werden als Halterung bzw. Last vorgeschlagen. Danach ersetzt
   eine Objektliste (mit ✕) die Ablagefläche. Bei OBJ-Dateien gibt es das Häkchen *Oben ist Y*: viele
   Programme speichern OBJ mit Y nach oben, BreakPoint nimmt Z als oben („nach unten“ = −Z).
2. **Material** wählen (gruppiert: Kunststoffe – FDM, Kunststoffe – Resin, Metalle). Bei Kunststoffen
   optional „Dieses Modell wird 3D-gedruckt“ → Lage auf dem Druckbett (wie in der Datei / auf der Seite
   X / Y / Fläche anklicken). Das Druckbett wird im 3D-Fenster gezeigt, die Schichthaftung wird dann
   mitgeprüft. Das Teil bleibt dabei massiv; Wände & Infill sind eine eigene, experimentelle Option
   (nur FDM). Bei Metallen gibt es keinen 3D-Druck-Bereich; die Einstellungen bleiben für den Wechsel
   zurück auf einen Kunststoff erhalten.
3. **Halterung**: 📌 *Fest*, ↔ *Gleitend* oder ⚙ *Bolzen* in einer Bohrung (auch mit Fase/Senkung;
   ein Bolzen auf einer ebenen Fläche wird abgelehnt). Im 3D-Fenster zeigen Symbole die Art: schraffiertes
   Quadrat = fest, Platte mit Rollen = gleitend, gestrichelte Achse = Bolzen.
4. **Last**: auf eine *Fläche* oder einen *Punkt* (Advanced zusätzlich: *Kreis* mit wählbarem Durchmesser).
   Angeklickte Lasten wirken standardmäßig *senkrecht auf die Fläche* (drückend); mit Pinsel/Lasso gemalte
   Bereiche starten mit *nach unten*.
   **Auswahl** für *Fest*, *Gleitend* und Flächenlasten: *Klick* (ganze Fläche bis zur Winkel-Toleranz),
   *Pinsel* (Durchmesser in mm, malt zusammenhängend auf der getroffenen Oberfläche) oder *Lasso*
   (Schlinge im Bild; es zählen nur sichtbare Dreiecke – das Modell wird dafür einmal mit der
   Dreiecksnummer als Farbe gezeichnet, verdeckte Rückseiten bleiben außen vor). Alt oder *Entfernen*
   nimmt Bereiche heraus; jeder Strich ist ein Schritt für Rückgängig/Wiederholen (Strg+Z / Strg+Y,
   bis 50 Schritte), Enter übernimmt, Esc leert. Mit Pinsel/Lasso dreht die rechte Maustaste die Ansicht
   (ein Pinselstrich neben dem Modell dreht ebenfalls); auf dem Tablet zum Drehen wieder *Klick* wählen.
   Code: `src/app/selection.ts`, Viewer `setSelectMode`.
   **3D-Ansicht:** linke Maustaste dreht, rechte Maustaste oder gedrücktes Mausrad verschiebt, Mausrad zoomt
   (mit Pinsel/Lasso: links wählt, rechts dreht). Die Darstellung wird je nach Gerät feiner: Kerne und
   Arbeitsspeicher ergeben drei Stufen (Modellkanten Größe/60 … /120 bis 200 k … 700 k Dreiecke, Ergebnisfläche
   1,5 … 0,8 Voxel bis 300 k … 1 M Dreiecke; Handy/Tablet immer die kleinste). Code: `src/viewer/detail.ts`.
5. **Berechnen** (nach „Bearbeiten“: *Neu berechnen*; oben führt „Ergebnis ansehen“ zurück).

Der **Ergebnis-Screen** spricht Laiensprache: „Hält – mit genug Reserve“ / „Hält – aber knapp“ /
„Zu wenig Reserve“ / „Bricht wahrscheinlich“, dazu „verträgt etwa das x-Fache“ (bezogen auf die oben
angezeigte, gerechnete Last), *Bruchgefahr ab ca.
X kg* und *Empfohlen bis ca. Y kg* (die Hälfte). Die Schwachstelle ist eine ruhige rote
Zielmarke (Kreis mit Strichen, konstante Bildschirmgröße), die das Ergebnis nicht verdeckt. Weiter:

- Ansichten **Spannung** (Voreinstellung in beiden Modi; die Legende nennt die zulässige Spannung) /
  **Auslastung** (Spannung / zulässige Spannung in %, feste Skala 0–100 %, rot erst ab 100 %) /
  **Zug/Druck / Verformung**. Die Verformung wird überhöht gezeigt; die Angabe „× N überhöht · max. X mm“
  und der Schalter 1:1 nur in Advanced. Die Überhöhung bezieht sich auf die gerechnete Last, damit
  die Form über die Laststufen einer nichtlinearen Rechnung linear mitwächst. Halterungen und
  Lastpfeile sind im Ergebnis standardmäßig aus (ein gemeinsamer Schalter blendet sie ein).
  Nicht bewertete Stellen (Ränder fester Einspannungen, Punktlasten) sind **grau**.
- **Schnittebene** X/Y/Z – solange ein Schnitt aktiv ist, wird das Teil unverformt gezeigt
- **Genauigkeit (automatisches Konvergenzband)**: Nach jeder Rechnung werden im Hintergrund zwei weitere
  Würfelgrößen gerechnet (Faktor √2; bis 50k Würfel eine gröbere und eine feinere, darüber zwei gröbere,
  zusammen etwa die halbe Rechenzeit). Aus den drei Auslastungen folgen die beobachtete Konvergenzordnung p und
  eine Richardson-Extrapolation. Angezeigt wird „Rechnung stabil“ (Netze innerhalb 5 % – darunter liegt die
  Streuung durch das Würfelraster), ein Band (Essential nur der vorsichtige Wert: „eher das x-Fache“) oder
  bei weiter wachsender Spitze (p ≤ 0,3) der Hinweis auf eine scharfe Innenecke. Die Bewertung selbst
  bleibt die der Hauptrechnung. Code: `src/core/convergence.ts`.
- Die Ampel und die Material-Chips tragen zusätzlich ein Symbol (✓ / ! / ✕).
- Ändert man nach dem Rechnen nur Lastbeträge, wird das Ergebnis linear umgerechnet statt neu gerechnet.
- **Messwerte** (max. Spannung, zulässige Spannung, …) erst auf Klick
- **Materialvergleich**: zuerst nur das gewählte Material, weitere derselben Kategorie aufklappbar
  (Klick übernimmt), auf Wunsch alle Kategorien
- **Speichern**-Menü mit fünf Optionen: *Projekt mit Ergebnis* (`.breakpoint`, öffnet ohne Neurechnung;
  ältere `.printcheck`-Dateien lassen sich weiter öffnen), *Projekt ohne Ergebnis* (kleine Datei),
  *Bericht* (eigenständige HTML-Seite mit Bild, Bewertung, Modell- und Messwerten, druckbar als PDF),
  *Bild* (PNG der Ansicht) und *Messwerte* (CSV, Semikolon-getrennt). Code: `src/app/report.ts`.

Erklärtexte und der Hinweis zur Genauigkeit liegen hinter den ⓘ-Knöpfen; ein Bodenraster
(Maßstab unten links) und ein XYZ-Achsenkreuz helfen bei der Orientierung.

Oberfläche: helles und **dunkles Design** (Mond/Sonne oben rechts, folgt beim ersten Start der
Systemeinstellung), einheitliche Strich-Piktogramme statt Emojis. Die Auslastungs-Skala ist fest
(0–100 %); die übrigen Skalen laufen von **dunkelblau** (am wenigsten belastet) bis **rot** (Maximum
der bewerteten Stellen = Schwachstelle bzw. gemeldete max. Verformung).

**Wände & Infill (experimentell, nur FDM-Kunststoffe):** Standardmäßig wird jedes Teil massiv gerechnet.
Erst das Häkchen „Wände & Infill berücksichtigen“ (Badge *Experimentell*) bezieht die Füllung ein –
Essential als Voreinstellung (*Massiv*, *Leicht* 2 Wände/10 %, *Standard* 3 Wände/20 %, *Stabil* 4
Wände/40 %), Advanced mit Wanddicke in mm und Infill in %. Die Zellen innerhalb der Wanddicke (exakte
Abstandstransformation zur Oberfläche) zählen voll, das Infill mit Dichte ρ zählt mit 0,5·ρ Steifigkeit und
ρ Masse. Masse und Eigengewicht berücksichtigen die Füllung. **Achtung:** Ein Druckversuch an
30-mm-PLA-Würfeln zeigt, dass das Modell die Festigkeit bei 10–30 % Infill bis etwa 3-fach überschätzt
(das Knicken der Infill-Stege fehlt). Bis zur Kalibrierung nur als grobe Orientierung verwenden; ein so
gerechnetes Ergebnis trägt den Hinweis „Mit experimentellem Infill-Modell gerechnet“. Eine Änderung der
Füllung macht das Ergebnis ungültig (Neu berechnen), die Druckrichtung dagegen nicht.

### Materialien

Typische Werte aus Datenblatt bzw. Norm, keine Garantie. Gewählt wird im Material-Dialog mit
aufklappbaren Kategorien: in Essential Name + kurze Beschreibung, in Advanced die änderbare Tabelle
(Kategorie fest). Namen und Beschreibungen gibt es auf Deutsch und Englisch. `strength` bedeutet bei **Kunststoffen** die Zugfestigkeit des
Vollmaterials, bei **Metallen** die Streckgrenze Rp0,2 (Mindestwert). Zulässig ist
Festigkeit × Abminderung: Kunststoffe 0,5 (Druckqualität, Streuung), Metalle 1 (die Mindest-Streckgrenze
ist schon ein sicherer Kennwert). Den Schichtfaktor gibt es nur bei Kunststoffen.

| Kategorie | Materialien |
|---|---|
| Kunststoffe – FDM | PLA, PETG, ABS, ASA, PC, PA12 (Nylon), PA-CF, PLA-CF, PP |
| Kunststoffe – Resin | Standard-Resin (SLA/DLP), Tough-Resin (Druckrichtung ja, kein Infill) |
| Metalle | Baustahl S235/S355, Edelstahl 1.4301, Aluminium EN AW-6061-T6/6082-T6, Messing CuZn39Pb3, Titan Ti-6Al-4V (kein 3D-Druck) |

Bewusst nicht enthalten: TPU (stark nichtlinear) und Holz (stark anisotrop) – eine linear-isotrope
Rechnung wäre irreführend. Gespeicherte Materiallisten älterer Versionen werden beim Laden ergänzt
(eigene Werte bleiben, neue Materialien werden angehängt).

### Drei Programme: Festigkeit prüfen / Topologieoptimierung / Generatives Design

Beim Öffnen wählst du das Programm (Startbildschirm; direkt per `?app=check`, `?app=topo` oder `?app=gen`;
das ältere `?app=gd` öffnet die Topologieoptimierung). Festigkeit prüfen und Topologieoptimierung sind gleich
aufgebaut – 1 Modell, 2 Material, 3 Halterungen, 4 Lasten –, das Generative Design beginnt mit den Anschlüssen
(siehe unten). Alle behalten das geladene Teil, wenn du über den Programm-Knopf oben links wechselst.

- **Festigkeit prüfen** (Petrol/Blau): 5 Berechnen → Ergebnis mit Spannungen, Verformung, Sicherheit.
- **Topologieoptimierung** (Essential Gold, Advanced Rost) – entfernt nur Material, der Bauraum ist das Teil:
  5 Erhalten & Freihalten, 6 Ziel & Berechnen (möglichst steif / möglichst leicht; Advanced zusätzlich Auflösung, Stegdicke,
  Symmetrie, Lastfall-Gewichte) → eine optimierte Form. Methode: `docs/topology-optimization.md`.
- **Generatives Design** (Essential Rosa, Advanced Lila) – erzeugt neue Formen, standardmäßig **von Null**:
  1 **Anschlüsse** (Schraubenaugen/Zapfen, Auflageplatten; Position und Maße per Zahl – oder eine Datei
  importieren und auswählen, welche Objekte übernommen werden, die anderen werden gelöscht; mindestens ein
  Anschluss), 2 Halterungen und 3 Lasten auf deren Flächen (Last-Werkzeuge Fläche · Kreis · Punkt · Pinsel),
  4 **Bauraum & Freiraum** (Box um die Anschlüsse + Rand oder eigene Grenzen; Freiraum-Boxen/-Zylinder und vor
  Halterungs- und Lastflächen, damit Bohrungen frei bleiben; eigene Körper als Bauraum oder Freiraum nur in
  Advanced), 5 **Reihe berechnen**: eine grobe **Volumen-Reihe** – dieselbe Aufgabe mit 8 Materialmengen
  von viel zu wenig (45 % → 3 % des Bauraums), jede Stufe startet von der Form der vorigen. Danach schiebst du
  mit einem Regler durch die Stufen und siehst Gewicht, geschätzte Sicherheit (grob) und Steifigkeit, dazu ein
  Diagramm Gewicht–Sicherheit mit deinem Ziel-SF; rot heißt „zu schwach“. **Material und Ziel-SF wählst du
  erst hier** (das Material rechnet Masse und Sicherheit nur um, die Form bleibt gleich). „Diese Form fein
  rechnen“ rechnet die gewählte Stufe auf dem feinen Raster von ihrer Form aus und prüft sie normal nach.
  Advanced behält unter **„Gezielt rechnen“** den Weg mit fester Vorgabe: „Stärke vorgeben“
  (Sicherheitsfaktor – so wenig Material wie möglich) oder „Masse vorgeben“ (Gramm – so steif wie möglich mit
  dieser Masse), Vorschläge → Galerie mit nachgerechneter Masse und Sicherheit; zweite Stegdicke, mehrere
  Materialien, **Vielfalt** (Zufalls-Startfeld, Lastfall-Gewichte, Symmetrie, Bauraum aus einem
  Latin-Hypercube; spätere Vorschläge werden von früheren weggedrückt). Alternativ ein ganzes vorhandenes
  Teil als Bauraum. Die Galerie fasst gleiche Formen (IoU ≥ 0,8 der Voxel mit ρ̄ ≥ 0,5) zu Gruppen zusammen
  und zeigt je Gruppe einen Vertreter („+n ähnliche“). **Erkunden:** Filter (Mindest-SF, nur Pareto-Front),
  Vergleich von bis zu 3 Vorschlägen nebeneinander, „Von hier weiter“ (neuer Vorschlag mit anderem Ziel,
  startet von dieser Form), „Fein nachrechnen“ und **erst grob, dann fein** mit Zeitschätzung vorab. Stand,
  Messwerte und Plan:
  `docs/generative-design.md`.
- **Zahlenfelder** nehmen freie Eingaben an (leer, Minus, Komma); übernommen wird bei Enter oder beim
  Verlassen des Felds, Unsinn springt auf den alten Wert zurück, ↑/↓ ändern schrittweise.
- **Formen in einem Stück** (beide Design-Programme): „Möglichst leicht“ rechnet mit der robusten
  Formulierung (Wang, Lazarov & Sigmund 2011) – Steifigkeit und Spannungen einer etwas dünneren Version jeder
  Form –, damit keine Haarverbindungen entstehen, die nur im Rechenmodell halten. Lose Stücke werden entfernt;
  hängt eine Form nicht zusammen, zeigt der Check „nicht verbunden“ statt einer Sicherheit. Eine Last auf einem
  Teil ohne Lagerung ist auch in *Festigkeit prüfen* ein Fehler statt einer Warnung. Messwerte:
  `docs/generative-design.md` §2b.
- **Überhänge begrenzen** (beide Design-Programme, Advanced bzw. Zonen-Schritt): Filter nach Langelaar
  (2016) im Dichte-Pfad, Aufbaurichtung ±X/±Y/±Z; vermeidet Überhänge über 45° auf dem Voxelraster
  (keine Slicer-Prüfung, Brücken und Wandstärken nicht).
- **Brücken:** „Form nachrechnen“ öffnet eine Form in *Festigkeit prüfen*; dort führt „Zurück zur
  Topologieoptimierung“ bzw. „Zurück zum Generativen Design“ wieder zum Ergebnis. Aus *Festigkeit prüfen*
  führen Links in beide Design-Programme, aus der Topologieoptimierung einer ins Generative Design. Ein
  Projekt mit Variantenstudie öffnet sich im Generativen Design.

### Essential / Advanced

Oben in der Mitte schaltet **Essential ↔ Advanced** um (wird gespeichert). Die Modi haben eigene
Akzentfarben: Essential Petrol (#0D9488), Advanced Violett (#7C3AED). Advanced blendet zusätzliche
Zeilen direkt an Ort und Stelle ein. Beim Zurückschalten
bleiben aktive erweiterte Einstellungen wirksam – ein Hinweis-Chip „N erweiterte Einstellung(en)
aktiv“ zeigt sie an (*anzeigen* / *zurücksetzen*). Daneben: Lasteinheit **kg ↔ N**.

**Eingaben (Advanced)**
- Lastarten: *Kraft* (Richtung als Preset oder freier Vektor), *Fernlast* (Kraft an einem Punkt
  außerhalb, mit Hebelarm – RBE3-artig verteilt), *Lagerlast* (Bolzen drückt cosinusverteilt auf die
  Bohrungshälfte), *Drehmoment* (N·m um die Flächen- bzw. Bohrungsachse)
- Feste Lagerung je Achse X/Y/Z sperrbar (Symmetrie, einachsige Führung)
- Auflösung per Regler von *Am schnellsten* (20 k Würfel) bis *Am genauesten* (600 k), Standard 100 k
- Kreislast mit wählbarem Durchmesser
- Mehrere **Lastfälle** (LF 1, LF 2, …) und die Hüllkurve *Ungünstigster*
- Den früheren *Was-wäre-wenn*-Lastregler gibt es nicht mehr: Für eine andere Last neu rechnen (der lineare
  Teil skaliert intern weiter, z. B. für Grenzlast und Materialvergleich)
- **Druckrichtung** (beliebig, über den Druck-Schalter) + **Schichthaftung**: Normal- und Schubspannung in der
  Schichtfuge werden gegen σ_zul × Schichtfaktor geprüft (PLA 0,6, PETG 0,7, ABS/ASA 0,5; in der
  Materialtabelle änderbar). Ändern ohne Neurechnung.

**Auswertung (Advanced)**
- Ansichten σ₁, σ₃, σx/σy/σz, Dehnung, ux/uy/uz, Schichtbeanspruchung; manuelle Farbskala
- **Prüfpunkte**: Klick aufs Modell → von Mises, σ₁/σ₃, |u|, lokaler SF; CSV-Export
- **Lagerkräfte** je Lagerung (Fx, Fy, Fz, Summe = Last + Eigengewicht)
- **Steifigkeit** (N/mm bzw. N·m/°) aus der Nachgiebigkeit f·u
- **Details**: Würfelzahl, -größe, Freiheitsgrade, Iterationen, Rechenzeit und die **Netzkonvergenz**
  (Tabelle der drei Netze, beobachtete Ordnung p, extrapolierter SF, Bewertung); der SF in den Messwerten
  trägt das Band, z. B. „1,72 (1,55–1,72)“

> ⚠️ Abschätzung: Das Teil wird als massiv gerechnet – Wände & Infill nur mit der experimentellen
> Option; dazu kommt der konservative Abminderungsfaktor in der Materialtabelle. Ohne Druckrichtung
> wird isotrop gerechnet. Materialwerte sind typische Anhaltswerte.

## Entwicklung

```bash
npm install
npm run dev        # Entwicklungsserver
npm test           # Rechenkern-Tests inkl. Handrechnungen (~1 min)
npm run build      # statische Seite nach dist/
npm run preview    # gebaute Seite lokal ansehen
node e2e/smoke.mjs http://localhost:4173/ /tmp      # Browser-End-to-End-Test (Playwright)
node e2e/advanced.mjs http://localhost:4173/ /tmp   # dto. für den Advanced-Modus
node e2e/select.mjs http://localhost:4173/ /tmp     # Pinsel/Lasso, Rückgängig, Übernehmen
node e2e/parts.mjs http://localhost:4173/ /tmp      # Baugruppe mit zwei Materialien, Speichern/Öffnen
node e2e/apps.mjs http://localhost:4173/ /tmp       # drei Programme, Farben, Brücken
node e2e/topo.mjs http://localhost:4173/ /tmp       # Topologieoptimierung + Nachrechnen (einige Minuten)
node e2e/gen.mjs http://localhost:4173/ /tmp        # Generatives Design, Galerie, Projekt (ca. 10 min)
node e2e/genexplore.mjs http://localhost:4173/ /tmp # Vielfalt, Gruppen, Filter, Vergleich, Von hier weiter, Überhang, Projekt v4
node e2e/genscratch.mjs http://localhost:4173/ /tmp # Generatives Design von Null: Anschlüsse, Bauraum-Box, Massenvorgabe, Studie, Projekt; Topo ohne Bauraum
node e2e/genflow.mjs http://localhost:4173/ /tmp    # Ablauf Generatives Design: Zahlenfelder, Objektauswahl beim Import, Werkzeuge, Reihe / Gezielt rechnen
node e2e/gensweep.mjs http://localhost:4173/ /tmp   # Volumen-Reihe: Regler, Material danach, Feinrechnung der gewählten Stufe, Projekt (ca. 4 min)
```

Deployment: GitHub Actions (`.github/workflows/ci.yml`) testet jeden Push und veröffentlicht den
Default-Branch auf GitHub Pages (Repo-Einstellung *Pages → Source: GitHub Actions*).

## Rechenverfahren

| Schritt | Umsetzung | Datei |
|---|---|---|
| Import | mehrere Körper (STEP/OBJ/3MF-Objekte, getrennte Schalen); Testobjekte werden vor dem Voxelisieren konform verfeinert (Kantenlänge ≤ Größe/60) und vereinigt; Kontaktflächen zur Umgebung per Raster-Hash (Abstand ≤ 1 % der Größe) | `src/core/mesh.ts`, `src/core/contact.ts` |
| Voxelisierung | Umlaufzahl je Gitter-Säule (Vereinigung überlappender Körper; Paritäts-Fallback bei offenen Netzen); Voxelgröße aus Zielanzahl (Schnell ≈ 25 k, Genau ≈ 200 k, Advanced frei), an die dünnste Abmessung angepasst | `src/core/voxelize.ts` |
| Element | 8-Knoten-Hexaeder mit inkompatiblen Moden (Wilson/Taylor), statisch kondensiert – kein Shear-Locking bei Biegung. Alle Voxel gleich ⇒ eine Elementmatrix | `src/core/hex8.ts` |
| Randbedingungen | markierte Dreiecke → freie Voxel-Flächen (Abstand + Normalenrichtung); Last flächengewichtet verteilt; Eigengewicht auf exaktes CAD-Volumen normiert | `src/core/bc.ts` |
| Lagerungen | *Fest*: alle Knoten-Freiheitsgrade gesperrt. *Gleitend* / *Bolzen*: Penalty-Federn k·n nᵀ je Knoten (Flächennormale bzw. radial an der ganzen Wand, axial nur auf einem Knotenring in Wandmitte; Achse per Zylinder-Fit, auch bei Fasen/Senkungen), matrixfrei und im Multigrid mitvergröbert. Vorab Starrkörper-Check (Rang der 6×6-Gram-Matrix je Bauteil) → klare Meldung bei unzureichender Lagerung | `src/core/supports.ts` |
| Was wäre wenn | linear ⇒ je Knoten werden Spannungstensor und Verschiebung für Eigengewicht und jeden Lastfall gespeichert: σ = ρσ_G + λσ_c. Last λ, Dichte ρ, E-Modul und Druckrichtung lassen sich so exakt umrechnen (gleiches ν vorausgesetzt) | `src/core/whatif.ts` |
| Nachgiebige Lager | Jedes Lager hat ein **Gegenstück** (starr, Stahl, Alu, Holz, Kunststoff, Gummi; neue Lager: Stahl; wählbar nur in Advanced, Essential rechnet immer mit Stahl). Statt idealer Sperrung elastische Bettung (Winkler-Federn je Knoten, Fläche × c) mit der Steifigkeit eines Stempels auf elastischem Halbraum: c = E/((1−ν²)·0,88·√A), gedeckelt durch die Penalty-Steifigkeit. Fest: Federn in den gesperrten Achsen, Gleitend/Bolzen: in ihren Richtungen. Der Rand einer Einspannung bleibt eine verklebte Ecke (Spitze wächst mit der Netzfeinheit) und bleibt von der Bewertung ausgenommen | `src/core/supports.ts`, `src/core/analysis.ts` |
| Lasteinleitung über Gegenstück | Kraft auf Fläche/Kreis optional (nur Advanced; Essential: direkt) über ein Gegenstück (starr oder Material): starrer Körper mit Gelenk im Flächenschwerpunkt, über Kontaktfedern (normal c, tangential 0,05·c) an die Fläche gekoppelt. Mit A = K + S und Starrkörperabbildung B: Z = A⁻¹SB (6 rechte Seiten, ein Block-CG), (BᵀSB − BᵀSZ) q = [F; 0], Kontaktkräfte f = S(Bq − u). Drückt das Gegenstück, heben gezogene Knoten ab (Active-Set, ≤ 6 Durchgänge); zieht es, bleibt es verbunden. Ergebnis ersetzt die gleichmäßige Verteilung (Lastfälle, Was-wäre-wenn, Knicken unverändert). **Nichtlinear** wird der Kontakt in jedem Lastschritt mitgelöst (`NLStamp` in `nonlinear.ts`): Gegenstück kondensiert, q = M⁺(λ[F; 0] + BᵀSu) mit M = BᵀSB über die berührenden Knoten, Kontaktkraft f = S(Bq − u), Tangente S − SBM⁺BᵀS; berührende Knoten werden nach jedem konvergierten Newton neu bestimmt (gezogene heben ab, eindringende kommen hinzu; ≤ 3 Runden je Schritt, bei Zyklen nur noch Abheben), Start mit der Auflage der linearen Lösung; Vorkonditionierer mit den Kontaktfedern **Punktlasten** nie mehr auf einzelne Knoten: Kontaktfläche Radius ≥ 1,5 Voxel mit Hertz-Druck √(1 − (d/a)²) | `src/core/stamp.ts`, `src/core/loads.ts` |
| Lasten | Kraft flächengewichtet; Punkt-/Kreislast auf die Oberflächenknoten im Radius um den Klickpunkt (Punkt: Hertz-Fläche, s. o.; Kreise < 2 Schnell-Voxel werden wie Einspannungen von der Bewertung ausgenommen); Fernlast/Drehmoment RBE3-artig (f_i = w_i·θ×r_i, θ = I⁻¹M); Lagerlast cosinusgewichtet max(0, −n·d) | `src/core/loads.ts` |
| Lagerkräfte | gesperrte Freiheitsgrade: f − K·u; Penalty-Lager: S·u – Summe = Gesamtlast | `src/core/analysis.ts` |
| Schichthaftung | Normal-/Schubspannung auf der Schichtebene: √(max(σn,0)² + 3τ²) ≤ σ_zul·Schichtfaktor (Schubfestigkeit der Fuge = Zugfestigkeit/√3) | `src/core/tensor.ts` |
| Löser | matrixfreies CG, vorkonditioniert mit geometrischem Multigrid (V-Zyklus, Chebyshev-Glätter, dichte Cholesky auf grobem Gitter); Element-Kernel zur Laufzeit generiert. Alle Lastfälle und das Eigengewicht werden zusammen als **Block-CG** (O'Leary) gelöst: gemeinsamer Suchraum, je rechter Seite 20–35 % weniger Iterationen (Winkel 100k Würfel: 1 Lastfall + Eigengewicht 10,3 → 8,1 s, 3 Lastfälle + Eigengewicht 18,3 → 13,1 s, gleiche Ergebnisse). Bei fast abhängigen Lasten (z. B. zweimal dieselbe Fläche) bricht der Block ab und die Spalten werden einzeln fertig gerechnet | `src/core/fem.ts` |
| Mehrkern | Die Element-Schleife von K·x läuft auf bis zu 8 Threads (SharedArrayBuffer + Atomics): die z-Schichten werden in 2·P Blöcke geteilt, gerade und ungerade Blöcke in zwei Phasen – so schreiben zwei Threads nie denselben Knoten. Braucht eine cross-origin-isolierte Seite: Vite sendet COOP/COEP selbst, auf GitHub Pages ergänzt `public/coi-sw.js` sie (einmaliges Neuladen beim ersten Besuch). Sonst ein Thread, gleiches Ergebnis. 200k Würfel, 4 Kerne: 9,4 s statt 17,4 s. Ebenso verteilt: die Elementschleifen der nichtlinearen Rechnung (Kräfte, Tangente, α-Kondensation) und K_σ beim Knicken – als reine Funktionen in `nlkernels.ts`, Daten in SharedArrayBuffers, plastische Slots atomar vergeben. Winkel 95k Würfel, plastisch + groß + Knicken, 4 Kerne: 287 s → 147 s. `?threads=1` erzwingt einen Thread | `src/core/parallel.ts`, `src/core/nlkernels.ts`, `src/worker/pool.ts` |
| WASM-SIMD | Der Element-Kernel von K·x läuft als WebAssembly mit 128-bit-SIMD (zwei Zahlen je Befehl): das Modul wird zur Laufzeit Byte für Byte erzeugt (keine Abhängigkeit, kein Build-Schritt), feine Ebenen mit der Einheits-Elementmatrix als Konstanten, Galerkin-Grobebenen mit einer 24×24-Matrix je Element direkt im WASM-Speicher; die Pool-Threads rechnen auf geteiltem WebAssembly-Speicher. Ohne WASM-SIMD (oder unter 4000 Elementen) der JS-Kernel, Ergebnisse gleich bis auf Rundung. Halter 25k Voxel, 30 Iterationen, 1 Thread: 47,4 → 32,8 s; Topologie-e2e im Browser: 251 → 193 s. `?wasm=0` schaltet zum Vergleich ab | `src/core/wasmkernel.ts`, `src/core/fem.ts` |
| Parallele Läufe | Die grobe Volumen-Reihe läuft in zwei verschränkten Ketten (Stufen 0, 2, 4, … und 1, 3, 5, …) in zwei Workern, die Threads geteilt – auf dem groben Raster bringt der Thread-Pool allein nur ~10 %. Variantenstudien rechnen unabhängige Vorschläge (andere Materialien/Stegdicken, die Feinrunde) ab 4 Kernen zu zweit; Vorschläge mit Abstand zu früheren warten auf diese (gleiche Ergebnisse wie nacheinander). Reihe im Browser: 108 → 67 s. `?lanes=1` rechnet zum Vergleich nacheinander | `src/app/App.tsx`, `src/core/gen/variants.ts` |
| Spannungen | Gauß-Punkt-Spannungen auf Knoten extrapoliert und gemittelt, ein Durchgang tangentialer Glättung an der Oberfläche (dämpft Treppenstufen-Artefakte; nie über die Wanddicke hinweg, damit 1-Voxel-Wände ihre Biegespannung behalten) | `src/core/analysis.ts` |
| Feinrechnung an der Schwachstelle | Nach der Hauptrechnung wird ein Würfel von ±5 Voxeln um die am stärksten ausgelastete Stelle (Hüllkurve aller Lastfälle) mit einem Drittel der Voxelgröße neu voxelisiert und als **Submodell** gerechnet: auf den Schnittflächen die trilinear interpolierten Verschiebungen der Hauptrechnung (u = u_D, rechte Seite f − K·u_D), innen Eigengewicht und alle Lastfälle zusammen im Block-CG. Bewertet wird nur das Innere (ein grober Voxel Abstand zu den Schnittflächen); dort ersetzen die feinen Knoten die groben, auch für Was-wäre-wenn, Materialtausch und Skalieren. Die Anzeigepunkte im Bereich nehmen den höchstbelasteten feinen Oberflächenknoten ihres Umfelds (sonst würde eine schmale Kerbspitze weggemittelt). Liegt eine Halterung oder Last im Bereich, entfällt die Feinrechnung (Details zeigen den Grund). Lochplatte 100×40×5, Bohrung r = 5 unter Zug: grob 23,8 MPa, verfeinert 31,4 MPa, überall gleich fein gerechnet 30,2 MPa; Mehraufwand ≈ 0,4–1 s. Advanced: abschaltbar | `src/core/submodel.ts` |
| Knicken | lineare Eigenwert-Knickanalyse je Lastfall (standardmäßig an, Advanced abschaltbar): kleinster Lastfaktor λ_cr mit (K + λ K_σ) φ = 0, K_σ = Anfangsspannungsmatrix aus den Elementmittelspannungen des Lastfalls. Gelöst als größter Eigenwert von −K_σ φ = μ K φ mit LOBPCG (ein Vektor, K-orthonormal), vorkonditioniert mit einem Multigrid-V-Zyklus – keine inneren Lösungen, ≈ +30 % Rechenzeit. Zulässig = λ_cr × Abminderung, geht als weiteres Kriterium in Sicherheitsfaktor, Grenzlast und Empfehlung ein; λ_cr skaliert mit E (Materialwechsel) und mit der Last. Knickform als Ansicht. Eigengewicht nicht in K_σ | `src/core/buckling.ts` |
| Nichtlinear (Advanced/Essential optional) | Für einen Lastfall: **Plastizität** (Fließfläche druckabhängig nach Raghava, σ_Druck = r·σ_Zug mit r = 1,3 für Kunststoffe (PLA 1,45) und 1 für Metalle (= von Mises); assoziiertes Fließen (plastische Querzahl (2 − r)/(1 + r) = 0,30), Rückprojektion geschlossen in Deviator und Druck, symmetrische konsistente Tangente; r = 1: J2 mit radialer Rückprojektion; stückweise lineare Fließkurve Streckgrenze → Rm bei ε_u, danach ideal plastisch bis Bruchdehnung; Metalle: Re/Rm/A aus der Tabelle, Kunststoffe: Fließbeginn 0,8·Rm) und/oder **große Verformungen** (Total-Lagrange, Green-Lagrange-Dehnung, 2. Piola-Kirchhoff-Spannung; inkompatible Moden als eigene Unbekannte). Newton-Verfahren mit matrixfreier konsistenter Tangente, CG mit Block-Vorkonditionierung (elastischer Multigrid-V-Zyklus), Energie-Liniensuche; Laststeigerung mit Schrittweitensteuerung, Eigengewicht konstant. Versagen: duktiler Bruch über Schädigung D = Σ Δε_p / (A · f(η)) mit Spannungsmehrachsigkeit η (Rice–Tracey für η ≥ 0, f = 1 im einachsigen Zug; für −1/3 < η < 0 steigend ∝ (1 + 3η)^−0,46 nach Bao–Wierzbicki, kein Bruch für η ≤ −1/3, also nicht unter Druck), Festigkeit (elastisch) oder Schichthaftung erreicht; kein Gleichgewicht mehr ⇒ Kollaps (Fließgelenk-Mechanismus, Durchschlagen/Knicken). Das Kriterium wird **nichtlokal** ausgewertet: Mittel über alle Knoten im Abstand < ℓ = 1 mm (etwa eine Linienbreite), Gewicht (1 − r²/ℓ²)² × Knotenvolumen; ℓ ≤ Voxelgröße ⇒ lokal. Der **erste Anriss** (Kriterium = 1) beendet die Rechnung nicht, er wird eingegabelt und als Hinweis gezeigt; danach fallen Elemente mit gemitteltem Kriterium ≥ 1 aus (Steifigkeit × 10⁻³, „Element-Erosion“), bei gleicher Last wird neu ins Gleichgewicht gerechnet, bis der Riss steht (≤ 12 Runden); findet sich kein Gleichgewicht mehr, läuft der Riss durch ⇒ Bruchlast = letzte gehaltene Last. Grenzlast auf 2 % (Modus „Genau“) bzw. 5 % („Schnell“) eingegabelt, das Intervall wird angezeigt; zulässig = Versagenslast × Abminderung; gilt die Rechnung für das gewählte Material, ist sie Grundlage der Bewertung (Knicken bleibt Grenze). Last-Verformungs-Kurve und bis zu 8 Lastschritte (Spannung, Verformung, plastische Dehnung) | `src/core/nonlinear.ts` |
| Bewertung | von Mises; nur eine Zone von 2 „Schnell“-Voxeln um den *Rand* fester Lagerungen (≥ 2 gesperrte Achsen) und um Punktlasten wird ausgeklammert (Singularitäten); das Innere großer Einspannflächen wird bewertet. Max. Verformung ebenfalls ohne diese Stellen, Steifigkeit bei Punktlast nicht angegeben. Bohrungen, Bolzen, Gleitlager und Lastflächen werden ausgewertet. σ_zul = Festigkeit × Abminderung; Grenzlast löst σ_eq(σ_G + λσ_L) = σ_zul (σ_eq nach Raghava, für r = 1 von Mises; bleibt quadratisch in λ), „empfohlen“ dasselbe mit σ_zul / SF_grün | `src/core/whatif.ts` |
| Topologieoptimierung (eigenes Programm; Stand Stufe 1, v2 siehe `docs/topology-optimization.md`) | Topologieoptimierung im Bauteilvolumen nach SIMP: Steifigkeit E·(10⁻³ + (1−10⁻³)ρ³) je Voxel, minimiert wird die Summe der Nachgiebigkeiten fᵀu aller Lastfälle (ohne Eigengewicht) bei vorgegebenem Materialanteil (Schieber 10–90 %). Dichtefilter (lineares Hütchen, Radius 2 Voxel) gegen Schachbrettmuster, Heaviside-Projektion des gefilterten Felds (η = 0,5, Schärfe β = 1 → 16, verdoppelt, sobald die Steifigkeit steht) für eine klare Schwarz-Weiß-Form – ohne sie bleiben große graue Bereiche, und der Schnitt bei 0,5 zerlegt die Struktur. Optimality-Criteria-Update (Bisektion auf λ, Schrittweite 0,2) über Projektion und Filter, Voxel an Lagern und Lasten bleiben voll. Je Iteration ein CG-Lösen mit Warmstart (Toleranz 10⁻⁴) auf demselben Mehrgitter, dessen Elementgewichte nur umgewichtet werden (`reweightHierarchy`). Ende bei β = 16 und Änderung < 0,01 bzw. stehender Steifigkeit, sonst nach 80 Iterationen; Raster höchstens 100 k Voxel. Ergebnis: geglättete Oberfläche (ρ = 0,5, Taubin; Zellen, die sich nur an einer Kante berühren, werden überbrückt, damit jede Kante genau zwei Dreiecke hat) als STL. **Nachrechnen** (Stufe 2): die Oberfläche wird zum Modell, Halterungen und Lasten werden geometrisch übertragen (Dreiecke, deren Schwerpunkt ≤ 1 Voxel von der markierten Fläche liegt und die gleich ausgerichtet sind; `src/core/transfer.ts`), gerechnet mit halber Voxelgröße der Optimierung, damit dünne Stege erhalten bleiben; „Zurück zum Original“ stellt alles wieder her. Grenzen: optimiert nur die Steifigkeit, keine Überhang-/Mindestwandregeln | `src/core/topo/optimize.ts` |

Teile, die mit keiner Halterung verbunden sind, werden ignoriert (Warnung).
Einheiten intern: mm, N, MPa, t/mm³.

## Qualitätssicherung

`npm test` prüft u. a. (Modus „Genau“ < 5 %, „Schnell“ < 15 % Abweichung, gegen die *nominale*
CAD-Geometrie):

| Testfall | Größe | typ. Abweichung Genau |
|---|---|---|
| Kragbalken 100×10×10, Einzellast | Durchbiegung (Timoshenko) | 1,0 % |
| | Biegespannung bei L/4, L/2, 3L/4 | 0,2 % |
| | gemeldetes Maximum vs. Balkentheorie am Ort | 0,7 % |
| Zugstab | σ = F/A, Verlängerung FL/EA | 0,0 % / 0,4 % |
| Kragbalken unter Eigengewicht | Durchbiegung, Biegespannung, Masse | 0,6 % / 0,4 % / 0 % |
| Rundstab (Treppenstufen-Oberfläche) | σ = F/A, Verlängerung, Maximum | < 5 % |
| um 30° gedrehter Kragbalken | Durchbiegung, Maximum | < 5 % |
| Netzkonvergenz | 3 Voxelgrößen, Änderung der feinsten zwei | < 2 % |
| Balken auf zwei Bolzen (Querbohrungen), Mittellast | Durchbiegung, Biegespannung | 0,5 % / 0,4 % |
| Zugstab auf drei gleitenden Flächen | σ = F/A, Verlängerung (exakt einachsig) | < 1 % |
| Was wäre wenn | Laständerung bzw. Materialwechsel PLA→ABS vs. echte Neurechnung | < 10⁻⁶ |
| Lagerkräfte | Summe = Last + Eigengewicht; zwei Bolzen tragen je die Hälfte | < 0,5 % |
| Generatives Design, Kragbalken 60×4×20 (40 %) | Materialanteil, Fachwerk-Kragarm, Oberfläche geschlossen, STL-Größe | 0,0 % / Steifigkeit 35 % des Vollteils |
| Generatives Design nachgerechnet, Kragbalken 40×4×12 (40 %) | Verformung der übernommenen Form vs. Vorhersage der Optimierung; übertragene Einspannfläche | 2,01 × vs. 2,11 × des Vollteils / 70–110 % der Fläche |
| Steifigkeit | F/δ vs. Balkentheorie | 1,0 % |
| Torsion Vierkantstab | τ_max, Verdrehwinkel vs. Saint-Venant | 0,6 % / 0,3 % |
| Fernlast / Lagerlast | Momentenverhältnis, nur untere Bohrungshälfte belastet, Gesamtkraft exakt | < 1 % |
| achsweise Sperrung | exakter einachsiger Zug; nur eine Achse ⇒ „nicht ausreichend gelagert“ | < 1 % |
| Lastfälle | jeder Lastfall = Einzelrechnung, Hüllkurve = ungünstigster | < 10⁻⁶ |
| Schichthaftung | maßgebend quer zu den Schichten, wirkungslos längs; Torsion mit Schichten quer zur Achse: Schub maßgebend | – |
| Platte mit Bohrung d/W = 0,25 (Zug) | Kerbspannung vs. Heywood, Ort der Schwachstelle | 5,8 % (600 k: 0,5 %) |
| Kragbalken t = 6,3 / 5,7 / 2,4 mm mit 1-mm-Würfeln | Durchbiegung, Randspannung (Wand kein Vielfaches der Würfel) | ≤ 1,2 % / ≤ 1,5 % |
| Hohlbalken 10×10, 1 mm Wand, 0 % Infill | Durchbiegung vs. I_hohl, Masse | 1,7 % / 0 % |
| 1-Voxel-Platte unter Biegung | Randspannung vs. Balkentheorie | < 0,1 % |
| Lasche mit Lagerlast | Schwachstelle am Nettoquerschnitt der Bohrung | – |
| Lasche am Bolzen gehalten | Maximum zwischen Bolzenlösung unendliche Platte (Kelvin + Michell) und Lagerlast; Lagerkräfte | im Intervall / < 0,5 % |
| breite Platte, Bohrung am Bolzen | Spitze an der gezogenen Wand, > Lösung unendliche Platte, < Lagerlast | 1,18 / 1,22 × Lösung |
| Platte mit Bohrung, Schnell | Kerbspannung vs. Heywood | 12,9 % (Grenze 15 %) |
| Kragbalken: Maximum vs. F·(L−x_e)·c/I | Einspannung um Ausschlusszone x_e verschoben, Ort ≤ H/2 | 4,0 % / gedreht 2,2 % |
| Bolzen, Last quer | Spitze an der Bohrung Schnell → Genau | 6,5 % (< 10 %) |
| Punktlast | max. Verformung Schnell ↔ Genau, Balkentheorie | < 3 % / < 5 % |
| Bohrung mit Fase/Senkung | ganze Wand aus einem Klick, Achse | exakt |
| Oberflächenwerte | Plattenrand t = 1,4 / 0,7 vs. Balkentheorie bzw. Knotenfeld | 3,4 % / 3,3 % |
| Bohrungsauswahl | 6-, 8- und 48-eckige Bohrung komplett aus einem Klick; Bolzen auf Einzelfacette ohne NaN | – |
| Grenzlast / empfohlen | mit Eigengewicht und Schichtkriterium: SF genau 1 bzw. SF_grün | < 10⁻⁶ |
| Mehrere Körper | Vereinigung überlappender Körper, Schalen-Erkennung, Verfeinerung (dicht, Volumen exakt), Kontaktfläche | exakt |
| Punkt-/Kreislast | Gesamtkraft, Radius, Lagerkraft | < 10⁻⁶ |
| Zugstab auf nachgiebiger Einspannung | Zusatzverlängerung vs. F/(c·A) | < 5 % |
| Kragbalken, Einspannung an Stahl / Kunststoff | Verformung größer als starr, Spannung (ohne Rand) wie starr | < 5 % |
| Starres Gegenstück auf Stirnfläche (Zug und Druck) | Fläche verschiebt sich gleichmäßig, Lagerkraft = Last | < 0,5 % |
| Gummi-Gegenstück | ≈ gleichmäßiger Druck | < 2 % |
| Projektdatei | Achs-Sperren, Gegenstück der Lager und Lasten bleiben erhalten | exakt |
| Euler-Knickstab (eingespannt–frei) 100×4, 200×6, 60×10 | Knicklast vs. π²EI/(4L²) | 0,1 % / 0,1 % / 1,4 % (Schub) |
| Zugstab | kein Knicken (λ_cr = ∞) | – |
| Zugstab S235 plastisch | Versagenslast vs. Rm·A | 0,3 % |
| Kragbalken ideal plastisch | Fließgelenk-Last vs. M_p/L (kurzer Balken, Einspannung behindert) | +15 % (Grenze +20 %) |
| Elastica (PL²/EI = 1, große Verformung) | Spitzenabsenkung vs. 0,302·L (linear: L/3) | < 6 % (fein: 0,1 %) |
| Nichtlinear: Skalieren, Materialwechsel | Versagenslast in kg bleibt, anderes Material ⇒ linear | exakt |
| Raghava-Fließfläche | einachsig Zug σ und Druck r·σ auf der Grenze; Druckstab PLA trägt linear r-mal mehr als Zugstab | exakt / < 3 % |
| Duktiler Bruch | Druckklotz S235 plastisch: kein Bruch (η = −1/3); PLA-Stab plastisch: Zug versagt bei Rm·A, Druck bei r·Rm·A ohne Bruch | – / < 4 % |
| Reine Biegung 80×10×4 PLA (Bambu-Datenblatt σ_t 35 MPa, A 12,2 %), Endmomente über Stahlblöcke | scheinbare Biegebruchspannung vs. vollplastisch: r = 1 → 1,5·σ_t = 52,5 MPa; r = 1,3 → 3σ_tσ_c/(σ_t+σ_c) = 59,3 MPa | 52,1 / 59,3 MPa (−1 % / 0 %) |

Dazu Element-Tests (Symmetrie, Starrkörpermoden, Patch-Test), Voxelisierung, Import,
Fehlerfälle (u. a. nur ein Bolzen / nur eine Auflage ⇒ „nicht ausreichend gelagert“),
Projektdatei-Round-Trip und Vollständigkeit der Übersetzungen (DE/EN).

## Bekannte Grenzen
- **Scharfe Innenecken** (ohne Radius) sind mathematische Spannungssingularitäten: die Spitzenspannung
  steigt mit feinerem Netz weiter an – auch durch die Feinrechnung an der Schwachstelle (Beispiel-Winkel,
  Schnell: 11,0 MPa ohne, 15,3 MPa mit Feinrechnung). Reale Radien modellieren – mit Verrundung konvergiert
  das Ergebnis. Entlang einer langen Kante zeigt nur der fein gerechnete Abschnitt die höhere Spitze.
- Voxel-Treppenstufen: schräge/runde Flächen werden stufig abgebildet; Wände mit < 2 Voxeln Dicke
  werden gewarnt.
- Wände, die dünner als ein Würfel sind und nicht auf dem Raster liegen (z. B. 0,7 Würfel): die
  Randspannung liegt bis ca. 30 % zu niedrig (Randgewichtung des einzelnen Würfels). Feinere Auflösung
  wählen; Wände ab ~1 Würfel sind innerhalb weniger Prozent.
- Teilweise gefüllte Randwürfel: Der Voxelizer misst je Würfel den Füllgrad (4×4 Strahlen) und je Achse,
  wie weit die echte Oberfläche über die Würfelkante hinaus- bzw. hereinragt. Dünne Wände (≤ 8 Würfel)
  bekommen Randgewichte, deren Biegesteifigkeit der echten Wanddicke entspricht; sonst zählt jeder
  Würfel mit seinem Füllgrad. Randspannungen werden auf die echte Oberfläche extrapoliert. Damit
  springen Verformungen nicht mehr mit der Auflösung (vorher bis 15 %, bei 2,4-mm-Wand +70 %).
- Lager sind standardmäßig nachgiebig (Gegenstück Stahl, wählbar bis „starr“). Die Bettung ist verklebt
  (beidseitig, kein Abheben am Lager); an der Kante einer Einspannung bleibt eine Spannungsspitze, diese Zone
  wird bei der Bewertung ausgeklammert. Gegenstücke bei Lasten können abheben (einseitiger Kontakt), Reibung
  ist pauschal (tangential 5 % der Normalsteifigkeit).
- *Bolzen* hält die ganze Bohrungswand radial fest (auch die Rückseite, kein Abheben) – wird Last über die
  Bohrung eingeleitet, ist das zu günstig; dafür die *Lagerlast* verwenden. Die Spitze liegt dann an der
  Seite, an der der Bolzen „zieht“. Axial hält nur ein Ring in Wandmitte: Lasten längs der Bolzenachse
  sind physikalisch nicht sinnvoll (ein glatter Bolzen trägt sie nicht) und werden nur grob abgebildet.
  Die starre radiale Haltung erzeugt an der Kante Bohrungswand/Oberfläche eine Singularität: feiner als
  „Genau“ wächst die Spitze dort weiter (0,5 mm: 1,22×, 0,4 mm: 1,79× der analytischen Lösung).
- Kerbspannungen an kleinen Bohrungen brauchen genug Würfel über den Radius: im Modus „Schnell“
  (Bohrung Ø10 ≈ 10 Würfel) liegt die Spitze ohne Feinrechnung bis 15 % zu niedrig, „Genau“ ≈ 6 %, feinste Stufe
  < 1 %. Die Feinrechnung an der Schwachstelle gleicht das für die maßgebende Kerbe weitgehend aus; weitere
  Kerben außerhalb ihres Bereichs bleiben grob. Im Zweifel auf das Konvergenzband achten.
- *Gleitend* ist beidseitig (kein Abheben) und reibungsfrei. Eine breite Auflagefläche verhindert
  dadurch auch das Kippen und wirkt teilweise wie eine Einspannung – für eine echte „gelenkige“
  Lagerung den Bolzen verwenden.
- Materialvergleich und Was-wäre-wenn vernachlässigen Unterschiede in der Querkontraktionszahl ν.
- Schichthaftung: einfaches Festigkeitskriterium mit Pauschalfaktor; die Steifigkeit bleibt isotrop.
- Infill (experimentell) ist „verschmiert“ (homogenes Ersatzmaterial, Faktor 0,5·ρ für typische
  Gitter/Gyroid-Muster); Spannungen und Knicken einzelner Infill-Stege werden nicht aufgelöst – bei wenig
  Infill wird die Festigkeit deutlich überschätzt. Deckschichten oben/unten zählen wie Wände.
- Lineare Rechnung (Standard): linear-elastisch bis zur Festigkeit, kleine Verformungen; biegt sich das Teil
  um mehr als 3 % seiner Größe, erscheint eine Warnung. Die nichtlineare Rechnung (Plastizität / große
  Verformungen) gilt für einen Lastfall und das gerechnete Material; Materialwechsel und Hüllkurve fallen
  auf die lineare Bewertung zurück. Kunststoffe sind dort vereinfacht elastisch-plastisch (keine
  Viskoelastizität/Kriechen, keine Zug-Druck-Asymmetrie). Kerbwirkung bei Dauerlast und Schweißnähte
  werden nicht betrachtet.
- Knicken: ideal gerades Teil (Verzweigungslast); Vorverformungen senken die reale Knicklast, deshalb die
  Abminderung. Die nichtlineare Rechnung mit großen Verformungen erfasst Stabilitätsversagen direkt (Kollaps).
- Nichtlineare Rechnung dauert ein Vielfaches der linearen (je Lastschritt mehrere Newton-Iterationen).
- Laufzeit (Desktop): Schnell ≈ 5 s, Genau ≈ 30–60 s.
- Volumen-Reihe (Generatives Design): grobe Vorschau mit etwa einem Drittel der Voxel; die Sicherheit je Stufe ist
  eine Schätzung aus der Spitzenspannung (gegen die Nachrechnung 0,78–0,97 ×) und wird erst nach „fein rechnen“
  normal geprüft; keine Fertigungsregeln, Material isotrop.

## Noch nicht enthalten
Anisotrope Steifigkeit, Kontakt/Abheben, mitgerechnete Umgebungskörper, Ermüdung, TPU,
STEP-/Bericht-Export der Ergebnisse. Für später notiert: Rechnen auf der Grafikkarte (WebGPU) und
KI-basierte generative Modelle.

Ebenfalls für später notiert (Wunsch, noch nicht geplant):
- **Umfeld mitrechnen (Kontakt mit anderen Körpern):** Bauteile im oder am Teil sollen mit ihrer Steifigkeit und als
  Kontaktpartner in die Festigkeitsprüfung eingehen. Beispiel 1: Ein Metallbolzen in einer Bohrung stützt das Loch;
  heute sieht die Rechnung nur die Lagerung oder Last an der Bohrungswand, nicht den Bolzen als Körper. Beispiel 2:
  Das Teil biegt sich so weit, dass es auf ein Objekt stößt; ab dann trägt das Objekt mit (Spalt schließt sich,
  Kontakt). Ziel: realistischere Ergebnisse und ein Alleinstellungsmerkmal. Verwandt mit „Kontakt/Abheben“ und
  „mitgerechnete Umgebungskörper“; Grundlage: Kontakt-Erkennung (`src/core/contact.ts`) und die nichtlineare Rechnung
  (`src/core/nonlinear.ts`).
- **Nichtlinear: neue Abbruchbedingung.**
  - Angegebene Last erreicht, ohne Bruch: weiterrechnen, bis das Teil bricht (wie heute, mit der Obergrenze 25-fach
    plastisch bzw. 10-fach der linearen Bruchlast).
  - Bruch vor der angegebenen Last: den ersten Bruch (Stelle, Lastfaktor) speichern und im Ergebnis zeigen, für die
    Rechnung aber ignorieren und weiterrechnen, bis die angegebene Last erreicht ist.
  - Offen: Gibt es vor der angegebenen Last kein Gleichgewicht mehr (Kollaps), kann nicht weitergerechnet werden;
    dann dort stoppen und das klar anzeigen.
  - Heute endet die Rechnung beim ersten Versagen (Bruchlast auf 2 % bzw. 5 % eingegrenzt), bei Kollaps oder an der
    Obergrenze (`runNonlinear`).

- **Nichtlinear: realistischere Bruchlast (Abgleich mit Versuchen, z. B. Kran ES101).** Früher meldete die Rechnung
  „Bruch“, sobald an einem einzigen Knoten die Schädigung 1 erreicht war; das war zu pessimistisch und netzabhängig.
  1. ~~Schädigung über eine kleine Länge mitteln~~ **umgesetzt**: Kriterium gemittelt über ℓ = 1 mm (`NONLOCAL_LENGTH`).
  2. ~~Versagen erst bei echtem Lastabfall melden~~ **umgesetzt**: der erste Anriss wird nur als Hinweis gezeigt,
     danach fallen angerissene Elemente aus, bis der Riss durchläuft (Messwerte siehe unten).
  3. ~~Lasteinleitung über Kontakt in der nichtlinearen Rechnung~~ **umgesetzt** für Lasten über ein Gegenstück
     (Messwerte siehe unten); ein Bolzen/Haken als eigener Körper bleibt Teil von „Umfeld mitrechnen“.
     Vorprüfung mit dem vorhandenen „Gegenstück“ (Lastverteilung einmal linear bestimmt, dann fest), Kran ES101:
     Schnell ohne Gegenstück 27,2 kg (Ringrand) → Kunststoff-Gegenstück 29,0 kg (Armwurzel), Stahl-Gegenstück
     25,7 kg (Anriss 22,2 kg an der Stahlkante); Genau mit Kunststoff-Gegenstück 25,0 kg, wieder am Ringrand. Die
     Lasteinleitung bewegt das Ergebnis also deutlich, aber eine feste Druckverteilung reicht nicht: am Ringrand
     muss sich der Kontaktdruck mit dem Fließen umlagern können (echter Kontakt in der nichtlinearen Rechnung).
  4. ~~Material kalibrieren~~ **umgesetzt** mit den Prüfkörpern aus dem Bambu-Datenblatt (PLA Basic, TDS V3.0) als
     zweitem Teil: „PLA zäh (Bambu Basic)“ hat jetzt die Datenblattwerte (Messwerte siehe unten). Der Kran bleibt
     dabei offen.

  Messwerte zu 1 und 2 (PLA, erster Anriss bzw. Bruchlast):

  | Fall | vorher (Einzelknoten, erster Anriss = Bruch) | jetzt (gemittelt, bis Lastabfall) |
  |---|---|---|
  | Lochplatte 40 × 12 × 2, Ø 4, Zug, h 0,5 mm | 667 N | Anriss 908 N, Bruch 970 N |
  | dieselbe, h 0,33 mm | 862 N (+29 % gegenüber h 0,5) | Anriss 947 N (+4 %) |
  | Biegebalken 40 × 6 × 6, h 1 / 0,5 mm | 0,861 / 0,853 | 0,861 / 0,861 (Riss läuft sofort durch) |
  | Wandwinkel (Beispiel), 5 kg, im Browser | 47,1 kg | 47,5 kg (Riss läuft sofort durch) |
  | Kran ES101, Schnell (h 0,54 mm) | 26,4 kg | Anriss 27,0 kg, Bruch 27,2 kg |
  | Kran ES101, Genau (h 0,27 mm) | 22,6 kg | Anriss 23,4 kg, Bruch 23,4 kg (Riss läuft sofort durch) |

  Abweichungen vom Plan: Der Riss wird als Ausfall ganzer Elemente abgebildet (Steifigkeit × 10⁻³), nicht als
  scharfe Rissfläche; ein Element fällt aus, wenn das Mittel des gemittelten Kriteriums über seine Knoten 1 erreicht.
  Läuft der Riss sofort durch (spröde, glatte Teile), bleibt die Bruchlast beim ersten Anriss. Beim Kran bringt das
  wenig: der Riss an der Lastbohrung läuft praktisch sofort durch, die verbleibende Lücke zum Versuch (> 30 kg) liegt
  vor allem an der Lasteinleitung (Punkt 3) und den Materialwerten (Punkt 4). Auch der Abstand Schnell ↔ Genau bleibt beim Kran
  (27,2 vs. 23,4 kg, vorher 26,4 vs. 22,6 kg): er kommt dort von der Spannungsspitze an der Lastbohrung, die mit
  feinerem Netz schärfer aufgelöst wird, nicht vom Kriterium selbst. Rechenzeit: ein zusätzlicher
  Lastschritt nach dem Anriss (Wandwinkel 111 s → 131 s); wächst der Riss stabil, entsprechend mehr.

  Messwerte zu 3 (Kontakt des Gegenstücks in der nichtlinearen Rechnung, Last über Gegenstück):

  | Fall | feste lineare Verteilung | Kontakt mitgelöst | Rechenzeit fest / Kontakt |
  |---|---|---|---|
  | Balken 40 × 6 × 6 PLA, Kunststoff-Gegenstück, elastisch | – | max. Verschiebungsdifferenz 0,35 % | 1,5 / 1,6 s |
  | derselbe, Bruchlast (Faktor) | 14,29 | Anriss 14,20, Bruch 14,29 | 8 / 12 s |
  | derselbe, Stahl-Gegenstück, elastisch | – | 5,5 % (andere Auflage: Knoten heben ab) | 1,2 / 3,0 s |
  | derselbe, Stahl-Gegenstück, Bruchlast | 14,29 | Anriss 14,20, Bruch 14,29 | 8 / 31 s |
  | derselbe, starres Gegenstück, Bruchlast | 11,88 (Kantenspitze) | Anriss 14,19 (Druck lagert um) | 7 / 44 s |
  | Wandwinkel (Beispiel), 5 kg, Kunststoff-Gegenstück, Node | 49,0 kg ohne Gegenstück | Bruch 50,4 kg | 102 / 257 s |
  | derselbe im Browser (e2e) | 47,5 kg ohne Gegenstück | Bruch 48,7 kg | 8,5 / ~18 min (parallel belastet) |
  | Kran ES101, Schnell, Kunststoff-Gegenstück | Kollaps 29,0 kg (Anriss 28,8) | Bruch 29,9 kg an der Armwurzel | 366 / 572 s |
  | Kran ES101, Genau, Kunststoff-Gegenstück | 25,0 kg am Ringrand | hält 27,45 kg, Bruch zwischen 27,45 und 28,21 kg eingegrenzt (Lauf nach 2 h abgebrochen) | 4453 / > 7070 s |

  Abweichungen vom Plan: Kein Bolzen als eigener Körper, sondern das vorhandene Gegenstück (starrer Körper mit
  Gelenk, Federn normal c, tangential 0,05·c) wird in der nichtlinearen Rechnung mitgelöst. Die berührenden Knoten
  werden nicht in jeder Newton-Iteration, sondern nach jedem konvergierten Newton neu bestimmt (höchstens 3 Runden je
  Lastschritt; wechselt die Auflage im Kreis, dürfen Knoten nur noch abheben): mit dem direkten Ansatz konvergierte
  Newton bei steifen Gegenstücken nicht. Die Auflage ist daher nach dem letzten Lastschritt nicht immer exakt
  (Knoten können wenig ziehen oder eindringen). Kein Reibungsmodell (tangential pauschal 5 %). Kontakt kostet bei
  weichen Gegenstücken etwa 1,5–2,5×, bei Stahl/starr 4–6× Rechenzeit. Die Genau-Rechnung am Kran ist damit
  über 2 h lang; dort ist die Rechenzeit der Flaschenhals.

  Messwerte zu 4 (Prüfkörper des Bambu-Datenblatts nachgerechnet, nichtlinear, voll gefüllt, flach gedruckt):

  | Fall | gemessen (Datenblatt) | PLA (E 3500, 50 MPa) | Datenblattwerte (E 2580, 35 MPa, 12,2 %) |
  |---|---|---|---|
  | Zugstab ISO 527, Messbereich 10 × 4 | 35 ± 4 MPa | 49,7 MPa | 35 MPa (Rm · A, trivial) |
  | Biegestab ISO 178, 80 × 10 × 4, Stützweite 64, h 0,5 | 76 ± 5 MPa = 12,9 kg | 16,9 kg = 99 MPa | 12,9 kg = 76,0 MPa, Bruch Mitte unten |
  | derselbe, h 1, ohne geometrische Nichtlinearität (Test) | | | 12,4 kg = 73,1 MPa (39 s) |
  | Durchbiegung elastisch, Stabende, mm/kg | Balkentheorie | 0,390 (Theorie 0,395) | 0,530 (Theorie 0,535) |
  | Kran ES101, Schnell, Kunststoff-Gegenstück | > 30 kg | 29,9 kg | 22,7 kg (Armwurzel) |

  Ergebnis: Mit den Datenblattwerten trifft die Rechnung den Biegeversuch genau. Das Verhältnis Biege- zu
  Zugfestigkeit (76 / 35 = 2,2) entsteht aus Fließgelenk, höherer Druckfestigkeit und Bruchdehnung, ohne eigenen
  Biegefaktor. Das bisherige PLA (50 MPa) ist für Bambu PLA Basic im Zug 43 % und in Biegung 31 % zu stark. Der Kran
  passte damit nur, weil das zu starke Material einen anderen Fehler beim Kran ausgeglichen hat; mit den
  Datenblattwerten liegt er bei 22,7 kg, also 25 % unter dem Versuch (auf der sicheren Seite).

  Abweichungen vom Plan: Kalibriert wurde nicht am Kran, sondern am Datenblatt, weil der Kran sich mit dem
  Biegeversuch nicht vereinbaren lässt. Die Ursache am Kran (Lagerung, Lasteinleitung, Druckeinstellungen,
  Druckrichtung, oder der Versuch hat nur gehalten und ist nicht gebrochen) ist noch offen. Die Prüfkörper des
  Datenblatts waren getempert (55 °C, 8 h); ungetemperte Teile können abweichen. Das allgemeine „PLA“ bleibt
  unverändert. Bei der Biegung im Modell wird die Stabmitte gehalten und die Auflagerkräfte kommen über
  Stahl-Gegenstücke; feste Linienauflager klemmen den Stab (3,4× zu steif, Bruch am Auflager).

## Lizenzen
BreakPoint selbst: MIT (siehe `LICENSE`). Fremdbibliotheken: three.js (MIT), Preact (MIT), occt-import-js (LGPL-2.1, OpenCascade) – siehe `node_modules/*/LICENSE`.
