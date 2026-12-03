import type { CalendarEvent, Project } from '@/shared/types';
import { Popover } from '@/renderer/components/Popover';
import { LoButton } from '@/renderer/components/LoButton';
import { Icon } from '@/renderer/components/Icon';
import { ProjectDot } from '@/renderer/components/ProjectDot';
import { duration, time } from '@/renderer/lib/format';

/** A meeting from the Mac's calendar: when, where, which calendar, and logging it as time in one step. */
export function EventPopover({
  event,
  anchor,
  project,
  logged,
  onClose,
  onLog,
  closing,
  autoLog,
}: {
  /** This meeting will be logged by itself when it ends. */
  autoLog?: boolean;
  event: CalendarEvent;
  anchor: DOMRect;
  /** Suggested by a rule (a calendar or a title keyword). */
  project: Project | undefined;
  /** Time entries already cover most of it. */
  logged: boolean;
  onClose: () => void;
  onLog: () => void;
  closing?: boolean;
}) {
  return (
    <Popover anchor={anchor} onClose={onClose} closing={closing} label="Calendar event" width={320}>
      <div className="fo-evpop">
        <div className="fo-evpop-title">{event.title || 'Untitled event'}</div>
        <div className="lo-meta">
          {event.allDay ? 'All day' : `${time(event.start)} – ${time(event.end)} · ${duration(event.end - event.start)}`}
        </div>
        <ul className="fo-evpop-facts">
          <li>
            <span className="fo-review-caldot" style={{ background: event.color }} />
            {event.calendarTitle}
          </li>
          {event.location && (
            <li>
              <Icon name="globe" size={14} />
              <span className="fo-evpop-clip">{event.location}</span>
            </li>
          )}
          {event.attendees > 1 && (
            <li>
              <Icon name="video" size={14} />
              {event.attendees} people
            </li>
          )}
          {project && (
            <li>
              <ProjectDot color={project.color} />
              {project.name}
              <span className="lo-meta"> · from your rules</span>
            </li>
          )}
        </ul>
        {!event.allDay && (
          <div className="fo-actpop-foot">
            {logged ? (
              <span className="lo-meta">
                <Icon name="checkmark" size={12} /> Logged
              </span>
            ) : (
              <>
                <span className="lo-meta">{autoLog && event.end > Date.now() ? 'Logs itself when it ends' : ''}</span>
                <LoButton small icon="plus" onClick={onLog}>
                  {event.end > Date.now() ? 'Log now' : 'Log as time entry'}
                </LoButton>
              </>
            )}
          </div>
        )}
      </div>
    </Popover>
  );
}
