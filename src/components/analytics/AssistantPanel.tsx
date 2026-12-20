/**
 * NEXUS Assistent: Chatverlauf, Vorschlagsfragen und Eingabe.
 * Antworten kommen vom regelbasierten Provider oder, wenn eingestellt, von einem lokalen
 * KI-Modell. Sie tragen in beiden Fällen ihre Datengrundlage sowie ausführbare Aktionen.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Bot, Check, Cpu, Info, RotateCcw, Send, TriangleAlert } from 'lucide-react';
import { SUGGESTED_QUESTIONS, createAssistant, greeting, hostOf, type AssistantAnswer } from '../../ai/assistant';
import { loadSettings, localConfig, saveSettings, type AssistantSettings } from '../../ai/assistantSettings';
import type { RecommendationAction } from '../../ai/analytics';
import { fmtTime } from '../../lib/format';
import { useNexus } from '../../store/useNexus';
import { Panel, cx } from '../ui';
import { AssistantSettingsForm } from './AssistantSettingsForm';
import { DataBasis, useRunAction } from './shared';

type ChatMessage = { id: number; t: number } & (
  | { role: 'user'; text: string }
  | { role: 'assistant'; answer: AssistantAnswer }
  | { role: 'note'; text: string; ok: boolean }
);

interface ChatState {
  messages: ChatMessage[];
  /** Bereits ausgeführte Personalumsetzungen (Nachricht:Aktion) – der Knopf bleibt danach gesperrt. */
  done: string[];
  seq: number;
}

/**
 * Der Verlauf liegt im React-State; diese Kopie überbrückt nur den Wechsel in eine andere
 * Ansicht (z. B. nach „Störung öffnen“), damit das Gespräch beim Zurückkehren noch da ist.
 */
let chatMemory: ChatState | null = null;

const freshChat = (): ChatState => {
  const sim = useNexus.getState().sim;
  return { messages: [{ id: 1, t: sim.now, role: 'assistant', answer: greeting(sim) }], done: [], seq: 1 };
};

