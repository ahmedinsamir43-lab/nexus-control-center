/**
 * Einstellung des Assistenten: regelbasiert oder lokales KI-Modell.
 * Liegt im Browser (localStorage) und enthält nur Adresse und Modellname, keine Schlüssel.
 */
import { LOCAL_MODEL_DEFAULT_URL, type LocalModelConfig } from './assistant';

export interface AssistantSettings {
  mode: 'rules' | 'local';
  baseUrl: string;
  model: string;
}

const KEY = 'nexus.assistant';

export const DEFAULT_SETTINGS: AssistantSettings = { mode: 'rules', baseUrl: LOCAL_MODEL_DEFAULT_URL, model: '' };

/** Prüft einen gespeicherten Wert; alles Unbekannte fällt auf die Voreinstellung zurück. */
export function parseSettings(raw: string | null): AssistantSettings {
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null) return DEFAULT_SETTINGS;
    const r = v as Record<string, unknown>;
    const baseUrl = typeof r.baseUrl === 'string' && r.baseUrl.trim() ? r.baseUrl.trim() : DEFAULT_SETTINGS.baseUrl;
    const model = typeof r.model === 'string' ? r.model.trim() : '';
    return { mode: r.mode === 'local' && model ? 'local' : 'rules', baseUrl, model };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function loadSettings(): AssistantSettings {
  try { return parseSettings(localStorage.getItem(KEY)); } catch { return DEFAULT_SETTINGS; }
}

export function saveSettings(settings: AssistantSettings): void {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* Speicher gesperrt */ }
}

/** Zugangsdaten für den Provider; null, solange kein lokales Modell gewählt ist. */
export function localConfig(settings: AssistantSettings): LocalModelConfig | null {
  return settings.mode === 'local' && settings.baseUrl.trim() && settings.model.trim()
    ? { baseUrl: settings.baseUrl, model: settings.model }
    : null;
}
