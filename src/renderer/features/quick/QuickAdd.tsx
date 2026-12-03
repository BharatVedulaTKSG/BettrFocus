import { useEffect, useMemo, useRef, useState } from 'react';
import { attribute } from '@/shared/attribution';
import { parseQuick } from '@/shared/quickParse';
import type { Project, TimeEntry } from '@/shared/types';
import { api, useEntries, useProjects, useRunning } from '@/renderer/lib/api';
import { duration, time } from '@/renderer/lib/format';
import { ProjectDot } from '@/renderer/components/ProjectDot';
import { Icon } from '@/renderer/components/Icon';
import { useNow } from '@/renderer/lib/useNow';

const DAY = 86_400_000;

/**
 * The quick-add panel, opened by the global shortcut from any app. One line in, one entry out:
 * "Fixed the login bug 45m @northwind $" logs 45 minutes ending now; "9-10:30 standup yesterday" logs that range;
 * a line without a length or time starts the timer. The project defaults to what you're doing right now.
 */
export function QuickAdd() {
  const [text, setText] = useState('');
  const [sel, setSel] = useState(-1);
  const [flash, setFlash] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const now = useNow(15_000);
  const projects = useProjects().data ?? [];
  const running = useRunning().data;
  const recentRange = useMemo(() => ({ from: Math.floor(now / DAY) * DAY - 21 * DAY, to: Math.floor(now / DAY) * DAY + DAY }), [Math.floor(now / DAY)]); // eslint-disable-line react-hooks/exhaustive-deps
  const recent = useEntries(recentRange).data ?? [];
  const byId = new Map(projects.map((p) => [p.id, p]));

  // Each time the panel opens: a clean line, and a project guess from the last ten minutes of activity.
  useEffect(() => {
    const reset = () => {
      setText('');
      setSel(-1);
      setError('');
      setFlash('');
      inputRef.current?.focus();
      const to = Date.now();
      void api.activity.list({ from: to - 10 * 60_000, to }).then((rows) => {
        void api.rules.list().then((rs) => setCurrent(attribute(rows, rs, to - 10 * 60_000, to).projectId));
      });
    };
    reset();
    return api.quick.onShow(reset);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && void api.quick.hide();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const parsed = useMemo(() => parseQuick(text, projects, now), [text, projects, now]);
  const typingProject = /(?:^|\s)@([^\s@$]*)$/.exec(text);
  const projectId = parsed.projectQuery !== null ? parsed.projectId : current;
  const project = projectId ? byId.get(projectId) : undefined;
  const billable = parsed.billable ?? project?.billableByDefault ?? false;

  // Suggestions: projects while typing "@…", otherwise recent descriptions that match what's typed.
  const projectMatches: Project[] = typingProject
    ? projects.filter((p) => !p.archived && (p.name + ' ' + p.client).toLowerCase().includes(typingProject[1].toLowerCase())).slice(0, 6)
    : [];
  const recentMatches = useMemo(() => {
    if (typingProject) return [];
    const q = parsed.description.toLowerCase();
    const seen = new Set<string>();
    const out: TimeEntry[] = [];
    for (const e of [...recent].sort((a, b) => b.start - a.start)) {
      const k = `${e.description.toLowerCase()}\u0000${e.projectId}`;
      if (!e.description || seen.has(k) || (q && !e.description.toLowerCase().includes(q)) || e.description.toLowerCase() === q) continue;
      seen.add(k);
      out.push(e);
      if (out.length === 5) break;
    }
    return out;
  }, [recent, parsed.description, !!typingProject]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = typingProject ? projectMatches.length : recentMatches.length;

  function choose(i: number) {
    if (typingProject) {
      const p = projectMatches[i];
      if (!p) return;
      // Replace the fragment with the full name, joined, so it parses back to the same project.
      setText(text.slice(0, typingProject.index) + `${typingProject[0].startsWith(' ') ? ' ' : ''}@${p.name.replace(/\s+/g, '')} `);
    } else {
      const e = recentMatches[i];
      if (!e) return;
      const p = e.projectId ? byId.get(e.projectId) : undefined;
      const keep = text.replace(parsed.description, '').trim();
      setText(`${e.description}${p ? ` @${p.name.replace(/\s+/g, '')}` : ''}${keep ? ` ${keep}` : ''} `);
    }
    setSel(-1);
    inputRef.current?.focus();
  }

  async function submit() {
    if (busy) return;
    const description = parsed.description;
    if (!description && !project) return setError('Type what you worked on.');
    setBusy(true);
    setError('');
    try {
      if (parsed.start !== null && parsed.end !== null) {
        await api.entries.create({ projectId: projectId ?? null, description, start: parsed.start, end: parsed.end, billable, source: 'manual' });
        setFlash(`Added ${duration(parsed.end - parsed.start)}${project ? ` to ${project.name}` : ''}`);
      } else {
        await api.timer.start({ projectId: projectId ?? null, description, billable });
        setFlash(`Timer started${project ? ` on ${project.name}` : ''}`);
      }
      setTimeout(() => void api.quick.hide(), 650);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Could not add it.');
    } finally {
      setBusy(false);
    }
  }

  const when =
    parsed.start !== null && parsed.end !== null
      ? `${duration(parsed.end - parsed.start)} · ${time(parsed.start)}–${time(parsed.end)}${new Date(parsed.start).toDateString() !== new Date(now).toDateString() ? ` ${new Date(parsed.start).toLocaleDateString(undefined, { weekday: 'short' })}` : ''}`
      : running
        ? 'Starts the timer (stops the running one)'
        : 'Starts the timer';

  return (
    <div className="fo-quick" data-flash={!!flash}>
      <form
        className="fo-quick-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (sel >= 0 && sel < list) choose(sel);
          else void submit();
        }}
      >
        <Icon name="plus" size={18} className="fo-quick-icon" />
        <input
          ref={inputRef}
          className="fo-quick-input"
          value={flash || text}
          readOnly={!!flash}
          placeholder="What did you work on?  45m  @project  $"
          spellCheck={false}
          autoFocus
          onChange={(e) => {
            setText(e.target.value);
            setSel(-1);
            setError('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && list) {
              e.preventDefault();
              setSel((sel + 1) % list);
            } else if (e.key === 'ArrowUp' && list) {
              e.preventDefault();
              setSel(sel <= 0 ? list - 1 : sel - 1);
            } else if (e.key === 'Tab' && list) {
              e.preventDefault();
              choose(Math.max(0, sel));
            }
          }}
        />
        {flash && <Icon name="checkmark" size={18} className="fo-quick-done" />}
      </form>

      {!flash && (
        <div className="fo-quick-preview" aria-live="polite">
          <span className="fo-quick-chip">
            {project ? <ProjectDot color={project.color} /> : <span className="fo-quick-nodot" />}
            {project ? project.name : parsed.projectQuery ? `No project “${parsed.projectQuery}”` : 'No project'}
            {project && parsed.projectQuery === null && <em>from what you’re doing</em>}
          </span>
          <span className="fo-quick-chip">
            <Icon name={parsed.start !== null ? 'calendar' : 'play.fill'} size={12} />
            {when}
          </span>
          {billable && <span className="fo-quick-chip">$ billable</span>}
          {error && <span className="fo-quick-error">{error}</span>}
        </div>
      )}

      {!flash && list > 0 && (
        <ul className="fo-quick-list" role="listbox">
          {typingProject
            ? projectMatches.map((p, i) => (
                <li key={p.id} role="option" aria-selected={i === sel} onMouseDown={(e) => (e.preventDefault(), choose(i))}>
                  <ProjectDot color={p.color} />
                  <span>{p.name}</span>
                  {p.client && <small>{p.client}</small>}
                </li>
              ))
            : recentMatches.map((e, i) => {
                const p = e.projectId ? byId.get(e.projectId) : undefined;
                return (
                  <li key={e.id} role="option" aria-selected={i === sel} onMouseDown={(ev) => (ev.preventDefault(), choose(i))}>
                    <Icon name="arrow.clockwise" size={12} />
                    <span>{e.description}</span>
                    {p && (
                      <small>
                        <ProjectDot color={p.color} size={6} /> {p.name}
                      </small>
                    )}
                  </li>
                );
              })}
        </ul>
      )}

      {!flash && (
        <div className="fo-quick-foot">
          {running ? (
            <button type="button" className="fo-quick-stop" onClick={() => void api.timer.stop().then(() => api.quick.hide())}>
              <Icon name="stop.fill" size={10} /> Stop “{running.description || byId.get(running.projectId ?? '')?.name || 'timer'}” · {duration(now - running.start)}
            </button>
          ) : (
            <span>
              <kbd>45m</kbd> <kbd>9-10:30</kbd> <kbd>yesterday</kbd> <kbd>@project</kbd> <kbd>$</kbd>
            </span>
          )}
          <span>
            <kbd>↵</kbd> {parsed.start !== null ? 'Add' : 'Start'} · <kbd>⇥</kbd> Complete · <kbd>esc</kbd> Close
          </span>
        </div>
      )}
    </div>
  );
}
