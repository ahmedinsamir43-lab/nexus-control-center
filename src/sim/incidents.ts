/**
 * Störungslogik: Vorlagen, Anlegen, Lebenszyklus und Bedienaktionen.
 * Eine Störung reduziert die Kapazität ihres Bereichs – alles Weitere
 * (Rückstau, verzögerte Aufträge, gefährdete Cut-offs) entsteht in der Engine daraus.
 */
import { ASSET_BY_ID, ZONE_BY_ID } from '../data/layout';
import { LANES } from '../data/flows';
import type { ComponentDef, FlowClass, Incident, Priority, SimState, ZoneId } from '../domain/types';

const TEXTS: Record<ComponentDef['kind'] | 'equipment', [title: string, description: string][]> = {
  drive: [
    ['Antriebsstörung', 'Motorschutzschalter hat ausgelöst, Strecke läuft im Notbetrieb mit reduzierter Geschwindigkeit.'],
    ['Übertemperatur Frequenzumrichter', 'Frequenzumrichter meldet Übertemperatur und regelt die Fördergeschwindigkeit herunter.'],
  ],
  scanner: [
    ['Leserate unter Schwellwert', 'Leserate ist unter 96 % gefallen, No-Reads werden auf die Klärbahn ausgeschleust.'],
    ['Scanner ohne Rückmeldung', 'Scanner liefert keine Daten an die Steuerung, Behälter stauen vor dem Lesepunkt.'],
  ],
  switch: [
    ['Weiche schaltet nicht durch', 'Stellantrieb erreicht die Endlage nicht, Behälter laufen geradeaus und müssen umgeleitet werden.'],
    ['Ausschleusfehler', 'Wiederholte Fehlausschleusungen, Strecke wird getaktet gefahren.'],
  ],
  port: [
    ['Port mit reduzierter Leistung', 'Port arbeitet mit reduzierter Taktrate, Bedienung läuft eingeschränkt weiter.'],
    ['Lichtgitter unterbrochen', 'Sicherheitslichtgitter löst wiederholt aus, Port stoppt bei jedem Zugriff.'],
  ],
  robot: [
    ['Fahrzeug steht', 'Kommunikationsverlust zum Fahrzeug, Auftrag wird auf andere Fahrzeuge umgeplant.'],
    ['Akkuwarnung', 'Ladezustand kritisch, Fahrzeug fährt außerplanmäßig zur Ladestation.'],
  ],
  lift: [['Lift blockiert', 'Behälter hat sich im Lift verklemmt, Gasse wird nur einseitig bedient.']],
  crane: [
    ['Regalbediengerät in Störung', 'Fachbelegung unklar, Gerät wartet auf manuelle Freigabe.'],
    ['Positionierfehler', 'Lastaufnahmemittel erreicht die Fachposition nicht, Gerät fährt Referenzfahrt.'],
  ],
  buffer: [
    ['Rückstau', 'Pufferbahn ist belegt, Staudruck liegt über dem Grenzwert und bremst den Zulauf.'],
    ['Staudruck überschritten', 'Nachgelagerte Strecke nimmt zu langsam ab, Zone staut zurück.'],
  ],
  gate: [['Tor fährt nicht', 'Sicherheitsleiste hat ausgelöst, Tor bleibt bis zur Prüfung gesperrt.']],
  workplace: [
    ['Terminal ausgefallen', 'Arbeitsplatzterminal reagiert nicht, Platz ist bis zum Neustart nicht nutzbar.'],
    ['Etikettendrucker ohne Material', 'Etikettenrolle leer, Platz steht bis zum Materialwechsel.'],
  ],
  controller: [
    ['Kommunikationsfehler Steuerung', 'Steuerung verliert zyklisch die Verbindung zum Materialflussrechner.'],
    ['SPS im Stopp', 'Steuerung ist in den Stopp gegangen, Neustart und Initialisierung erforderlich.'],
  ],
  equipment: [['Teilausfall', 'Anlage läuft nur mit einem Teil ihrer Leistung, Ursache wird ermittelt.']],
};

const OWNER: Record<ComponentDef['kind'] | 'equipment', string> = {
  drive: 'Instandhaltung Mechanik',
  lift: 'Instandhaltung Mechanik',
  crane: 'Instandhaltung Mechanik',
  gate: 'Instandhaltung Mechanik',
  switch: 'Instandhaltung Mechanik',
  scanner: 'Steuerungstechnik / IT',
  controller: 'Steuerungstechnik / IT',
  port: 'Automations-Service',
  robot: 'Automations-Service',
  buffer: 'Leitstand / Schichtleitung',
  workplace: 'IT-Service Desk',
  equipment: 'Instandhaltung Mechanik',
};

export const PRIORITY_LABEL: Record<Priority, string> = { critical: 'Kritisch', high: 'Hoch', medium: 'Mittel', low: 'Niedrig' };
export const STATUS_LABEL: Record<Incident['status'], string> = {
  new: 'Neu', in_progress: 'In Bearbeitung', escalated: 'Eskaliert', resolved: 'Behoben',
};
export const PRIORITY_RANK: Record<Priority, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export const flowsThrough = (zone: ZoneId): FlowClass[] => [
  ...new Set(LANES.filter((l) => l.zones.includes(zone)).map((l) => l.cls)),
];

