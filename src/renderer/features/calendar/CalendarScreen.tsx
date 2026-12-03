import { useCallback, useMemo, useState } from 'react';
import type { CalendarEvent, TimeEntry } from '@/shared/types';
import { attribute, projectForEvent, ruleCandidates, spanMs, subtract } from '@/shared/attribution';
import { EventPopover } from './EventPopover';
import { LoButton } from '@/renderer/components/LoButton';
import { api, useActivity, useEntries, useEvents, useMonitorStatus, useProjects, useRules, useSettings } from '@/renderer/lib/api';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '@/renderer/components/Icon';
import { addDays, isoWeek, startOfWeek } from '@/renderer/lib/time';
import { hm, money, rangeLabel } from '@/renderer/lib/format';
import { earningsByCurrency, entryMs, unionMs } from '@/renderer/lib/stats';
import { Segmented } from '@/renderer/components/Segmented';
import { useNow } from '@/renderer/lib/useNow';
import { TimerBar } from './TimerBar';
import { WeekGrid, type CalendarMode, type Suggestion } from './WeekGrid';
import { unloggedEvents, useSuggestions } from '@/renderer/lib/smart';
import { useEntryMutations } from '@/renderer/lib/api';
import { EntryEditor, type Draft } from './EntryEditor';
import { ActivityPopover } from './ActivityPopover';
import { usePresence } from '@/renderer/lib/usePresence';
import type { ActivitySession } from './layout';

const LS_KEY = 'focus.calendarMode';
const MODES: CalendarMode[] = ['mix', 'time', 'activity'];

const AX_DISMISS = 'focus.axNudgeDismissed';

