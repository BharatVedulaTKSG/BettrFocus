import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent } from 'react';
import { isAgentApp, type Activity, type CalendarEvent, type Project, type ProjectRule, type TimeEntry } from '@/shared/types';
import { attribute, type ReviewBlock } from '@/shared/attribution';

/** An unlogged block with its description (model-written when available). */
export type Suggestion = ReviewBlock & { via: 'ai' | 'heuristic' | 'pending' };
import { useEntryMutations } from '@/renderer/lib/api';
import { addDays, DAY, MIN, minutesOfDay, sameDay, startOfDay } from '@/renderer/lib/time';
import { duration, time } from '@/renderer/lib/format';
import { appColor, NO_PROJECT } from '@/renderer/lib/colors';
import { entryMs, unionMs } from '@/renderer/lib/stats';
import { activitySessions, HOUR_PX, layoutDay, pxPerMin, SNAP_MIN, type ActivitySession } from './layout';

type LaneItem =
  | { kind: 'entry'; id: string; start: number; end: number | null; entry: TimeEntry }
  | { kind: 'event'; id: string; start: number; end: number; event: CalendarEvent }
  | { kind: 'suggestion'; id: string; start: number; end: number; suggestion: Suggestion };
import { useAppIcons } from '@/renderer/lib/api';
import { AppIcon } from '@/renderer/components/AppIcon';
import { Icon } from '@/renderer/components/Icon';

/** mix: entries + a narrow activity strip · time: entries only · activity: activity only, full width and labelled. */
export type CalendarMode = 'mix' | 'time' | 'activity';
import type { Draft } from './EntryEditor';

type Drag =
  | { kind: 'create'; day: number; a: number; b: number }
  | { kind: 'move'; entry: TimeEntry; grabMin: number; grabDay: number; dayIdx: number; startMin: number; moved: boolean; rect: DOMRect }
  | { kind: 'resize'; entry: TimeEntry; endMin: number; moved: boolean };

const snap = (min: number) => Math.round(min / SNAP_MIN) * SNAP_MIN;
const clampMin = (min: number) => Math.max(0, Math.min(24 * 60, min));