export interface IncidentSpec {
  assetId: string;
  priority: Priority;
  impact: number;
  durationMin: number;
  planned?: boolean;
  status?: Incident['status'];
  title?: string;
  description?: string;
  owner?: string;
  /** Störung beginnt so viele Minuten vor dem aktuellen Simulationszeitpunkt. */
  startedMinAgo?: number;
  /** 0..1 – wählt die Textvorlage. */
  pick?: number;
}

export function createIncident(s: SimState, spec: IncidentSpec): Incident {
  const ref = ASSET_BY_ID[spec.assetId];
  const kind = ref.component ? ref.component.kind : 'equipment';
  const texts = TEXTS[kind];
  const [title, description] = texts[Math.min(texts.length - 1, Math.floor((spec.pick ?? 0) * texts.length))];
  const ts = s.now - (spec.startedMinAgo ?? 0) * 60_000;
  s.incidentSeq += 1;
  const year = new Date(s.now).getFullYear();
  const incident: Incident = {
    id: `INC-${year}-${String(s.incidentSeq).padStart(4, '0')}`,
    assetId: ref.id,
    assetName: ref.component ? `${ref.equipment.name} · ${ref.name}` : ref.name,
    equipmentId: ref.equipment.id,
    zone: ref.zone,
    ts,
    resolvedAt: null,
    priority: spec.priority,
    status: spec.status ?? 'new',
    title: spec.title ?? title,
    description: spec.description ?? description,
    impact: spec.impact,
    planned: spec.planned ?? false,
    owner: spec.owner ?? OWNER[kind],
    eta: ts + spec.durationMin * 60_000,
    affectedOrders: 0,
    affectedFlows: flowsThrough(ref.zone),
    log: [{ ts, text: spec.planned ? 'Geplante Wartung gestartet.' : 'Störung automatisch aus Anlagenmeldung erfasst.' }],
  };
  if (incident.status === 'in_progress') {
    incident.log.push({ ts: ts + 120_000, text: `${incident.owner} hat die Störung übernommen.` });
  }
  s.incidents.unshift(incident);
  return incident;
}

export const isActive = (i: Incident) => i.status !== 'resolved';

/** Kapazitätsfaktor eines Bereichs aus allen aktiven Störungen. */
export function availFactor(s: SimState, zone: ZoneId): number {
  let f = 1;
  for (const i of s.incidents) if (isActive(i) && i.zone === zone) f *= 1 - i.impact;
  return Math.max(0.15, f);
}

/** Automatischer Lebenszyklus: Übernahme, Eskalation, Behebung. */
export function progressIncidents(s: SimState): void {
  for (const i of s.incidents) {
    if (!isActive(i)) continue;
    const ageMin = (s.now - i.ts) / 60_000;
    // Bleibt eine Meldung liegen, übernimmt der zuständige Bereich nach einigen Minuten selbst.
    if (i.status === 'new' && ageMin >= (i.priority === 'critical' ? 4 : 12)) {
      i.status = 'in_progress';
      i.log.push({ ts: s.now, text: `${i.owner} hat die Störung übernommen.` });
    }
    if (i.status === 'in_progress' && !i.planned && i.priority === 'critical' && ageMin >= 18) {
      i.status = 'escalated';
      i.log.push({ ts: s.now, text: 'Automatisch an Betriebsleitung eskaliert (kritisch, länger als 18 min offen).' });
    }
    if (s.now >= i.eta) {
      i.status = 'resolved';
      i.resolvedAt = s.now;
      i.log.push({ ts: s.now, text: i.planned ? 'Wartung abgeschlossen, Anlage freigegeben.' : 'Störung behoben, Anlage läuft wieder im Normalbetrieb.' });
    }
  }
  // Behobene Störungen bleiben als Historie sichtbar, die Liste wird aber begrenzt.
  if (s.incidents.length > 80) s.incidents.length = 80;
}

const find = (s: SimState, id: string) => s.incidents.find((i) => i.id === id);

/** Bedienaktion: Störung übernehmen. Verkürzt die Restdauer leicht (schnellere Reaktion). */
export function acknowledge(s: SimState, id: string): void {
  const i = find(s, id);
  if (!i || i.status !== 'new') return;
  i.status = 'in_progress';
  i.eta = s.now + (i.eta - s.now) * 0.85;
  i.log.push({ ts: s.now, text: 'Vom Leitstand übernommen und an den Bereitschaftsdienst disponiert.' });
}

/** Bedienaktion: Eskalieren. Mehr Ressourcen → Restdauer sinkt deutlich. */
export function escalate(s: SimState, id: string): void {
  const i = find(s, id);
  if (!i || !isActive(i) || i.status === 'escalated') return;
  i.status = 'escalated';
  i.eta = s.now + (i.eta - s.now) * 0.6;
  i.log.push({ ts: s.now, text: 'Vom Leitstand an Betriebsleitung eskaliert, zweites Technikerteam angefordert.' });
}

/** Bedienaktion: Als behoben markieren. */
export function resolve(s: SimState, id: string): void {
  const i = find(s, id);
  if (!i || !isActive(i)) return;
  i.status = 'resolved';
  i.resolvedAt = s.now;
  i.eta = s.now;
  i.log.push({ ts: s.now, text: 'Vom Leitstand als behoben quittiert.' });
}

/** Anteil der Auftragsflüsse (Online + Filiale) am Volumen eines Bereichs. */
export function orderShare(zone: ZoneId): number {
  const z = ZONE_BY_ID[zone];
  void z;
  const through = LANES.filter((l) => l.zones.includes(zone));
  const orders = through.filter((l) => l.cls === 'online' || l.cls === 'store');
  return through.length ? orders.length / through.length : 0;
}