export function CalendarScreen({ onNewProject }: { onNewProject: () => void }) {
  const now = useNow(30_000);
  const [weekStart, setWeekStart] = useState(() => startOfWeek(Date.now()));
  const range = useMemo(() => ({ from: weekStart, to: addDays(weekStart, 7) }), [weekStart]);
  const [mode, setModeState] = useState<CalendarMode>(() => {
    try {
      const v = localStorage.getItem(LS_KEY) as CalendarMode | null;
      return v && MODES.includes(v) ? v : 'mix';
    } catch {
      return 'mix';
    }
  });
  const showActivity = mode !== 'time';
  const projects = useProjects().data ?? [];
  const settings = useSettings().data;
  const entriesQ = useEntries(range);
  const entries = entriesQ.data ?? [];
  const activity = useActivity(range, showActivity).data ?? [];
  // Suggestions need the activity even in the Time view.
  const allActivity = useActivity(range).data ?? [];
  const rules = useRules().data ?? [];
  const events = useEvents(range, !!settings?.calendarEnabled).data ?? [];
  const suggestions = useSuggestions(range, now);
  const m = useEntryMutations();
  const [acceptingAll, setAcceptingAll] = useState(false);

  /** ✓ on a suggestion: log it as shown, or stretch the entry it continues. */
  async function accept(b: Suggestion) {
    const near = b.extendsEntryId ? entries.find((e) => e.id === b.extendsEntryId) : undefined;
    if (near && near.end !== null) {
      await m.update.mutateAsync({ id: near.id, patch: { start: Math.min(near.start, b.start), end: Math.max(near.end, b.end) } });
      return;
    }
    const p = b.projectId ? byId.get(b.projectId) : undefined;
    await m.create.mutateAsync({
      projectId: b.projectId,
      description: b.description,
      start: b.start,
      end: b.end,
      billable: p?.billableByDefault ?? false,
      source: b.kind === 'meeting' ? 'calendar' : 'activity',
    });
  }
  const reject = (b: Suggestion) => void api.review.skip([b.key]).then(() => qc.invalidateQueries({ queryKey: ['reviewSkipped'] }));
  const status = useMonitorStatus().data;
  const qc = useQueryClient();
  const [axDismissed, setAxDismissed] = useState(() => {
    try {
      return localStorage.getItem(AX_DISMISS) === '1';
    } catch {
      return false;
    }
  });
  const axNudge = !!status && status.enabled && !status.accessibility && !axDismissed;

  const [editing, setEditing] = useState<{ draft: Draft; anchor: DOMRect | null } | null>(null);
  const [actBlock, setActBlock] = useState<{ session: ActivitySession; anchor: DOMRect } | null>(null);
  const [evBlock, setEvBlock] = useState<{ event: CalendarEvent; anchor: DOMRect } | null>(null);
  const closeEv = useCallback(() => setEvBlock(null), []);
  const [evShown, evClosing] = usePresence(evBlock);
  const closeEditor = useCallback(() => setEditing(null), []);
  const closeAct = useCallback(() => setActBlock(null), []);
  // Popovers stay a moment after closing to play their exit.
  const [editorShown, editorClosing] = usePresence(editing);
  const [actShown, actClosing] = usePresence(actBlock);

  const byId = new Map(projects.map((p) => [p.id, p]));
  const total = entries.reduce((s, e) => s + entryMs(e, range.from, range.to, now), 0);
  const earned = earningsByCurrency(entries, byId, range.from, range.to);
  const thisWeek = weekStart === startOfWeek(now);

  // While a new entry is being described, keep its block on the grid.
  const withDraft: TimeEntry[] =
    editing && !editing.draft.id ? [...entries, { ...editing.draft, notes: '', id: '__draft' }] : entries;

  /** What Focus knows about a stretch of activity: its project by the rules, and folders/sites worth a new rule. */
  const suggest = (from: number, to: number) => {
    const rows = allActivity.filter((a) => a.end > from && a.start < to);
    const projectId = attribute(rows, rules, from, to).projectId;
    const p = projectId ? byId.get(projectId) : undefined;
    return { projectId, billable: p?.billableByDefault ?? false, learn: ruleCandidates(rows, rules, from, to) };
  };

  const setMode = (m: CalendarMode) => {
    setModeState(m);
    if (m === 'activity') setEditing(null);
    try {
      localStorage.setItem(LS_KEY, m);
    } catch {
      /* per-viewer convenience only */
    }
  };
  const active = unionMs(activity.filter((a) => a.kind === 'app'), range.from, range.to);

  return (
    <div className="fo-screen">
      <div className="fo-top">
        <TimerBar projects={projects} />
      </div>

      <div className="fo-toolbar">
        <div className="fo-weeknav">
          <LoButton variant="ghost" icon="chevron.left" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))} />
          <LoButton small onClick={() => setWeekStart(startOfWeek(Date.now()))} disabled={thisWeek}>
            Today
          </LoButton>
          <LoButton variant="ghost" icon="chevron.right" aria-label="Next week" onClick={() => setWeekStart(addDays(weekStart, 7))} />
          <h1 className="fo-weektitle">
            {thisWeek ? 'This week' : rangeLabel(range.from, range.to)}
            <small>W{isoWeek(weekStart)}</small>
          </h1>
        </div>
        <div className="fo-weekstats">
          {mode !== 'activity' && (
            <>
              <span>
                <b>{hm(total)}</b> tracked
              </span>
              {/* Billable hours live in Reports; the week header keeps one number per question, each with its word. */}
              {earned.map(([cur, v]) => (
                <span key={cur}>
                  <b>{money(v, cur)}</b> earned
                </span>
              ))}
            </>
          )}
          {mode !== 'time' && (
            <span>
              <b>{hm(active)}</b> active
            </span>
          )}
        </div>
        <div className="fo-toolbar-actions">
          {mode !== 'activity' && suggestions.length > 0 && (
            <span className="fo-suggest-bar">
              <span>
                <b>{suggestions.length}</b> {suggestions.length === 1 ? 'suggestion' : 'suggestions'}
              </span>
              <LoButton
                small
                icon="checkmark"
                disabled={acceptingAll}
                onClick={async () => {
                  setAcceptingAll(true);
                  try {
                    for (const b of suggestions) await accept(b);
                  } finally {
                    setAcceptingAll(false);
                  }
                }}
              >
                Accept all
              </LoButton>
            </span>
          )}
          <Segmented
            label="Calendar shows"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'mix', label: 'Mix', ariaLabel: 'Time entries and activity' },
              { value: 'time', label: 'Time', ariaLabel: 'Time entries only' },
              { value: 'activity', label: 'Activity', ariaLabel: 'Activity only' },
            ]}
          />
        </div>
      </div>

      {axNudge && (
        <div className="fo-nudge" role="status">
          <Icon name="macwindow" size={16} />
          <span>
            Focus sees app names only. Allow Accessibility access so activity shows which file or page you were on.
          </span>
          <LoButton small onClick={() => void api.monitor.requestAccess().then(() => qc.invalidateQueries({ queryKey: ['monitor'] }))}>
            Allow access
          </LoButton>
          <LoButton
            small
            variant="ghost"
            onClick={() => {
              setAxDismissed(true);
              try {
                localStorage.setItem(AX_DISMISS, '1');
              } catch {
                /* per-viewer convenience only */
              }
            }}
          >
            Not now
          </LoButton>
        </div>
      )}

      <div className="fo-calwrap">
      {entriesQ.isSuccess && entries.length === 0 && mode !== 'activity' && !editing && (
        <div className="fo-calempty">
          <div className="fo-calempty-card">
            {projects.length === 0 ? (
              <>
                <h2 className="lo-h2">Log your first hours</h2>
                <p className="lo-sub">
                  Type what you're working on above and press Start, or drag on the calendar to add time you already spent.
                  Projects add rates and colours.
                </p>
                <div>
                  <LoButton small icon="plus" onClick={onNewProject}>
                    Create a project
                  </LoButton>
                </div>
              </>
            ) : (
              <>
                <h2 className="lo-h2">{thisWeek ? 'Nothing logged this week yet' : 'Nothing logged this week'}</h2>
                <p className="lo-sub">Press Start in the timer above, or drag on the calendar to add time.</p>
              </>
            )}
          </div>
        </div>
      )}
      <WeekGrid
        weekStart={weekStart}
        entries={withDraft}
        activity={activity}
        projects={projects}
        mode={mode}
        now={now}
        scrollToHour={settings?.dayStartHour ?? 8}
        events={mode === 'activity' ? [] : unloggedEvents(events, entries, now)}
        suggestions={mode === 'activity' ? [] : suggestions}
        onAcceptSuggestion={(b) => void accept(b)}
        onRejectSuggestion={reject}
        onOpenSuggestion={(b, anchor) => {
          setActBlock(null);
          setEvBlock(null);
          const sg = suggest(b.start, b.end);
          const p = b.projectId ? byId.get(b.projectId) : undefined;
          setEditing({
            draft: {
              projectId: b.projectId,
              description: b.description,
              start: b.start,
              end: b.end,
              billable: p?.billableByDefault ?? false,
              source: b.kind === 'meeting' ? 'calendar' : 'activity',
              learn: b.kind === 'meeting' ? (b.event && !b.projectId ? [{ field: 'keyword', pattern: b.event.title, ms: 0 }] : []) : sg.learn,
            },
            anchor,
          });
        }}
        rules={rules}
        onOpenEvent={(event, anchor) => {
          setEditing(null);
          setActBlock(null);
          setEvBlock(evBlock?.event.id === event.id ? null : { event, anchor });
        }}
        onOpenEntry={(draft, anchor) => {
          if (draft.id === '__draft') return;
          setActBlock(null);
          setEvBlock(null);
          // A new block drawn over activity gets the project the activity points to.
          if (!draft.id && draft.end !== null) {
            const sg = suggest(draft.start, draft.end);
            if (sg.projectId) draft = { ...draft, projectId: sg.projectId, billable: sg.billable, learn: sg.learn };
            else if (sg.learn.length) draft = { ...draft, learn: sg.learn };
          }
          if (draft.id && editing?.draft.id === draft.id) return setEditing(null);
          setEditing({ draft, anchor });
        }}
        onOpenActivity={(session, anchor) => {
          setEditing(null);
          setEvBlock(null);
          setActBlock(actBlock?.session.key === session.key ? null : { session, anchor });
        }}
      />
      </div>

      {editorShown && (
        <EntryEditor
          key={`${editorShown.draft.id ?? 'new'}-${editorShown.draft.start}`}
          draft={editorShown.draft}
          anchor={editorShown.anchor}
          projects={projects}
          onClose={closeEditor}
          closing={editorClosing}
        />
      )}
      {actShown && (
        <ActivityPopover
          session={actShown.session}
          anchor={actShown.anchor}
          onClose={closeAct}
          closing={actClosing}
          projects={projects}
          range={(() => {
            // Only what no entry covers yet: the edges of the session that are already logged are left out.
            const s = actShown.session;
            const free = subtract([[s.start, s.end]], entries.map((e): [number, number] => [e.start, e.end ?? now]));
            return free.length ? { from: free[0][0], to: free[free.length - 1][1] } : { from: s.start, to: s.end };
          })()}
          onLog={(b, proposal) => {
            setActBlock(null);
            const sg = suggest(proposal.from, proposal.to);
            const p = proposal.projectId ? byId.get(proposal.projectId) : undefined;
            setEditing({
              draft: {
                description: proposal.description,
                start: proposal.from,
                end: proposal.to,
                source: 'activity',
                projectId: proposal.projectId,
                billable: p?.billableByDefault ?? false,
                learn: sg.learn,
              },
              anchor: actShown.anchor,
            });
          }}
        />
      )}
      {evShown && (
        <EventPopover
          event={evShown.event}
          anchor={evShown.anchor}
          onClose={closeEv}
          closing={evClosing}
          autoLog={!!settings?.calendarAutoLog && (evShown.event.attendees >= 2 || /teams|zoom|meet\.google|webex/i.test(`${evShown.event.url} ${evShown.event.location}`))}
          project={(() => {
            const id = projectForEvent(evShown.event, rules);
            return id ? byId.get(id) : undefined;
          })()}
          logged={(() => {
            const ev = evShown.event;
            const free = subtract([[ev.start, ev.end]], entries.map((e) => [e.start, e.end ?? now] as [number, number]));
            return spanMs(free) < (ev.end - ev.start) / 2;
          })()}
          onLog={() => {
            const ev = evShown.event;
            const projectId = projectForEvent(ev, rules);
            const p = projectId ? byId.get(projectId) : undefined;
            setEvBlock(null);
            setEditing({
              draft: {
                projectId,
                description: ev.title,
                start: ev.start,
                end: ev.end,
                billable: p?.billableByDefault ?? false,
                source: 'calendar',
                // Remembering the meeting's title ties the next one to the same project.
                learn: ev.title ? [{ field: 'keyword', pattern: ev.title, ms: ev.end - ev.start }] : [],
              },
              anchor: evShown.anchor,
            });
          }}
        />
      )}
    </div>
  );
}
