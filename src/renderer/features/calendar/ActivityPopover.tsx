import { useEffect, useRef, useState } from 'react';
import type { SuggestResult } from '@/shared/types';
import { Popover } from '@/renderer/components/Popover';
import { LoButton } from '@/renderer/components/LoButton';
import { appColor } from '@/renderer/lib/colors';
import { api, useAppIcons, useEntryMutations } from '@/renderer/lib/api';
import { AppIcon } from '@/renderer/components/AppIcon';
import { duration, time } from '@/renderer/lib/format';
import { sessionLabel, type ActivitySession } from './layout';
import { Icon } from '@/renderer/components/Icon';
import { ProjectDot } from '@/renderer/components/ProjectDot';
import type { Project } from '@/shared/types';

/** Under a minute reads as "<1m", not "0m". */
const len = (ms: number) => (ms < 60_000 ? '<1m' : duration(ms));

/** One session at the computer: which apps, what inside them, for how long, and a way to log it as time. */
export function ActivityPopover({
  session,
  anchor,
  onClose,
  onLog,
  closing,
  projects,
  range,
}: {
  projects: Project[];
  /** The part of the session no entry covers: what the proposal logs. */
  range: { from: number; to: number };
  session: ActivitySession;
  anchor: DOMRect;
  onClose: () => void;
  /** Open the proposed entry in the editor. */
  onLog: (s: ActivitySession, proposal: { description: string; projectId: string | null; from: number; to: number }) => void;
  closing?: boolean;
}) {
  // The proposed entry: the window-title description at once, then the model's, with the project from rules or history.
  const [proposal, setProposal] = useState<SuggestResult | null>(null);
  const [logging, setLogging] = useState(false);
  const m = useEntryMutations();
  const logRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    setProposal(null);
    void api.ai.suggest(range).then((r) => live && setProposal(r));
    return () => {
      live = false;
    };
  }, [session.key, range.from, range.to]);
  const description = proposal?.text ?? sessionLabel(session);
  const project = proposal?.projectId ? projects.find((p) => p.id === proposal.projectId) : undefined;
  async function logNow() {
    setLogging(true);
    try {
      await m.create.mutateAsync({
        projectId: project?.id ?? null,
        description,
        start: range.from,
        end: range.to,
        billable: project?.billableByDefault ?? false,
        source: 'activity',
      });
      onClose();
    } finally {
      setLogging(false);
    }
  }
  const icons = useAppIcons(session.apps.map((a) => a.name));
  const span = session.end - session.start;
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (name: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  // Another session: start folded again.
  useEffect(() => setOpen(new Set()), [session.key]);
  const max = Math.max(...session.apps.map((x) => x.ms));
  return (
    <Popover anchor={anchor} onClose={onClose} closing={closing} label="Activity session" width={360}>
      <div className="fo-actpop">
        <div className="fo-actpop-head">
          <div>
            <div className="fo-actpop-app">
              {time(session.start)} – {time(session.end)}
            </div>
            <div className="lo-meta">
              {duration(session.activeMs)} active
              {span - session.activeMs >= 60_000 ? ` · ${duration(span - session.activeMs)} of short breaks` : ''}
            </div>

          </div>
        </div>
        <section className="fo-proposal" aria-label="Proposed entry" data-loading={!proposal}>
          <span className="fo-proposal-kicker">
            {proposal?.via === 'ai' ? <Icon name="sparkles" size={11} /> : null}
            Proposed entry
          </span>
          <div className="fo-proposal-title" data-pending={!proposal}>
            {description}
          </div>
          <div className="fo-proposal-meta">
            <span className="fo-proposal-project" data-empty={!project}>
              {project ? <ProjectDot color={project.color} /> : <span className="fo-quick-nodot" />}
              {project ? project.name : proposal ? 'No project' : 'Finding the project…'}
            </span>
            {project && proposal?.projectFrom && (
              <span className="lo-meta">{proposal.projectFrom === 'rule' ? 'from your rules' : 'like before'}</span>
            )}
            <span className="fo-proposal-time">
              {time(range.from)} – {time(range.to)} · {duration(range.to - range.from)}
            </span>
          </div>
          <div className="fo-proposal-actions">
            <LoButton
              small
              variant="ghost"
              icon="pencil"
              onClick={() => onLog(session, { description, projectId: project?.id ?? null, ...range })}
            >
              Edit…
            </LoButton>
            <button ref={logRef} type="button" className="lo-btn lo-btn--primary lo-btn--sm" disabled={logging} onClick={() => void logNow()} autoFocus>
              <Icon name="checkmark" />
              Log it
            </button>
          </div>
        </section>

        <ul className="fo-actpop-apps">
          {session.apps.map((a) => {
            // Windows stay folded until asked for.
            const many = a.details.length > 0;
            const expanded = open.has(a.name);
            const head = (
              <>
                <span className="fo-actpop-approw">
                  <AppIcon name={a.name} src={icons[a.name]} size={18} />
                  <span className="fo-actpop-appname">
                    {a.name}
                    {many && <small>{a.details.length}</small>}
                  </span>
                  <span className="fo-actpop-len">{len(a.ms)}</span>
                  {many && <Icon name="chevron.right" className="fo-actpop-chev" aria-hidden="true" />}
                </span>
                <span className="fo-actpop-bar">
                  <span style={{ width: `${Math.max(1, (a.ms / max) * 100)}%`, background: appColor(a.name) }} />
                </span>
              </>
            );
            return (
              <li key={a.name} data-open={expanded}>
                {many ? (
                  <button type="button" className="fo-actpop-apphead" aria-expanded={expanded} onClick={() => toggle(a.name)}>
                    {head}
                  </button>
                ) : (
                  <div className="fo-actpop-apphead">{head}</div>
                )}
                {many && (
                  <div className="lo-reveal" data-open={expanded} aria-hidden={!expanded}>
                  <div className="lo-reveal-inner">
                  <ul className="fo-actpop-list">
                    {a.details.map((d) => (
                      <li key={d.label + d.sub}>
                        <div className="fo-actpop-text">
                          <span>{d.label}</span>
                          {d.sub && <small>{d.sub}</small>}
                        </div>
                        <span className="fo-actpop-len">{len(d.ms)}</span>
                      </li>
                    ))}
                  </ul>
                  </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

      </div>
    </Popover>
  );
}
