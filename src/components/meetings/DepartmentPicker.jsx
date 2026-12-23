import React, { useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { choosePeople } from '../../utils/attendanceAudience';

/** Several departments at once, each with its active members. departments: [{ id, name }] */
export const DepartmentPicker = ({ departments, people, memberships, selectedIds, onChange }) => {
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(null);
  const text = search.trim().toLowerCase();
  const shown = departments.filter((department) => department.name.toLowerCase().includes(text));
  const toggle = (id) => onChange(selectedIds.includes(id) ? selectedIds.filter((other) => other !== id) : [...selectedIds, id]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" aria-hidden="true" />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} aria-label="Search departments" placeholder="Search departments" className="w-full rounded-xl border border-neutral-800 bg-neutral-900 py-2 pl-9 pr-3 text-sm text-white outline-none transition placeholder:text-neutral-500 focus:border-white" />
      </div>
      <ul className="max-h-64 divide-y divide-neutral-900 overflow-y-auto rounded-xl border border-neutral-800">
        {shown.map(({ id, name }) => {
          const members = choosePeople({ type: 'DEPARTMENTS', ids: [id] }, people, memberships);
          const isOpen = openId === id;
          return (
            <li key={id}>
              <div className="flex items-center gap-2 pr-2">
                <label className={`flex min-w-0 flex-1 items-center gap-3 p-3 ${members.length ? 'cursor-pointer' : 'opacity-50'}`}>
                  <input type="checkbox" checked={selectedIds.includes(id)} disabled={!members.length} onChange={() => toggle(id)} className="h-4 w-4 shrink-0 accent-white" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-white">{name}</span>
                    <span className="text-xs text-neutral-400">{members.length === 1 ? '1 active person' : `${members.length} active people`}</span>
                  </span>
                </label>
                {members.length > 0 && (
                  <button type="button" aria-expanded={isOpen} aria-label={`People in ${name}`} onClick={() => setOpenId(isOpen ? null : id)} className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white">
                    <ChevronDown className={`h-4 w-4 transition ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                )}
              </div>
              {isOpen && <p className="px-3 pb-3 pl-10 text-xs leading-relaxed text-neutral-300">{members.map((person) => person.full_name).join(', ')}</p>}
            </li>
          );
        })}
        {!shown.length && <li className="py-8 text-center text-xs text-neutral-500">{departments.length ? 'No department matches.' : 'There are no departments yet.'}</li>}
      </ul>
    </div>
  );
};
