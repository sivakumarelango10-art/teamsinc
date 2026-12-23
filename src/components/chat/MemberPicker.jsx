import React, { useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import Avatar from '../common/Avatar';

const ROLE_LABELS = { FOUNDER: 'Founder', ADMIN: 'Admin', FOUNDING_ADVISOR: 'Advisor', MEMBER: 'Member' };

/** Search plus multi-select over workspace users, with the selection shown as removable chips. */
export const MemberPicker = ({ people, selectedIds, onChange, disabled = false, autoFocus = false, emptyText = 'Everyone is already in this group.' }) => {
  const [search, setSearch] = useState('');
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? people.filter((p) => `${p.full_name} ${p.email} ${ROLE_LABELS[p.role] || ''}`.toLowerCase().includes(q)) : people;
  }, [people, search]);
  const toggle = (id) => onChange(selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);

  return (
    <div className="space-y-2">
      {selectedIds.length > 0 && (
        <ul className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto" aria-label="Selected participants">
          {people.filter((p) => selected.has(p.id)).map((p) => (
            <li key={p.id} className="flex items-center gap-1.5 rounded-full border border-violet-800/80 bg-violet-950/50 py-0.5 pl-1 pr-1.5 text-[11px] font-semibold text-violet-100">
              <Avatar src={p.avatar_url} name={p.full_name} size="xs" rounded="rounded-full" />
              <span className="max-w-[130px] truncate">{p.full_name}</span>
              <button type="button" disabled={disabled} onClick={() => toggle(p.id)} aria-label={`Remove ${p.full_name}`} className="rounded-full p-0.5 text-violet-300 hover:bg-violet-900 hover:text-white">
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
          disabled={disabled}
          aria-label="Search people"
          placeholder="Search by name, email or role..."
          {...(autoFocus ? { 'data-autofocus': true } : {})}
          className="w-full rounded-xl border border-neutral-800 bg-neutral-900 py-2 pl-9 pr-3 text-xs text-white outline-none transition placeholder:text-neutral-500 focus:border-violet-500"
        />
      </div>
      <div className="max-h-56 space-y-0.5 overflow-y-auto rounded-xl border border-neutral-800 p-1" role="group" aria-label="People">
        {matches.length === 0 && (
          <p className="py-8 text-center text-xs text-neutral-500">
            {people.length === 0 ? emptyText : `No one matches "${search.trim()}".`}
          </p>
        )}
        {matches.map((p) => {
          const isSelected = selected.has(p.id);
          return (
            <button
              key={p.id}
              type="button"
              role="checkbox"
              aria-checked={isSelected}
              disabled={disabled}
              onClick={() => toggle(p.id)}
              className={`flex w-full items-center gap-3 rounded-lg p-2 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 ${isSelected ? 'bg-violet-950/40' : 'hover:bg-neutral-900'}`}
            >
              <Avatar src={p.avatar_url} name={p.full_name} size="sm" rounded="rounded-full" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-white">{p.full_name}</span>
                <span className="block truncate text-[11px] text-neutral-400">{ROLE_LABELS[p.role] || 'Member'} · {p.email}</span>
              </span>
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${isSelected ? 'border-violet-500 bg-violet-600 text-white' : 'border-neutral-700'}`}>
                {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default MemberPicker;
