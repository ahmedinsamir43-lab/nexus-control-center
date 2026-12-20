# NEXUS – Intralogistics Control Center

Interaktiver 3D Digital Twin und operativer Leitstand für ein großes, fiktives Omnichannel-Distributionszentrum
(„Distribution Campus Germany (Demo)“).

> **Demo-Daten:** Alle Kennzahlen, Aufträge, Störungen, Touren, Dienstleister und Personen stammen aus einer
> eingebauten Simulation. Es sind keine realen Betriebsdaten. Standort und Gebäude sind frei erfunden und keine
> Rekonstruktion eines realen Standorts. Branding ausschließlich „NEXUS“.

## Schnellstart

```bash
npm install
npm run dev        # Entwicklungsserver, http://localhost:5173
npm test           # Unit-Tests (Simulation, Analytics, Assistent)
npm run build      # Typprüfung + Produktions-Build nach dist/
npm run preview    # Build lokal ansehen
```

Benötigt Node.js ≥ 20. Der Build ist statisch (relative Pfade) und läuft ohne Server-Backend.

### Veröffentlichung (GitHub Pages)

Der Workflow `.github/workflows/deploy-pages.yml` testet und baut die App bei jedem Push auf `main` und
veröffentlicht `dist/` auf GitHub Pages: <https://ahmedinsamir43-lab.github.io/nexus-control-center/>.
Einmalig im Repository unter **Settings → Pages → Build and deployment → Source** „GitHub Actions“ wählen.
Manuell starten lässt sich der Workflow unter **Actions → Deploy auf GitHub Pages → Run workflow**.

## Funktionsumfang

| Ansicht (Hash) | Inhalt |
|---|---|
| Übersicht `#uebersicht` | 5 KPI-Karten mit Trend und Status, 3D-Lager mit Materialfluss, aktive Störungen, Systemstatus, kritische Anlagen/Rückstaus, Auftragslage, Versand & Cut-off, Retouren, Schicht & Kapazität |
| 3D Lager `#lager-3d` | Digital Twin mit Drilldown Standort → 10 Lagerbereiche → Anlagen → Komponenten, Breadcrumb, Detailpanel mit Auslastung, Durchsatz, Verfügbarkeit, Störungsstatus, Rückstau, letzter Wartung und Verlauf |
| Materialfluss `#materialfluss` | Animierte Flüsse (grün normal, blau verfolgt, orange hohe Last, rot blockiert), Filter nach Flussart, Zeitmodi Live / 15 min / 1 h / Schicht / Historische Simulation mit Zeitregler, Streckenverfolgung Start → Ziel mit verfolgter Einheit, Haupt- und Retourenprozesskette |
| Aufträge `#auftraege` | Auftragseingang nach Kanal, Rückstand nach Alter, Priorität, verfolgte Aufträge mit Risiko |
| Automation `#automation` | Systemkarten, Anlagentabelle mit Filtern, Auslastungsverlauf, AutoStore- und Fördertechnik-Detail |
| Versand `#versand` | Nächster Cut-off je Kanal, Tourenplan, Störungen mit Versandbezug, Filialbelieferung Plan/Ist, Versandrückstand |
| Retouren `#retouren` | Retourenprozess, Eingang je Stunde, Qualitätsprüfung, Anlagen, Wiedereinlagerung |
| Störungen `#stoerungen` | Liste mit Filtern, Detail (ID, Anlage, Bereich, Zeit, Priorität, Status, Auswirkungen, Protokoll), Aktionen Übernehmen / Eskalieren / Beheben, 3D-Fokus auf die Anlage, Wirkungskette |
| Schicht & Kapazität `#schicht` | Besetzung je Bereich, Personal umsetzen mit Kapazitätsvorschau, überlastete Bereiche, Produktivität, Schichtverlauf |
| Schichtberichte `#schichtbericht` | Automatisch zum Schichtende erstellte Berichte mit Kennzahlen Soll/Ist, Gesamtbewertung, Verlauf, Störungen, Versand, Personal, Übergabe; Archiv und Schichtvergleich |
| Analytics & KI `#analytics` | Assistent (regelbasiert oder mit lokalem KI-Modell), Handlungsempfehlungen mit Datengrundlage, Engpassprognose, Plan-Ist, Anomalien, Trends |

Im Kopfbereich lässt sich die Simulation pausieren und auf 10× oder 60× beschleunigen.

## Architektur