export function AssistantPanel({ className }: { className?: string }) {
  const [settings, setSettings] = useState<AssistantSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const local = localConfig(settings);
  const provider = useMemo(() => createAssistant({ local: localConfig(settings) }), [settings]);
  const runAction = useRunAction();
  const [chat, setChat] = useState<ChatState>(() => chatMemory ?? freshChat());
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => { chatMemory = chat; }, [chat]);

  // Neueste Nachricht unten: nach jeder Änderung ans Ende scrollen.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.messages.length, pending]);

  const push = useCallback((make: (id: number, t: number) => ChatMessage, done?: string) => {
    setChat((c) => {
      const id = c.seq + 1;
      return { messages: [...c.messages, make(id, useNexus.getState().sim.now)], done: done ? [...c.done, done] : c.done, seq: id };
    });
  }, []);

  const ask = useCallback(async (raw: string) => {
    const question = raw.trim();
    if (!question || pending) return;
    setInput('');
    push((id, t) => ({ id, t, role: 'user', text: question }));
    setPending(true);
    try {
      const answer = await provider.ask(question, useNexus.getState().sim);
      if (alive.current) push((id, t) => ({ id, t, role: 'assistant', answer }));
    } catch {
      if (alive.current) push((id, t) => ({ id, t, role: 'note', ok: false, text: 'Die Frage konnte nicht ausgewertet werden. Bitte erneut versuchen.' }));
    } finally {
      if (alive.current) setPending(false);
    }
  }, [pending, provider, push]);

  const applySettings = (next: AssistantSettings) => {
    const changed = next.mode !== settings.mode || next.baseUrl !== settings.baseUrl || next.model !== settings.model;
    saveSettings(next);
    setSettings(next);
    setSettingsOpen(false);
    if (!changed) return;
    push((id, t) => ({
      id, t, role: 'note', ok: true,
      text: next.mode === 'local'
        ? `Lokales KI-Modell ${next.model} auf ${hostOf(next.baseUrl)} formuliert ab jetzt die Antworten. Zahlen und Belege kommen weiter aus der Auswertung des Leitstands.`
        : 'Das Regelwerk des Leitstands beantwortet ab jetzt die Fragen.',
    }));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(input);
  };

  const onAction = (messageId: number, index: number, action: RecommendationAction) => {
    const result = runAction(action);
    if (action?.kind === 'moveStaff') {
      push((id, t) => ({ id, t, role: 'note', ok: result.ok, text: result.message }), result.ok ? `${messageId}:${index}` : undefined);
    }
  };

  return (
    <Panel
      title="NEXUS Assistent"
      icon={<Bot />}
      hint={provider.label}
      className={className}
      bodyClassName="flex flex-col gap-2.5"
      action={
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={cx('icon-btn', settingsOpen && 'text-ink')}
            title="KI-Modell einstellen"
            aria-label="KI-Modell einstellen"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((o) => !o)}
          >
            <Cpu className="size-4" />
          </button>
          <button type="button" className="icon-btn" title="Verlauf leeren" aria-label="Verlauf leeren" onClick={() => setChat(freshChat())}>
            <RotateCcw className="size-4" />
          </button>
        </div>
      }
    >
      <p className="flex shrink-0 items-start gap-2 rounded-lg border border-line bg-bg2/60 px-2.5 py-1.5 text-[12.5px] leading-snug text-mute">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          {local
            ? `Lokales KI-Modell ${local.model} auf ${hostOf(local.baseUrl)}. Zahlen und Belege stammen aus der Auswertung des Leitstands (Demo-Daten).`
            : 'Regelbasierter Assistent auf Demo-Daten. Ein lokales KI-Modell lässt sich anbinden.'}
        </span>
        {!settingsOpen && (
          <button type="button" className="shrink-0 text-ink underline decoration-line2 underline-offset-2 hover:decoration-ink" onClick={() => setSettingsOpen(true)}>
            {local ? 'Ändern' : 'Anbinden'}
          </button>
        )}
      </p>

      {settingsOpen && <AssistantSettingsForm settings={settings} onApply={applySettings} onClose={() => setSettingsOpen(false)} />}

      <div ref={scroller} className="scroll-y -mr-2 flex-1 space-y-3.5 pr-2" role="log" aria-live="polite" aria-label="Gesprächsverlauf">
        {chat.messages.map((m) => {
          if (m.role === 'user') {
            return (
              <div key={m.id} className="flex flex-col items-end">
                <p className="max-w-[86%] rounded-xl rounded-tr-sm border border-primary/40 bg-primary/20 px-3 py-2 text-[14px] leading-snug">{m.text}</p>
                <span className="label mt-1">{fmtTime(m.t)} Uhr</span>
              </div>
            );
          }
          if (m.role === 'note') {
            const Icon = m.ok ? Check : TriangleAlert;
            return (
              <p key={m.id} className="flex items-start gap-2 rounded-lg border border-line bg-bg2/60 px-2.5 py-1.5 text-[13px] leading-snug">
                <Icon className={cx('mt-0.5 size-4 shrink-0', m.ok ? 'text-ok' : 'text-warn')} aria-hidden />
                <span>{m.text}</span>
              </p>
            );
          }
          const a = m.answer;
          return (
            <article key={m.id} className="flex gap-2.5" data-intent={a.intent}>
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary" aria-hidden><Bot className="size-4" /></span>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="rounded-xl rounded-tl-sm border border-line bg-raise/70 px-3 py-2.5">
                  <p className="text-[14px] leading-relaxed">{a.text}</p>
                  {a.bullets && (
                    <ul className="mt-2 space-y-1.5 text-[13px] leading-snug">
                      {a.bullets.map((b, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="mt-[7px] size-1 shrink-0 rounded-full bg-mute" aria-hidden />
                          <span className="min-w-0">{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <DataBasis items={a.evidence} defaultOpen />
                {a.actions && (
                  <div className="flex flex-wrap gap-1.5">
                    {a.actions.map((x, i) => {
                      const done = chat.done.includes(`${m.id}:${i}`);
                      return (
                        <button
                          key={i}
                          type="button"
                          className={cx('btn', x.action?.kind === 'moveStaff' && !done && 'btn-primary')}
                          disabled={done}
                          onClick={() => onAction(m.id, i, x.action)}
                        >
                          {done && <Check className="size-3.5" aria-hidden />}
                          {done ? 'Umgesetzt' : x.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                <span className="label block">{fmtTime(m.t)} Uhr</span>
              </div>
            </article>
          );
        })}
        {pending && <p className="label pl-9">{local ? 'Modell antwortet …' : 'Auswertung läuft …'}</p>}
      </div>

      <div className="shrink-0 space-y-2 border-t border-line pt-2.5">
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Vorschlagsfragen">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={pending}
              onClick={() => void ask(q)}
              className="flex min-h-8 items-center rounded-lg border border-line2 bg-raise/60 px-2.5 py-1 text-left text-[12.5px] leading-tight text-mute transition-colors hover:border-primary/60 hover:text-ink disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={onSubmit}>
          <input
            className="input h-9 min-w-0 flex-1 text-[14px]"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Frage zum Betrieb stellen, z. B. „Wie läuft die Verpackung?“"
            aria-label="Frage an den Assistenten"
            autoComplete="off"
          />
          <button type="submit" className="btn btn-primary h-9" disabled={pending || !input.trim()}>
            <Send className="size-4" aria-hidden /> Senden
          </button>
        </form>
      </div>
    </Panel>
  );
}
