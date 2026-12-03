import { RULE_LABELS, type RuleCandidate } from '@/shared/attribution';
import type { Project } from '@/shared/types';

export const candidateKey = (c: RuleCandidate) => `${c.field}:${c.pattern}`;

/**
 * "Always assign halcyon-app to Halcyon": offered when you log activity to a project, so the next time the same
 * folder or website shows up, Focus fills the project in by itself.
 */
export function LearnRules({
  candidates,
  project,
  chosen,
  onToggle,
}: {
  candidates: RuleCandidate[];
  project: Project | undefined;
  chosen: Set<string>;
  onToggle: (key: string, on: boolean) => void;
}) {
  if (!project || !candidates.length) return null;
  return (
    <div className="fo-learn">
      {candidates.map((c) => {
        const k = candidateKey(c);
        return (
          <label key={k} className="fo-check fo-learn-row">
            <input type="checkbox" checked={chosen.has(k)} onChange={(e) => onToggle(k, e.target.checked)} />
            <span>
              Always assign {RULE_LABELS[c.field].toLowerCase()} <b>{c.pattern}</b> to {project.name}
            </span>
          </label>
        );
      })}
    </div>
  );
}
