import { useState } from 'react';
import { RULE_LABELS } from '@/shared/attribution';
import type { ProjectRule, RuleField } from '@/shared/types';
import { LoButton } from '@/renderer/components/LoButton';
import { LoSelect } from '@/renderer/components/LoSelect';
import { Icon } from '@/renderer/components/Icon';

const FIELDS: RuleField[] = ['folder', 'host', 'keyword', 'app', 'calendar'];
const PLACEHOLDER: Record<RuleField, string> = {
  folder: 'halcyon-app',
  host: 'linear.app',
  keyword: 'Halcyon',
  app: 'Figma',
  calendar: 'Clients',
};

export type PendingRule = Pick<ProjectRule, 'field' | 'pattern'> & { id?: string; source?: ProjectRule['source'] };

/**
 * The project's auto-assign rules: activity in these folders, on these sites, in these apps or with these words in
 * the title, and meetings on these calendars, are suggested for this project. Edits are kept until the dialog saves.
 */
export function ProjectRules({ rules, onChange }: { rules: PendingRule[]; onChange: (r: PendingRule[]) => void }) {
  const [field, setField] = useState<RuleField>('folder');
  const [pattern, setPattern] = useState('');
  const add = () => {
    const p = pattern.trim();
    if (!p) return;
    if (!rules.some((r) => r.field === field && r.pattern.toLowerCase() === p.toLowerCase())) onChange([...rules, { field, pattern: p }]);
    setPattern('');
  };
  return (
    <div className="lo-field fo-rules">
      <span className="lo-label">Auto-assign</span>
      <span className="lo-meta">Activity and meetings that match one of these are suggested for this project.</span>
      {rules.length > 0 && (
        <ul className="fo-rules-list">
          {rules.map((r, i) => (
            <li key={`${r.field}:${r.pattern}`}>
              <span className="fo-rules-field">{RULE_LABELS[r.field]}</span>
              <span className="fo-rules-pattern">{r.pattern}</span>
              {r.source === 'learned' && <span className="lo-meta">learned</span>}
              <button type="button" className="fo-rules-remove" aria-label={`Remove ${r.pattern}`} onClick={() => onChange(rules.filter((_, j) => j !== i))}>
                <Icon name="xmark" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="fo-rules-add">
        <div className="fo-rules-addfield">
          <LoSelect value={field} aria-label="Match" onChange={(e) => setField(e.target.value as RuleField)}>
            {FIELDS.map((f) => (
              <option key={f} value={f}>
                {RULE_LABELS[f]}
              </option>
            ))}
          </LoSelect>
        </div>
        <input
          className="lo-input"
          value={pattern}
          placeholder={PLACEHOLDER[field]}
          aria-label="Pattern"
          onChange={(e) => setPattern(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              add();
            }
          }}
        />
        <LoButton small icon="plus" onClick={add} disabled={!pattern.trim()}>
          Add
        </LoButton>
      </div>
    </div>
  );
}