```
src/
  domain/      Typen (types.ts) und reine Selektoren (selectors.ts) – keine UI
  data/        Statische Stammdaten: Layout, Bereiche, Anlagen, Komponenten (layout.ts), Materialflussgraph (flows.ts)
  sim/         Simulations-Engine (engine.ts), Nachfrageprofil/Schichten/Touren (demand.ts), Störungslogik (incidents.ts)
  ai/          Analysefunktionen und Schichtbericht (analytics.ts), Assistent mit Provider-Schnittstelle (assistant.ts)
  store/       Zentraler Zustand (zustand): Simulation, Auswahl, Kamera, Flussansicht, Berichtsarchiv
  scene/       3D-Szene (React Three Fiber): Geometrie, Bereiche, Anlagen, Fluss, Kamera
  components/  UI-Bausteine, Diagramme, Layout, Twin-Ansicht, Analytics-Panels
  pages/       Eine Datei je Ansicht, per React.lazy nachgeladen
```

**Datenfluss:** Die Engine ist rein funktional (`advance(state, dtSec) → newState`, deterministischer Zufall über
einen Seed im Zustand). `App` taktet sie einmal pro Sekunde über den Store; alle Seiten lesen nur aus dem Store und
leiten Kennzahlen über Selektoren ab. So zeigen Übersicht, 3D-Modell und Detailseiten immer denselben Stand.

**Simulation:** Routen (Lanes) laufen als Warteschlangen durch die Lagerbereiche. Kapazität je Bereich =
Nennkapazität × Störungsfaktor × Personalfaktor. Überlastete Bereiche bauen Rückstau auf, der Fluss im 3D-Modell
wird langsamer und färbt sich. Störungen entstehen zufällig oder per Szenario, durchlaufen Neu → In Bearbeitung →
(Eskaliert) → Behoben und wirken auf Kapazität, betroffene Aufträge und Cut-offs. Beim Start werden die letzten acht
Stunden vorsimuliert, damit Trends und Rückblicke sofort Daten haben.

**Schichtberichte:** Bei jedem Schichtwechsel (06:00, 14:00, 22:00 Uhr) erzeugt der Store aus dem Minutenverlauf
der Schicht automatisch einen Bericht (`shiftReport(sim, { endedAt })`) und legt ihn im Archiv ab (7 Tage).
Beim Start werden die zwei vorangegangenen Schichten in einem eigenen Lauf simuliert und archiviert. Zielwerte
der Kennzahlen stehen zentral in `KPI_TARGETS` (`src/ai/analytics.ts`).

**Assistent und lokales KI-Modell:** Ohne Einstellung antwortet ein Regelwerk aus den Analysefunktionen. Unter
Analytics & KI lässt sich über „Anbinden“ ein lokales KI-Modell wählen. Die App spricht dafür die OpenAI-kompatible
Schnittstelle (`GET {Adresse}/models`, `POST {Adresse}/chat/completions`), die unter anderem Ollama
(`http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`), llama.cpp und vLLM anbieten. Die Frage läuft
zuerst durch das Regelwerk; dessen Auswertung geht zusammen mit einem kurzen Lagebild an das Modell. Das Modell
formuliert nur den Antworttext, Belege und Aktionen stammen weiter aus der Auswertung. Anfragen gehen ausschließlich
an die eingestellte Adresse; ist sie nicht erreichbar, antwortet das Regelwerk und sagt das. Der Modell-Server muss
Anfragen der Seite zulassen (CORS), bei Ollama zum Beispiel mit
`OLLAMA_ORIGINS=https://ahmedinsamir43-lab.github.io ollama serve`. Adresse und Modellname liegen im Browser
(`localStorage`), Schlüssel werden nicht gespeichert.

**3D:** Geometrie wird prozedural aus Quadern erzeugt und je Anlage als `InstancedMesh` gezeichnet. Unsichtbare
Trefferkörper übernehmen das Raycasting. Labels sind DOM-Elemente, die pro Frame der projizierten 3D-Position folgen.
Die Kamera passt Auswahl und Bildformat rechnerisch ein und fährt weich dorthin; OrbitControls für Drehen,
Verschieben und Zoomen.

**KI-Anbindung:** `AssistantProvider` (`src/ai/assistant.ts`) trennt Oberfläche und Antwortlogik. Standard ist
`RuleBasedProvider` auf den Demo-Daten. `RemoteProvider` sendet Frage und einen kompakten Kontext (`buildContext`)
an einen eigenen Endpunkt und fällt bei Fehlern auf die Regeln zurück; `createAssistant({ endpoint })` wählt den
Provider.

**Echte Datenquellen:** Die Engine ist die einzige Datenquelle. Ein Adapter, der `SimState` aus WMS/MFR/SCADA-Daten
befüllt, kann sie ersetzen, ohne Seiten oder 3D-Szene zu ändern.
