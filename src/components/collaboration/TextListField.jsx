import React from 'react';
import { Plus, X } from 'lucide-react';
import { FIELD } from '../common/FormDialog';

/** An editable list of short texts, such as poll options or to-do items. */
export const TextListField = ({ label, itemLabel, items, onChange, min = 1, max }) => (
  <fieldset className="space-y-2">
    <legend className="mb-1.5 text-xs font-semibold text-neutral-300">{label}</legend>
    {items.map((item, index) => (
      <div key={index} className="flex items-center gap-2">
        <input
          value={item}
          maxLength={250}
          aria-label={`${itemLabel} ${index + 1}`}
          placeholder={`${itemLabel} ${index + 1}`}
          onChange={(e) => onChange(items.with(index, e.target.value))}
          className={FIELD}
        />
        {items.length > min && (
          <button type="button" onClick={() => onChange(items.toSpliced(index, 1))} aria-label={`Remove ${itemLabel.toLowerCase()} ${index + 1}`} className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    ))}
    {items.length < max && (
      <button type="button" onClick={() => onChange([...items, ''])} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-neutral-700 py-2 text-xs font-semibold text-neutral-300 transition hover:border-neutral-500 hover:text-white">
        <Plus className="h-3.5 w-3.5" /> Add {itemLabel.toLowerCase()}
      </button>
    )}
  </fieldset>
);

/** What was typed, without empty lines. */
export const filledIn = (items) => items.map((item) => item.trim()).filter(Boolean);
