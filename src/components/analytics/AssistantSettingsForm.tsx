/**
 * Einstellung, wer die Antworten des Assistenten formuliert: die Regeln des Leitstands oder ein
 * lokales KI-Modell (Ollama, LM Studio und andere Server mit OpenAI-kompatibler Schnittstelle).
 * „Verbindung prüfen“ fragt die Modelle des Servers ab und füllt die Auswahl.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { hostOf, listLocalModels } from '../../ai/assistant';
import type { AssistantSettings } from '../../ai/assistantSettings';
import { Segmented, cx } from '../ui';

type CheckState = { state: 'idle' | 'busy' | 'ok' | 'error'; text: string; models: string[] };

export function AssistantSettingsForm({
  settings, onApply, onClose,
}: {
  settings: AssistantSettings;
  onApply: (next: AssistantSettings) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState(settings.mode);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [check, setCheck] = useState<CheckState>({ state: 'idle', text: '', models: [] });
  const listId = useId();
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const test = async () => {
    setCheck({ state: 'busy', text: 'Verbindung wird geprüft …', models: [] });
    try {
      const models = await listLocalModels(baseUrl);
      if (!alive.current) return;
      if (!models.length) {
        setCheck({ state: 'error', text: `${hostOf(baseUrl)} antwortet, hat aber kein Modell geladen.`, models });
        return;
      }
      setCheck({ state: 'ok', text: `Verbunden mit ${hostOf(baseUrl)}, ${models.length === 1 ? '1 Modell' : `${models.length} Modelle`} gefunden.`, models });
      setModel((m) => (m.trim() ? m : models[0]));
    } catch (err) {
      if (!alive.current) return;
      const reason = err instanceof Error ? err.message : 'unbekannter Fehler';
      setCheck({ state: 'error', text: `Keine Antwort von ${hostOf(baseUrl)} (${reason}).`, models: [] });
    }
  };

  const local = mode === 'local';
  const ready = !local || (baseUrl.trim() !== '' && model.trim() !== '');

  return (
    <form
      className="shrink-0 space-y-2.5 rounded-lg border border-line2 bg-black/25 p-3"
      aria-label="Einstellung des Assistenten"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onApply({ mode, baseUrl: baseUrl.trim(), model: model.trim() });
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium">Antworten formuliert</span>
        <Segmented
          size="sm"
          ariaLabel="Quelle der Antworten"
          value={mode}
          onChange={setMode}
          options={[{ value: 'rules', label: 'Regelwerk' }, { value: 'local', label: 'Lokales KI-Modell' }]}
        />
      </div>

      {local ? (
        <>
          <div className="grid grid-cols-[1.3fr_1fr] gap-2">
            <label className="block min-w-0">
              <span className="label mb-1 block">Adresse des Modell-Servers</span>
              <input
                className="input w-full"
                value={baseUrl}
                onChange={(e) => { setBaseUrl(e.target.value); setCheck({ state: 'idle', text: '', models: [] }); }}
                placeholder="http://localhost:11434/v1"
                spellCheck={false}
                autoComplete="off"
                inputMode="url"
              />
            </label>
            <label className="block min-w-0">
              <span className="label mb-1 block">Modell</span>
              <input
                className="input w-full"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="z. B. llama3.1"
                list={listId}
                spellCheck={false}
                autoComplete="off"
              />
              <datalist id={listId}>{check.models.map((m) => <option key={m} value={m} />)}</datalist>
            </label>
          </div>
          {check.state !== 'idle' && (
            <p className="flex items-start gap-2 text-[12.5px] leading-snug" role="status">
              {check.state === 'ok' && <Check className="mt-px size-3.5 shrink-0 text-ok" aria-hidden />}
              {check.state === 'error' && <TriangleAlert className="mt-px size-3.5 shrink-0 text-warn" aria-hidden />}
              <span className={cx(check.state === 'busy' && 'text-mute')}>{check.text}</span>
            </p>
          )}
          <p className="text-[12px] leading-snug text-mute">
            Passt zu Ollama, LM Studio und anderen Servern mit OpenAI-kompatibler Schnittstelle. Fragen und Lagebild gehen nur an diese
            Adresse. Der Server muss Anfragen von {window.location.origin} zulassen, bei Ollama über die Einstellung OLLAMA_ORIGINS.
          </p>
        </>
      ) : (
        <p className="text-[12px] leading-snug text-mute">
          Das Regelwerk erkennt Schlüsselwörter und antwortet aus den Auswertungen des Leitstands. Es braucht keine Verbindung.
        </p>
      )}

      <div className="flex flex-wrap justify-end gap-1.5">
        {local && (
          <button type="button" className="btn mr-auto" onClick={() => void test()} disabled={check.state === 'busy' || !baseUrl.trim()}>
            Verbindung prüfen
          </button>
        )}
        <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
        <button type="submit" className="btn btn-primary" disabled={!ready}>Übernehmen</button>
      </div>
    </form>
  );
}
