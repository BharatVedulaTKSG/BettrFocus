import type { Project } from '@/shared/types';
import { LoSelect } from './LoSelect';
import { ProjectDot } from './ProjectDot';

/** The project select used across the app: live projects (plus the current one if archived), "No project" first. */
export function ProjectPicker({
  projects,
  value,
  onChange,
  label = 'Project',
}: {
  projects: Project[];
  value: string | null;
  onChange: (id: string | null) => void;
  label?: string;
}) {
  const current = projects.find((p) => p.id === value);
  const options = projects.filter((p) => !p.archived || p.id === value);
  return (
    <LoSelect
      value={value ?? ''}
      leading={current && <ProjectDot color={current.color} />}
      aria-label={label}
      placeholder="No project"
      onChange={(e) => onChange(e.target.value || null)}
    >
      <option value="">No project</option>
      {options.map((p) => (
        <option key={p.id} value={p.id}>
          {p.client ? `${p.name} · ${p.client}` : p.name}
        </option>
      ))}
    </LoSelect>
  );
}
