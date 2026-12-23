import React, { useEffect, useMemo, useRef } from 'react';
import { ImagePlus } from 'lucide-react';
import GroupAvatar from './GroupAvatar';
import { GROUP_DESCRIPTION_MAX, GROUP_NAME_MAX } from '../../api/groupChatApi';
import { validatePicture } from '../../api/pictureApi';

const inputClass = 'w-full rounded-xl border border-neutral-800 bg-neutral-900 px-3 py-2 text-sm text-white outline-none transition placeholder:text-neutral-500 focus:border-violet-500 disabled:opacity-60';

/** Name, description and photo. value = { name, description, avatarUrl, photo } */
const GroupDetailsFields = ({ value, onChange, onError, disabled, autoFocus = false }) => {
  const fileRef = useRef(null);
  const preview = useMemo(() => (value.photo ? URL.createObjectURL(value.photo) : null), [value.photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const hasPhoto = Boolean(value.photo || value.avatarUrl);

  const pickPhoto = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const problem = validatePicture(file);
    onError(problem);
    if (!problem) onChange({ ...value, photo: file });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <GroupAvatar src={preview || value.avatarUrl} size="xl" />
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={pickPhoto} className="hidden" aria-label="Group image file" />
          <button type="button" disabled={disabled} onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-semibold text-neutral-200 hover:bg-neutral-900">
            <ImagePlus className="h-3.5 w-3.5" /> {hasPhoto ? 'Change image' : 'Add image'}
          </button>
          {hasPhoto && (
            <button type="button" disabled={disabled} onClick={() => onChange({ ...value, photo: null, avatarUrl: null })} className="px-2 py-1.5 text-xs text-neutral-400 hover:text-white">Remove</button>
          )}
          <p className="w-full text-[11px] text-neutral-500">Optional. PNG, JPG or WebP up to 5 MB.</p>
        </div>
      </div>
      <label className="block space-y-1.5">
        <span className="text-xs font-semibold text-neutral-300">Group name</span>
        <input
          required
          maxLength={GROUP_NAME_MAX}
          disabled={disabled}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder="e.g. Launch team"
          {...(autoFocus ? { 'data-autofocus': true } : {})}
          className={inputClass}
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-xs font-semibold text-neutral-300">Description <span className="font-normal text-neutral-500">(optional)</span></span>
        <textarea rows={2} maxLength={GROUP_DESCRIPTION_MAX} disabled={disabled} value={value.description} onChange={(e) => onChange({ ...value, description: e.target.value })} placeholder="What is this group for?" className={`${inputClass} resize-none`} />
      </label>
    </div>
  );
};

export default GroupDetailsFields;
