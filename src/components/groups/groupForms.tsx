// Form parts of the founding wizard and the policy editor: adding a founder or an admin by name or
// DRep id, which is checked to be a registered key DRep, the profile fields, and storing a profile
// document whose url and hash become the group's anchor.
import type { Anchor } from 'drep-groups';
import { type CSSProperties, type KeyboardEvent, useEffect, useId, useState } from 'react';
import DrepImageUpload from '@/components/DrepImageUpload.js';
import { inputStyle, labelStyle, textAreaStyle } from '@/components/drepFormStyles.js';
import { truncateIdMiddle } from '@/lib/forum/view.js';
import { credentialForDrepId } from '@/lib/groups/ids.js';
import type { GroupProfileInput } from '@/lib/groups/profileDocs.js';
import type { SignableDrepHit } from '@/lib/db/search.js';
import { avatarUrl } from '@/lib/identity/avatarUrl.js';
import { identiconDataUri } from '@/lib/identity/identicon.js';
import { detectIdentifier } from '@/lib/search/identifiers.js';
import { fetchWithTimeout } from '@/lib/http/fetchWithTimeout.js';
import { errorOf, muted, post, stack } from './groupUi.js';

export interface CheckedDrep {
  drepId: string;
  keyHash: string;
  name: string | null;
}

export const SCRIPT_DREP = 'Script DReps cannot be founders or admins. Each founder and admin signs with their own DRep key.';
export const NOT_REGISTERED = 'This DRep is not registered. Only registered DReps can be founders or admins.';

/** Whether a DRep id may be a founder or an admin, with its key hash and name, or why not. */
export async function checkDrep(raw: string): Promise<{ ok: true; drep: CheckedDrep } | { ok: false; message: string }> {
  const drepId = raw.trim().toLowerCase();
  const cred = credentialForDrepId(drepId);
  if (!cred) return { ok: false, message: 'This is not a valid DRep id.' };
  if (cred.kind === 'script') return { ok: false, message: SCRIPT_DREP };
  try {
    const res = await fetchWithTimeout(`/api/groups/check-drep?id=${encodeURIComponent(drepId)}`);
    if (!res.ok) return { ok: false, message: await errorOf(res, 'Could not check this DRep.') };
    const body = (await res.json()) as { registered: boolean; script: boolean; keyHash: string | null; name: string | null };
    if (body.script) return { ok: false, message: SCRIPT_DREP };
    if (!body.registered || !body.keyHash) return { ok: false, message: NOT_REGISTERED };
    return { ok: true, drep: { drepId, keyHash: body.keyHash, name: body.name } };
  } catch {
    return { ok: false, message: 'Could not check this DRep.' };
  }
}

const SEARCH_DEBOUNCE_MS = 250;
const MIN_QUERY = 2;

const hashOf = (drepId: string) => credentialForDrepId(drepId.trim().toLowerCase())?.hash.toLowerCase();

