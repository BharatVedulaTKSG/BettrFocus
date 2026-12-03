import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Settings } from '@/shared/types';
import { api, useAiStatus, useCalendars, useCalendarStatus, useSaveSettings } from '@/renderer/lib/api';
import { LoButton } from '@/renderer/components/LoButton';
import { LoSelect } from '@/renderer/components/LoSelect';
import { Toggle } from './SettingsScreen';

/** Calendar, the day review and quick add: the settings for the parts of Focus that do the logging for you. */
export function SmartSettings({ s }: { s: Settings }) {
  const save = useSaveSettings();
  const qc = useQueryClient();
  const status = useCalendarStatus().data;
  const calendars = useCalendars(status === 'granted').data ?? [];
  const ai = useAiStatus().data;
  const granted = status === 'granted';

  async function enableCalendar(on: boolean) {
    if (!on) return save.mutate({ calendarEnabled: false });
    if (status !== 'granted') {
      const next = await api.calendar.request();
      void qc.invalidateQueries({ queryKey: ['calendar'] });
      if (next !== 'granted') return;
    }
    save.mutate({ calendarEnabled: true });
  }
  const shown = (id: string) => !s.calendarIds.length || s.calendarIds.includes(id);
  const toggleCalendar = (id: string, on: boolean) => {
    const all = calendars.map((c) => c.id);
    const cur = s.calendarIds.length ? s.calendarIds : all;
    const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    // Every calendar ticked is stored as "all", so new calendars show up too.
    save.mutate({ calendarIds: next.length === all.length ? [] : next });
  };

  return (
    <>
      <h2 className="lo-h2 fo-section-title">Calendar</h2>
      <div className="lo-card fo-settings">
        <Toggle
          label="Show meetings"
          hint={
            status === 'denied'
              ? 'Calendar access is off. Turn on Focus in System Settings → Privacy & Security → Calendars.'
              : status === 'unavailable'
                ? 'Needs the native helper (built with the app). Run `npm run helper` when working from source.'
                : 'Events from the Calendar app (iCloud, Google, Exchange…) beside your entries, ready to log in one click. Read only, on this Mac.'
          }
          checked={s.calendarEnabled && granted}
          onChange={(v) => void enableCalendar(v)}
        />
        {s.calendarEnabled &&
          granted &&
          calendars.map((c) => (
            <label key={c.id} className="fo-setting fo-setting--sub">
              <span className="fo-review-caldot" style={{ background: c.color }} />
              <span className="fo-setting-text">
                <span className="lo-title">{c.title}</span>
                <span className="lo-meta">{c.source}</span>
              </span>
              <input type="checkbox" checked={shown(c.id)} onChange={(e) => toggleCalendar(c.id, e.target.checked)} aria-label={`Show ${c.title}`} />
            </label>
          ))}
      </div>

      {s.calendarEnabled && granted && (
        <div className="lo-card fo-settings fo-settings--after">
          <Toggle
            label="Log meetings automatically"
            hint="When a meeting with other people ends, it becomes a time entry with its project from your rules. If the call ran over, the entry ends when the call did. Edit or delete it like any entry."
            checked={s.calendarAutoLog}
            onChange={(v) => save.mutate({ calendarAutoLog: v })}
          />
        </div>
      )}

      <h2 className="lo-h2 fo-section-title">Logging for you</h2>
      <div className="lo-card fo-settings">
        <div className="fo-setting">
          <span className="fo-setting-text">
            <span className="lo-title">End-of-day reminder</span>
            <span className="lo-meta">A notification when part of the day isn’t logged yet. Suggestions wait on the calendar, ready to approve.</span>
          </span>
          <div className="fo-setting-ctl">
            <LoSelect value={String(s.reviewHour)} onChange={(e) => save.mutate({ reviewHour: Number(e.target.value) })} aria-label="Reminder time">
              <option value="-1">Off</option>
              {[15, 16, 17, 18, 19, 20, 21].map((h) => (
                <option key={h} value={String(h)}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </LoSelect>
          </div>
        </div>
        <Toggle
          label="Write descriptions on this Mac"
          hint={
            ai?.available
              ? 'Apple’s on-device model names the task from window, file and session titles. Nothing leaves this Mac.'
              : `${ai?.reason ?? 'Checking…'} Until then, descriptions come from the longest window or session title.`
          }
          checked={s.aiDescriptions}
          onChange={(v) => save.mutate({ aiDescriptions: v })}
        />
        <ShortcutSetting value={s.quickAddShortcut} />
      </div>
    </>
  );
}

const MOD: ['ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', string][] = [
  ['ctrlKey', 'Control'],
  ['altKey', 'Alt'],
  ['shiftKey', 'Shift'],
  ['metaKey', 'Command'],
];
const SYMBOL: Record<string, string> = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘', Space: 'Space' };

/** An Electron accelerator from a key press, or null while only modifiers are down. */
function accelerator(e: React.KeyboardEvent): string | null {
  const mods = MOD.filter(([k]) => e[k]).map(([, n]) => n);
  const code = e.code;
  let key: string | null = null;
  if (code.startsWith('Key')) key = code.slice(3);
  else if (code.startsWith('Digit')) key = code.slice(5);
  else if (/^F\d+$/.test(code)) key = code;
  else key = ({ Space: 'Space', Period: '.', Comma: ',', Semicolon: ';', Slash: '/', Quote: "'", Backquote: '`', Minus: '-', Equal: '=', Enter: 'Return' } as Record<string, string>)[code] ?? null;
  if (!key) return null;
  // A global shortcut without a modifier would swallow that key everywhere.
  if (!mods.length || (mods.length === 1 && mods[0] === 'Shift')) return null;
  return [...mods, key].join('+');
}

export const prettyShortcut = (acc: string) => acc.split('+').map((p) => SYMBOL[p] ?? p).join('');

function ShortcutSetting({ value }: { value: string }) {
  const save = useSaveSettings();
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="fo-setting">
      <span className="fo-setting-text">
        <span className="lo-title">Quick add shortcut</span>
        <span className="lo-meta">
          {error ||
            'Opens a small window from any app: type “Fixed login bug 45m @project” and press Return. Without a length or time, it starts the timer.'}
        </span>
      </span>
      <div className="fo-setting-ctl">
        <button
          type="button"
          className="lo-input fo-shortcut"
          data-recording={recording}
          onClick={() => {
            setError('');
            setRecording(true);
          }}
          onBlur={() => setRecording(false)}
          onKeyDown={(e) => {
            if (!recording) return;
            e.preventDefault();
            if (e.key === 'Escape') return setRecording(false);
            if (e.key === 'Backspace' || e.key === 'Delete') {
              setRecording(false);
              return save.mutate({ quickAddShortcut: '' });
            }
            const acc = accelerator(e);
            if (!acc) return;
            setRecording(false);
            save.mutate(
              { quickAddShortcut: acc },
              { onError: (err) => setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'That shortcut can’t be used.') },
            );
          }}
        >
          {recording ? 'Press keys…' : value ? prettyShortcut(value) : 'None'}
        </button>
        {value && !recording && (
          <LoButton small variant="ghost" onClick={() => save.mutate({ quickAddShortcut: '' })}>
            Clear
          </LoButton>
        )}
      </div>
    </div>
  );
}
