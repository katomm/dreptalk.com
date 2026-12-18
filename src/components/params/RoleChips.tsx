import { useEffect, useState } from 'react';
import type { Role } from '@/lib/params/archive.js';

// Role filter above the protocol parameter tables. The rows are rendered on
// the server with a data-roles list, so without JavaScript every row shows.
// A chip hides the rows without its role, any [data-role-group] section
// left without a visible row, and anywhere in the page the [data-jump]
// elements that point at such a section by its id. The chips stay hidden until
// the island has hydrated, so they never show without working.

const CHIPS: readonly { role: Role | null; label: string }[] = [
  { role: null, label: 'All' },
  { role: 'holder', label: 'I hold ada' },
  { role: 'drep', label: "I'm a DRep" },
  { role: 'spo', label: 'I run a pool' },
  { role: 'builder', label: 'I build on Cardano' },
];

interface Props {
  /** Selector of the element that holds the rows. */
  target: string;
}

function applyFilter(host: Element, role: Role | null) {
  for (const row of host.querySelectorAll<HTMLElement>('[data-roles]')) {
    row.hidden = role !== null && !(row.dataset.roles ?? '').split(/\s+/).includes(role);
  }
  for (const group of host.querySelectorAll<HTMLElement>('[data-role-group]')) {
    group.hidden = role !== null && !group.querySelector('[data-roles]:not([hidden])');
    if (!group.id) continue;
    for (const link of document.querySelectorAll<HTMLElement>(`[data-jump="${group.id}"]`)) link.hidden = group.hidden;
  }
}

export default function RoleChips({ target }: Props) {
  const [role, setRole] = useState<Role | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => setHydrated(true), []);

  useEffect(() => {
    const host = document.querySelector(target);
    if (host) applyFilter(host, role);
  }, [target, role]);

  return (
    <fieldset className="role-chips" hidden={!hydrated}>
      <legend className="sr-only">Show the parameters that matter to you</legend>
      {CHIPS.map((c) => (
        <button key={c.label} type="button" className="role-chip" aria-pressed={role === c.role} onClick={() => setRole(c.role)}>
          {c.label}
        </button>
      ))}
    </fieldset>
  );
}
