import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { spanMs, subtract, type Suggestion } from '@/shared/attribution';
import type { CalendarEvent, Range, TimeEntry } from '@/shared/types';
import { api } from './api';
import { addDays, startOfDay } from './time';

/**
 * Suggestions for a range. Computed, cached and described in the main process; the renderer only asks again when
 * told something changed (the 'suggestions' scope, at most once a minute for new activity) or after its own edits.
 */
export function useSuggestions(range: Range): Suggestion[] {
  return useQuery({
    queryKey: ['suggestions', range.from, range.to],
    queryFn: () => api.suggestions.list(range),
    staleTime: Infinity,
    placeholderData: (prev) => prev,
  }).data ?? [];
}

/** How many suggestions today has: the sidebar's count. */
export function useTodayCount(now: number) {
  const from = startOfDay(now);
  const range = useMemo(() => ({ from, to: addDays(from, 1) }), [from]);
  return useSuggestions(range).length;
}

/** Meetings no entry covers yet: the ones still worth drawing beside the entries. */
export function unloggedEvents(events: CalendarEvent[], entries: TimeEntry[], now: number) {
  return events.filter((ev) => {
    if (ev.allDay) return true;
    const span: [number, number] = [ev.start, ev.end];
    const free = subtract([span], entries.map((e): [number, number] => [e.start, e.end ?? now]));
    return spanMs(free) > (ev.end - ev.start) / 2;
  });
}
