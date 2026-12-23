import React from 'react';
import Avatar from '../common/Avatar';

/** People to mention, shown above the message box. The box keeps focus; it handles the keys. */
const MentionSuggestions = ({ people, activeId, onSelect }) => (
  <ul id="mention-suggestions" role="listbox" aria-label="People to mention" className="absolute bottom-full left-3 right-3 z-40 mb-2 max-h-64 overflow-y-auto rounded-2xl border border-neutral-700 bg-neutral-900 p-1.5 shadow-2xl sm:right-auto sm:w-72">
    {people.map((person) => (
      <li
        key={person.id}
        id={`mention-${person.id}`}
        role="option"
        aria-selected={person.id === activeId}
        // mousedown would take focus away from the message box
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onSelect(person)}
        className={`flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 ${person.id === activeId ? 'bg-neutral-800' : 'hover:bg-neutral-800/60'}`}
      >
        <Avatar src={person.avatar_url} name={person.full_name} size="sm" rounded="rounded-full" />
        <span className="truncate text-xs font-semibold text-white">{person.full_name}</span>
      </li>
    ))}
  </ul>
);

export default MentionSuggestions;
