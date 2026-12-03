import { useEffect, useMemo, useRef, useState } from 'react';
import { spanMs, subtract, unloggedBlocks, type ReviewBlock } from '@/shared/attribution';
import type { CalendarEvent, Range, TimeEntry } from '@/shared/types';
import { api, useActivity, useAiStatus, useEntries, useEvents, useReviewSkipped, useRules, useSettings } from './api';
import { addDays, startOfDay } from './time';
import type { Suggestion } from '@/renderer/features/calendar/WeekGrid';

/** Unlogged blocks for every day of a range up to now, minus the ones you dismissed. */
function useBlocks(range: Range, now: number): { blocks: ReviewBlock[]; loading: boolean } {
  const settings = useSettings().data;
  const activity = useActivity(range);
  const entries = useEntries(range);
  const events = useEvents(range, !!settings?.calendarEnabled);
  const rules = useRules();
  const skipped = useReviewSkipped();
  const minute = Math.floor(now / 60_000);
  const blocks = useMemo(() => {
    if (!activity.data || !entries.data || !rules.data) return [];
    const skip = new Set(skipped.data ?? []);
    const out: ReviewBlock[] = [];
    for (let day = startOfDay(range.from); day < range.to && day <= now; day = addDays(day, 1)) {
      const to = Math.min(addDays(day, 1), now);
      out.push(
        ...unloggedBlocks({ activity: activity.data, entries: entries.data, events: events.data ?? [], rules: rules.data, from: day, to, now }).filter(
          (b) => !skip.has(b.key),
        ),
      );
    }
    return out;
    // `now` moves every 30 s; the blocks only follow it on the minute.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity.data, entries.data, events.data, rules.data, skipped.data, range.from, range.to, minute]);
  return { blocks, loading: !activity.data || !entries.data || !rules.data };
}

/** How many suggestions today has: the sidebar's count. */
export function useTodayCount(now: number) {
  const from = startOfDay(now);
  const range = useMemo(() => ({ from, to: addDays(from, 1) }), [from]);
  return useBlocks(range, now).blocks.length;
}

/**
 * Suggestions for the calendar: unlogged blocks, then for each activity block (newest first, a few at a time) a
 * description from the on-device model and, when no rule names one, the project you logged before for the same work.
 */
export function useSuggestions(range: Range, now: number): Suggestion[] {
  const { blocks } = useBlocks(range, now);
  const settings = useSettings().data;
  const ai = useAiStatus().data;
  const [found, setFound] = useState<Record<string, { text?: string; projectId?: string | null }>>({});
  const asked = useRef(new Set<string>());
  const useModel = !!ai?.available && !!settings?.aiDescriptions;

  useEffect(() => {
    let cancelled = false;
    const todo = blocks
      .filter((b) => b.kind === 'activity' && !asked.current.has(b.key))
      .sort((a, b) => b.start - a.start)
      .slice(0, 20);
    if (!todo.length) return;
    void (async () => {
      for (const b of todo) {
        if (cancelled) return;
        asked.current.add(b.key);
        try {
          const r = await api.ai.suggest({ from: b.start, to: b.end });
          setFound((f) => ({ ...f, [b.key]: { text: r.via === 'ai' ? r.text : undefined, projectId: r.projectId } }));
        } catch {
          /* the window-title description stays */
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [blocks]);

  return blocks.map((b) => {
    const f = found[b.key];
    const pending = useModel && b.kind === 'activity' && !f;
    return {
      ...b,
      description: f?.text ?? b.description,
      projectId: b.projectId ?? f?.projectId ?? null,
      via: f?.text ? 'ai' : pending ? 'pending' : 'heuristic',
    };
  });
}

/** Meetings no entry covers yet: the ones still worth drawing behind the entries. */
export function unloggedEvents(events: CalendarEvent[], entries: TimeEntry[], now: number) {
  return events.filter((ev) => {
    if (ev.allDay) return true;
    const span: [number, number] = [ev.start, ev.end];
    const free = subtract([span], entries.map((e): [number, number] => [e.start, e.end ?? now]));
    return spanMs(free) > (ev.end - ev.start) / 2;
  });
}