/** Registered key DReps whose name matches the query, the ones that could sign. */
async function findDreps(q: string, signal: AbortSignal): Promise<SignableDrepHit[]> {
  const res = await fetch(`/api/groups/find-drep?q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw new Error('search failed');
  return ((await res.json()) as { dreps: SignableDrepHit[] }).dreps;
}

const panelStyle: CSSProperties = {
  position: 'absolute',
  top: 'calc(100% + 0.25rem)',
  left: 0,
  right: 0,
  zIndex: 20,
  background: 'var(--bg)',
  border: '1px solid var(--border)',
  borderRadius: '0.375rem',
  boxShadow: '0 6px 20px rgba(0, 0, 0, 0.12)',
  overflow: 'hidden',
};

const optionStyle = (active: boolean): CSSProperties => ({
  display: 'flex',
  alignItems: 'center',
  gap: '0.5rem',
  width: '100%',
  padding: '0.4rem 0.75rem',
  border: 0,
  font: 'inherit',
  color: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  background: active ? 'var(--surface)' : 'transparent',
});

/** A suggestion's face and name, with the identicon when the DRep has no image. */
function SuggestionRow({ d }: { d: SignableDrepHit }) {
  const identicon = identiconDataUri(d.drepId, 24);
  return (
    <>
      <img
        src={d.imageHash ? avatarUrl(d.imageHash, 24) : identicon}
        onError={(e) => {
          e.currentTarget.src = identicon;
        }}
        alt=""
        width={24}
        height={24}
        style={{ borderRadius: '50%', objectFit: 'cover', flex: 'none' }}
      />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
        <span style={{ color: 'var(--muted)', fontSize: '0.75rem', fontFamily: 'var(--font-mono, monospace)' }}>{truncateIdMiddle(d.drepId)}</span>
      </span>
    </>
  );
}

/**
 * A field that finds a DRep by name or takes a pasted DRep id, with an Add button. Ids already
 * listed are refused, the others are checked. With `ownKey`, the signed-in DRep's own id gets its
 * own message, it is listed already.
 */
export function DrepAdder({
  label,
  listed,
  onAdd,
  ownKey,
}: {
  label: string;
  listed: string[];
  onAdd: (d: CheckedDrep) => void;
  ownKey?: string;
}) {
  const [value, setValue] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The hits with the query they answer, so a hit of an older query is never shown or picked.
  const [found, setFound] = useState<{ query: string; hits: SignableDrepHit[] } | null>(null);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const listId = useId();

  const query = value.trim();
  // The same test the site search uses to tell a pasted id from a name such as "DRep Alliance".
  const byName = query.length >= MIN_QUERY && detectIdentifier(query)?.kind !== 'drep';
  useEffect(() => {
    if (!byName) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const hits = await findDreps(query, ctrl.signal);
        if (ctrl.signal.aborted) return;
        setFound({ query, hits });
        setActive(0);
      } catch {
        // No suggestions, a pasted id still works.
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, byName]);

  const current = byName && found?.query === query ? found.hits : null;
  const options = (current ?? []).filter((d) => !listed.includes(hashOf(d.drepId) ?? ''));
  const showList = open && current !== null;
  const canSubmit = !busy && query !== '';

  async function add(raw: string) {
    setOpen(false);
    setMessage(null);
    const hash = hashOf(raw);
    if (ownKey !== undefined && hash === ownKey) {
      setMessage('This is your own DRep id. You are a founder already, add the other founders here.');
      return;
    }
    if (hash !== undefined && listed.includes(hash)) {
      setMessage('This DRep is already listed.');
      return;
    }
    setBusy(true);
    const checked = await checkDrep(raw);
    setBusy(false);
    if (!checked.ok) {
      setMessage(checked.message);
      return;
    }
    onAdd(checked.drep);
    setValue('');
  }

  function submit() {
    const pick = byName ? options[active] : undefined;
    if (!byName) void add(value);
    else if (pick) void add(pick.drepId);
    else setMessage('Pick a DRep from the list or paste a DRep id.');
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (canSubmit) submit();
    } else if (e.key === 'Escape') {
      setOpen(false);
    } else if (showList && options.length > 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i + step + options.length) % options.length);
    }
  }

  return (
    <div style={stack}>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ position: 'relative', flex: '1 1 18rem', minWidth: 0 }}>
          <input
            type="text"
            role="combobox"
            aria-label={label}
            aria-autocomplete="list"
            aria-expanded={showList && options.length > 0}
            aria-controls={listId}
            aria-activedescendant={showList && options[active] ? `${listId}-${active}` : undefined}
            autoComplete="off"
            placeholder="Name or drep1..."
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setOpen(true);
              setMessage(null);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
            style={inputStyle}
          />
          {showList && (
            <div style={panelStyle}>
              {options.length === 0 ? (
                <p style={{ ...muted, padding: '0.5rem 0.75rem' }}>No registered DRep found. You can paste a DRep id instead.</p>
              ) : (
                <div id={listId} role="listbox" aria-label={`${label}: suggestions`} style={{ padding: '0.25rem 0' }}>
                  {options.map((d, i) => (
                    <button
                      type="button"
                      tabIndex={-1}
                      key={d.drepId}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      // Keeps the focus in the field, so the click is not lost to its blur.
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => void add(d.drepId)}
                      style={optionStyle(i === active)}
                    >
                      <SuggestionRow d={d} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <button type="button" className="btn" disabled={!canSubmit} onClick={submit}>
          Add
        </button>
      </div>
      {message && (
        <p role="alert" style={muted}>
          {message}
        </p>
      )}
    </div>
  );
}

/** A threshold field for n of k, with the share it stands for and a plain message when it is off. */
export function ThresholdField({ n, k, onChange, label = 'Threshold' }: { n: number; k: number; onChange: (n: number) => void; label?: string }) {
  return (
    <div style={stack}>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ display: 'inline-flex', gap: '0.5rem', alignItems: 'center', fontSize: '0.875rem', color: 'var(--muted)' }}>
          {label}
          <input
            type="number"
            min={1}
            max={k}
            value={Number.isNaN(n) ? '' : n}
            onChange={(e) => onChange(Number.parseInt(e.target.value, 10))}
            style={{ ...inputStyle, width: '5rem' }}
          />
        </label>
        {thresholdError(n, k) === null && (
          <span style={{ fontSize: '0.875rem' }}>
            {n} of {k} must sign ({Math.round((100 * n) / k)}%)
          </span>
        )}
        <button type="button" className="btn" onClick={() => onChange(Math.floor(k / 2) + 1)}>
          More than half
        </button>
      </div>
      {thresholdError(n, k) && (
        <p role="alert" style={muted}>
          {thresholdError(n, k)}
        </p>
      )}
    </div>
  );
}

/** Why a threshold n of k cannot be used, null when it can. */
export function thresholdError(n: number, k: number): string | null {
  if (!Number.isInteger(n) || n < 1) return 'The threshold must be at least 1.';
  if (n > k) return `The threshold cannot be higher than the number of keys (${k}).`;
  return null;
}

export interface ProfileDraft {
  name: string;
  description: string;
  website: string;
  charter: string;
  image: string;
}

export const profileDraftOf = (p: GroupProfileInput | null | undefined): ProfileDraft => ({
  name: p?.name ?? '',
  description: p?.description ?? '',
  website: p?.website ?? '',
  charter: p?.charter ?? '',
  image: p?.image ?? '',
});

const webUrl = (v: string): boolean => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
};

/** Why the profile cannot be stored, null when it can. */
export function profileError(p: ProfileDraft): string | null {
  if (p.name.trim() === '') return 'Give the group a name.';
  if (p.description.trim() === '') return 'Add a description.';
  if (p.image.trim() === '') return 'Add an image.';
  if (p.website.trim() !== '' && !webUrl(p.website.trim())) return 'The website must be a web address starting with https:// or http://.';
  if (p.charter.trim() !== '' && !webUrl(p.charter.trim())) return 'The charter must be a web address starting with https:// or http://.';
  return null;
}

/** Stores the profile document and returns its anchor. */
export async function storeProfile(p: ProfileDraft): Promise<Anchor> {
  const body: Record<string, string> = { name: p.name.trim() };
  for (const key of ['description', 'website', 'charter', 'image'] as const) if (p[key].trim() !== '') body[key] = p[key].trim();
  const res = await post('/api/groups/profile', body);
  if (!res.ok) throw new Error(await errorOf(res, 'Could not store the profile.'));
  const { url, hash } = (await res.json()) as { url: string; hash: string };
  return { url, dataHash: hash };
}

export function ProfileFields({ value, onChange, disabled }: { value: ProfileDraft; onChange: (p: ProfileDraft) => void; disabled?: boolean }) {
  const field = (key: 'name' | 'website' | 'charter', label: string, placeholder?: string) => (
    <label style={{ display: 'block' }}>
      <span style={labelStyle}>{label}</span>
      <input type="text" value={value[key]} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange({ ...value, [key]: e.target.value })} style={inputStyle} />
    </label>
  );
  return (
    <div style={{ ...stack, gap: '0.875rem' }}>
      {field('name', 'Name')}
      <div>
        <label style={{ display: 'block' }}>
          <span style={labelStyle}>Description</span>
          <textarea rows={4} value={value.description} disabled={disabled} onChange={(e) => onChange({ ...value, description: e.target.value })} style={textAreaStyle} />
        </label>
        <span style={{ display: 'block', marginTop: '0.25rem', fontSize: '0.8125rem', color: 'var(--muted)' }}>Markdown works: **bold**, lists, links.</span>
      </div>
      {field('website', 'Website', 'https://')}
      {field('charter', 'Charter', 'https://')}
      <div>
        <span style={{ ...labelStyle, marginBottom: '0.75rem' }}>Image</span>
        <DrepImageUpload
          value={value.image ? { url: value.image } : null}
          onChange={(img) => onChange({ ...value, image: img?.url ?? '' })}
          disabled={disabled}
        />
      </div>
    </div>
  );
}