export function WeekGrid({
  weekStart,
  entries,
  activity,
  projects,
  mode,
  now,
  scrollToHour,
  events = [],
  rules = [],
  onOpenEntry,
  onOpenActivity,
  onOpenEvent,
  suggestions = [],
  onOpenSuggestion,
  onAcceptSuggestion,
  onRejectSuggestion,
}: {
  weekStart: number;
  entries: TimeEntry[];
  activity: Activity[];
  projects: Project[];
  mode: CalendarMode;
  now: number;
  scrollToHour: number;
  /** Meetings from the Mac's calendar, drawn behind the entries. */
  events?: CalendarEvent[];
  /** Colour activity by the project the rules give it. */
  rules?: ProjectRule[];
  onOpenEntry: (d: Draft, anchor: DOMRect | null) => void;
  onOpenActivity: (s: ActivitySession, anchor: DOMRect) => void;
  onOpenEvent?: (e: CalendarEvent, anchor: DOMRect) => void;
  /** Unlogged time, drawn as dotted boxes to approve or dismiss where they happened. */
  suggestions?: Suggestion[];
  onOpenSuggestion?: (b: Suggestion, anchor: DOMRect) => void;
  onAcceptSuggestion?: (b: Suggestion) => void;
  onRejectSuggestion?: (b: Suggestion) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const byId = new Map(projects.map((p) => [p.id, p]));
  const m = useEntryMutations();
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  // Open on the working day (Settings → "Week view starts at").
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = Math.max(0, scrollToHour * HOUR_PX - 8);
  }, [weekStart, scrollToHour]);

  /** Day index and minute-of-day under the pointer. */
  function locate(e: { clientX: number; clientY: number }) {
    const body = bodyRef.current!;
    const cols = [...body.querySelectorAll<HTMLElement>('[data-day-col]')];
    let idx = cols.findIndex((c) => {
      const r = c.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX < r.right;
    });
    if (idx < 0) idx = e.clientX < cols[0].getBoundingClientRect().left ? 0 : 6;
    const top = body.getBoundingClientRect().top;
    return { idx, min: clampMin((e.clientY - top) / pxPerMin) };
  }

  // Auto-scroll while dragging near the top/bottom edge.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!drag) return;
    let raf = 0;
    const step = () => {
      const el = scrollRef.current;
      const p = pointer.current;
      if (el && p) {
        const r = el.getBoundingClientRect();
        if (p.y < r.top + 32) el.scrollTop -= 10;
        else if (p.y > r.bottom - 32) el.scrollTop += 10;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [!!drag]); // eslint-disable-line react-hooks/exhaustive-deps

  function onLaneDown(e: RPointerEvent, dayIdx: number) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const { min } = locate(e);
    const a = Math.floor(min / SNAP_MIN) * SNAP_MIN;
    setDrag({ kind: 'create', day: dayIdx, a, b: a + SNAP_MIN });
  }

  /** Press feedback: the tile sinks a touch while held, and a faint ripple spreads from the pointer. */
  function pressFeedback(tile: HTMLElement, x: number, y: number) {
    tile.dataset.pressed = 'true';
    const release = () => {
      delete tile.dataset.pressed;
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = document.createElement('span');
    r.className = 'fo-ripple';
    const size = Math.max(tile.offsetWidth, tile.offsetHeight) * 2;
    r.style.cssText = `left:${x - size / 2}px;top:${y - size / 2}px;width:${size}px;height:${size}px`;
    r.addEventListener('animationend', () => r.remove());
    tile.appendChild(r);
  }

  function onEntryDown(e: RPointerEvent, entry: TimeEntry, dayIdx: number, resize: boolean) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (entry.id === '__draft') return; // the block being described in the editor
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const tile = (e.currentTarget as HTMLElement).closest('.fo-entry') as HTMLElement;
    const rect = tile.getBoundingClientRect();
    if (!resize) pressFeedback(tile, e.clientX - rect.left, e.clientY - rect.top);
    if (resize && entry.end !== null) {
      setDrag({ kind: 'resize', entry, endMin: minutesOfDay(entry.end) || 24 * 60, moved: false });
      return;
    }
    const { min } = locate(e);
    setDrag({ kind: 'move', entry, grabMin: min, grabDay: dayIdx, dayIdx, startMin: minutesOfDay(entry.start), moved: false, rect });
  }

  function onMove(e: RPointerEvent) {
    pointer.current = { x: e.clientX, y: e.clientY };
    const d = dragRef.current;
    if (!d) return;
    const { idx, min } = locate(e);
    if (d.kind === 'create') {
      setDrag({ ...d, b: snap(min) });
    } else if (d.kind === 'move') {
      if (d.entry.end === null) return; // a running entry stays where it started
      const delta = snap(min - d.grabMin);
      const startMin = snap(minutesOfDay(d.entry.start)) + delta;
      const moved = d.moved || Math.abs(min - d.grabMin) > 4 || idx !== d.grabDay;
      setDrag({ ...d, dayIdx: idx, startMin, moved });
    } else {
      const start = minutesOfDay(d.entry.start);
      const sameDayStart = startOfDay(d.entry.start) === startOfDay(d.entry.end!) || minutesOfDay(d.entry.end!) === 0;
      const endMin = Math.max(sameDayStart ? start + SNAP_MIN : SNAP_MIN, snap(min));
      setDrag({ ...d, endMin, moved: true });
    }
  }

  function onUp(e: RPointerEvent) {
    const d = dragRef.current;
    setDrag(null);
    pointer.current = null;
    if (!d) return;
    if (d.kind === 'create') {
      const [lo, hi] = d.a <= d.b ? [d.a, Math.max(d.b, d.a + SNAP_MIN)] : [d.b, d.a];
      // A plain click (no drag) makes a 30-minute block; a drag makes exactly what was drawn.
      const len = hi - lo <= SNAP_MIN && Math.abs(d.b - d.a) <= SNAP_MIN ? 30 : hi - lo;
      const start = days[d.day] + lo * MIN;
      // Anchor the editor to the block that was drawn.
      const col = bodyRef.current!.querySelector<HTMLElement>(`[data-day-col="${d.day}"]`)!.getBoundingClientRect();
      const top = bodyRef.current!.getBoundingClientRect().top + lo * pxPerMin;
      onOpenEntry(
        { projectId: null, description: '', start, end: start + len * MIN, billable: false, source: 'calendar' },
        new DOMRect(col.left, top, col.width, len * pxPerMin),
      );
    } else if (d.kind === 'move') {
      if (!d.moved) {
        onOpenEntry({ ...d.entry }, d.rect);
        return;
      }
      const start = days[d.dayIdx] + d.startMin * MIN;
      const len = d.entry.end! - d.entry.start;
      if (start !== d.entry.start) m.update.mutate({ id: d.entry.id, patch: { start, end: start + len } });
    } else if (d.moved) {
      const end = startOfDay(d.entry.end! - 1) + d.endMin * MIN;
      if (end > d.entry.start && end !== d.entry.end) m.update.mutate({ id: d.entry.id, patch: { end } });
    }
  }

  // Entries as they should render, with the drag preview applied.
  const shown = entries.map((e) => {
    if (drag?.kind === 'move' && drag.entry.id === e.id && drag.moved) {
      const start = days[drag.dayIdx] + drag.startMin * MIN;
      return { ...e, start, end: start + (e.end! - e.start) };
    }
    if (drag?.kind === 'resize' && drag.entry.id === e.id) return { ...e, end: startOfDay(e.end! - 1) + drag.endMin * MIN };
    return e;
  });

  const hours = Array.from({ length: 24 }, (_, h) => h);
  // A meeting already offered as a suggestion is drawn once, as the suggestion.
  const suggestedEvents = new Set(suggestions.flatMap((b) => (b.event ? [b.event.id] : [])));
  const showActivity = mode !== 'time';
  const full = mode === 'activity';
  const icons = useAppIcons(full ? [...new Set(activity.map((a) => a.app))] : []);

  return (
    <div className="fo-cal" data-mode={mode}>
      <div className="fo-cal-head">
        <div className="fo-cal-gutter" />
        {days.map((d) => {
          const total = shown.filter((e) => e.id !== '__draft').reduce((s, e) => s + entryMs(e, d, d + DAY, now), 0);
          const active = showActivity ? unionMs(activity.filter((a) => a.kind === 'app'), d, d + DAY) : 0;
          const today = sameDay(d, now);
          return (
            <div key={d} className="fo-dayhead" data-today={today}>
              <span className="fo-dayhead-name">{new Date(d).toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <span className="fo-dayhead-num">{new Date(d).getDate()}</span>
              {/* One number, one line: tracked time (or, on the Activity tab, time at the computer). */}
              <span className="fo-dayhead-total" title={full ? 'Active on the computer' : 'Tracked'}>
                {full ? (active ? duration(active) : '') : total ? duration(total) : ''}
              </span>
              {!full &&
                events
                  .filter((ev) => ev.allDay && ev.start < d + DAY && ev.end > d)
                  .slice(0, 2)
                  .map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      className="fo-allday"
                      style={{ ['--c' as string]: ev.color }}
                      title={`${ev.title} · ${ev.calendarTitle}`}
                      onClick={(e) => onOpenEvent?.(ev, e.currentTarget.getBoundingClientRect())}
                    >
                      {ev.title}
                    </button>
                  ))}
            </div>
          );
        })}
      </div>

      <div className="fo-cal-scroll" ref={scrollRef}>
        <div
          className="fo-cal-body"
          ref={bodyRef}
          style={{ height: 24 * HOUR_PX }}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => setDrag(null)}
        >
          <div className="fo-cal-gutter">
            {hours.map((h) =>
              h === 0 ? null : (
                <span key={h} className="fo-hour" style={{ top: h * HOUR_PX }}>
                  {String(h).padStart(2, '0')}:00
                </span>
              ),
            )}
          </div>

          {days.map((day, di) => {
            // Entries, meetings and suggestions share the column: anything at the same time sits side by side.
            const lane: LaneItem[] = [
              ...shown.map((e): LaneItem => ({ kind: 'entry', id: e.id, start: e.start, end: e.end, entry: e })),
              ...events
                .filter((ev) => !ev.allDay && !suggestedEvents.has(ev.id))
                .map((ev): LaneItem => ({ kind: 'event', id: `ev:${ev.id}`, start: ev.start, end: ev.end, event: ev })),
              ...suggestions.map((b): LaneItem => ({ kind: 'suggestion', id: `sg:${b.key}`, start: b.start, end: b.end, suggestion: b })),
            ];
            const segs = layoutDay(lane, day, now);
            const sessions = showActivity ? activitySessions(activity, day) : [];
            const today = sameDay(day, now);
            return (
              <div key={day} className="fo-day" data-day-col={di} data-today={today}>
                {!full && (
                <div className="fo-lane fo-lane--entries" onPointerDown={(e) => onLaneDown(e, di)}>
                  {segs.map((g) => {
                    const box = {
                      top: minutesOfDay(g.start) * pxPerMin + 1,
                      left: `calc(${(g.col / g.cols) * 100}% + 2px)`,
                      width: `calc(${100 / g.cols}% - 4px)`,
                    };
                    if (g.item.kind === 'event') {
                      const height = Math.max(16, ((g.end - g.start) / MIN) * pxPerMin - 3);
                      return <EventTile key={`${g.item.id}-${day}`} event={g.item.event} style={{ ...box, height }} height={height} now={now} onOpen={onOpenEvent} />;
                    }
                    if (g.item.kind === 'suggestion') {
                      const b = g.item.suggestion;
                      const height = Math.max(14, ((g.end - g.start) / MIN) * pxPerMin - 3);
                      return (
                        <SuggestionTile
                          key={`${g.item.id}-${day}`}
                          block={b}
                          style={{ ...box, height }}
                          height={height}
                          project={b.projectId ? byId.get(b.projectId) : undefined}
                          onOpen={onOpenSuggestion}
                          onAccept={onAcceptSuggestion}
                          onReject={onRejectSuggestion}
                        />
                      );
                    }
                    const s = { ...g, entry: g.item.entry };
                    const p = s.entry.projectId ? byId.get(s.entry.projectId) : undefined;
                    const color = p?.color ?? NO_PROJECT;
                    const height = Math.max(14, ((s.end - s.start) / MIN) * pxPerMin - 3);
                    const live = s.entry.end === null;
                    // Lifted (shadow) only once it really moves, so a plain click doesn't flash a shadow.
                    const dragging = drag && drag.kind !== 'create' && drag.moved && drag.entry.id === s.entry.id;
                    return (
                      <div
                        key={`${s.entry.id}-${day}`}
                        className="fo-entry"
                        data-live={live}
                        data-dragging={!!dragging}
                        data-short={height < 34}
                        style={{
                          ...box,
                          height,
                          ['--c' as string]: color,
                          borderTopLeftRadius: s.clippedTop ? 3 : undefined,
                          borderTopRightRadius: s.clippedTop ? 3 : undefined,
                          borderBottomLeftRadius: s.clippedBottom ? 3 : undefined,
                          borderBottomRightRadius: s.clippedBottom ? 3 : undefined,
                        }}
                        title={`${s.entry.description || 'No description'}${p ? ` · ${p.name}` : ''}\n${time(s.entry.start)} – ${live ? 'now' : time(s.entry.end!)}${s.entry.notes ? `\n\n${s.entry.notes}` : ''}`}
                        onPointerDown={(e) => onEntryDown(e, s.entry, di, false)}
                      >
                        <span className="fo-entry-title">{s.entry.description || p?.name || 'No description'}</span>
                        {/* Each line only when the tile can hold it whole: title 18 + pill 18 + len 18, 4px gaps, 6px padding. */}
                        {height >= 52 && s.entry.description && p && (
                          <span className="fo-entry-pillwrap">
                            <span className="fo-entry-pill">{p.name}</span>
                          </span>
                        )}
                        {height >= 76 && <span className="fo-entry-len">{duration((s.entry.end ?? now) - s.entry.start)}</span>}
                        {s.entry.billable && <span className="fo-entry-bill" aria-label="Billable">$</span>}
                        {s.entry.notes && height >= 34 && <span className="fo-entry-note" aria-label="Has notes" />}
                        {!live && !s.clippedBottom && (
                          <span className="fo-entry-resize" onPointerDown={(e) => onEntryDown(e, s.entry, di, true)} aria-hidden="true" />
                        )}
                      </div>
                    );
                  })}
                  {drag?.kind === 'create' && drag.day === di && (
                    <div
                      className="fo-ghost"
                      style={{
                        top: Math.min(drag.a, drag.b) * pxPerMin,
                        height: Math.max(SNAP_MIN, Math.abs(drag.b - drag.a)) * pxPerMin,
                      }}
                    >
                      {time(day + Math.min(drag.a, drag.b) * MIN)} – {time(day + Math.max(drag.b, drag.a + SNAP_MIN) * MIN)}
                    </div>
                  )}
                </div>
                )}

                {showActivity && (
                  <div className="fo-lane fo-lane--activity" aria-label="Activity">
                    {sessions.map((s) => {
                      const p = rules.length ? attribute(activity.filter((a) => a.end > s.start && a.start < s.end), rules, s.start, s.end).projectId : null;
                      return <SessionTile key={s.key} session={s} onOpen={onOpenActivity} full={full} icons={icons} project={p ? byId.get(p) : undefined} />;
                    })}
                  </div>
                )}

                {today && <div className="fo-now" style={{ top: minutesOfDay(now) * pxPerMin }} aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** One session at the computer. Mix: a quiet bar beside the entries. Activity: a full tile with the apps used. */
function SessionTile({
  session,
  onOpen,
  full,
  icons,
  project,
}: {
  session: ActivitySession;
  onOpen: (s: ActivitySession, r: DOMRect) => void;
  full: boolean;
  icons: Record<string, string | null>;
  /** The project the rules give this stretch: the strip takes its colour. */
  project?: Project;
}) {
  const top = minutesOfDay(session.start) * pxPerMin + 1;
  const height = Math.max(6, ((session.end - session.start) / MIN) * pxPerMin - 2);
  // Agent sessions run alongside whatever app is in front, so they name the tile only when nothing else ran.
  const lead = session.apps.find((a) => !isAgentApp(a.name)) ?? session.apps[0];
  const others = session.apps.filter((a) => a !== lead);
  const color = project?.color ?? appColor(lead?.name ?? '');
  const len = duration(session.activeMs);
  const names = session.apps.slice(0, 3).map((a) => a.name).join(', ');
  // Rows of app chips that fit under the pill and the number.
  const chipRows = Math.max(0, Math.floor((height - 64) / 24));
  return (
    <button
      type="button"
      className="fo-sess"
      data-full={full}
      data-size={height < 26 ? 's' : height < 52 ? 'm' : 'l'}
      style={{ top, height, ['--c' as string]: color }}
      data-project={!!project}
      title={`${time(session.start)} – ${time(session.end)} · ${len} active${project ? ` · ${project.name}` : ''}\n${names}${session.apps.length > 3 ? ` +${session.apps.length - 3}` : ''}`}
      onClick={(e) => onOpen(session, e.currentTarget.getBoundingClientRect())}
    >
      {full && height >= 18 && (
        <>
          <span className="fo-sess-head">
            <span className="fo-sess-pill">
              <AppIcon name={lead.name} src={icons[lead.name]} size={14} />
              {lead.name}
              {session.apps.length > 1 && <em>+{session.apps.length - 1}</em>}
            </span>
            {height < 52 && <small>{len}</small>}
          </span>
          {height >= 52 && <b className="fo-sess-len">{len}</b>}
          {chipRows > 0 && session.apps.length > 1 && (
            <span className="fo-sess-chips">
              {others.slice(0, chipRows * 2).map((a) => (
                <span key={a.name}>
                  <AppIcon name={a.name} src={icons[a.name]} size={12} />
                  {a.name}
                </span>
              ))}
            </span>
          )}
        </>
      )}
    </button>
  );
}

/** A meeting from the calendar not logged yet: an entry-shaped tile in the calendar's colour, with an edge mark. */
function EventTile({
  event: ev,
  style,
  height,
  now,
  onOpen,
}: {
  event: CalendarEvent;
  style: CSSProperties;
  height: number;
  now: number;
  onOpen?: (e: CalendarEvent, r: DOMRect) => void;
}) {
  return (
    <button
      type="button"
      className="fo-entry fo-entry--event"
      data-short={height < 34}
      data-upcoming={ev.start > now}
      style={{ ...style, ['--c' as string]: ev.color }}
      title={`${ev.title}\n${time(ev.start)} – ${time(ev.end)} · ${ev.calendarTitle}${ev.attendees > 1 ? ` · ${ev.attendees} people` : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => onOpen?.(ev, e.currentTarget.getBoundingClientRect())}
    >
      <span className="fo-entry-title">
        <Icon name="video" size={12} className="fo-entry-glyph" />
        {ev.title || 'Untitled event'}
      </span>
      {height >= 52 && (
        <span className="fo-entry-meta">
          {time(ev.start)} – {time(ev.end)}
        </span>
      )}
    </button>
  );
}

/**
 * Unlogged time where it happened, in the shape of the entry it would become: dashed until approved.
 * ✓ logs it as shown, ✗ dismisses it, a click opens it to edit first.
 */
function SuggestionTile({
  block: b,
  style,
  height,
  project,
  onOpen,
  onAccept,
  onReject,
}: {
  block: Suggestion;
  style: CSSProperties;
  height: number;
  project?: Project;
  onOpen?: (b: Suggestion, r: DOMRect) => void;
  onAccept?: (b: Suggestion) => void;
  onReject?: (b: Suggestion) => void;
}) {
  const color = project?.color ?? NO_PROJECT;
  const label = b.description || (b.kind === 'meeting' ? 'Meeting' : 'Activity');
  const meta = b.extendsEntryId ? 'Extends entry' : b.merged > 1 ? `${b.merged} stretches joined` : b.kind === 'meeting' ? b.event?.calendarTitle ?? 'Meeting' : 'Suggested';
  return (
    <div
      className="fo-entry fo-entry--suggest"
      role="group"
      aria-label={`Suggested entry: ${label}`}
      data-short={height < 34}
      data-kind={b.kind}
      style={{ ...style, ['--c' as string]: color }}
      title={`Suggested: ${label}${project ? ` · ${project.name}` : ''}\n${time(b.start)} – ${time(b.end)} · ${duration(b.activeMs)}${b.kind === 'activity' ? ' active' : ''}${b.extendsEntryId ? '\nApproving stretches the entry next to it.' : b.merged > 1 ? `\n${b.merged} stretches of the same work, joined.` : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => onOpen?.(b, e.currentTarget.getBoundingClientRect())}
    >
      <span className="fo-entry-title" data-pending={b.via === 'pending'}>
        {b.kind === 'meeting' ? <Icon name="video" size={12} className="fo-entry-glyph" /> : b.via === 'ai' ? <Icon name="sparkles" size={12} className="fo-entry-glyph" /> : null}
        {label}
      </span>
      {height >= 52 && (
        <span className="fo-entry-pillwrap">
          <span className="fo-entry-pill" data-empty={!project}>
            {project ? project.name : 'No project'}
          </span>
        </span>
      )}
      {height >= 76 && (
        <span className="fo-entry-meta">
          {duration(b.activeMs)} · {meta}
        </span>
      )}
      <span className="fo-suggest-actions">
        <button
          type="button"
          className="fo-suggest-btn"
          data-kind="accept"
          aria-label={b.extendsEntryId ? `Extend the entry with ${label}` : `Log ${label}`}
          title={b.extendsEntryId ? 'Extend the entry' : 'Log it'}
          onClick={(e) => {
            e.stopPropagation();
            onAccept?.(b);
          }}
        >
          <Icon name="checkmark" size={12} />
        </button>
        <button
          type="button"
          className="fo-suggest-btn"
          data-kind="reject"
          aria-label={`Dismiss ${label}`}
          title="Dismiss"
          onClick={(e) => {
            e.stopPropagation();
            onReject?.(b);
          }}
        >
          <Icon name="xmark" size={12} />
        </button>
      </span>
    </div>
  );
}
