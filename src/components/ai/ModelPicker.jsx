import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Loader2, RefreshCw } from 'lucide-react';
import { aiKeysApi } from '../../api/aiKeysApi';
import { factsOf, filtersFor, findModels, MODES, sortsFor } from '../../utils/aiModels';
import { describeError } from '../../utils/notices';
import { FIELD } from '../common/FormDialog';

const MAX_SHOWN = 50;
const CHOICE = 'relative cursor-pointer rounded-xl border p-2.5 transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-white';

/** The models of `source`, one of { keyId }, { provider } and { provider, key }. A new source replaces the answer of the last one. */
export function useModels(source) {
  const [state, setState] = useState({ models: null, isLoading: true, error: '' });
  const latest = useRef(0);
  const load = useCallback(async (refresh = false) => {
    const request = ++latest.current;
    setState((current) => ({ ...current, isLoading: true, error: '' }));
    try {
      const list = await aiKeysApi.getModels({ ...source, refresh });
      if (request === latest.current) setState({ ...list, isLoading: false, error: '' });
    } catch (err) {
      if (request === latest.current) setState({ models: null, isLoading: false, error: describeError(err, 'The models could not be loaded.') });
    }
  }, [source]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: () => load(true) };
}

const ToolNote = ({ tools }) => (tools === false ? <span className="text-amber-300">Only answers, cannot do things in the Copilot</span> : null);

/** Chooses one model from the list of the provider. `list` comes from useModels, `current` is the model that is in use now. */
export const ModelPicker = ({ list, current, recommended, providerName, value, onChange }) => {
  const { models, fetchedAt, problem, needsKey, isLoading, error, reload } = list;
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState([]);
  const [sort, setSort] = useState('recommended');
  const name = useId();
  // The model in use stays visible, also when the provider no longer lists it.
  const all = useMemo(() => (models?.some(({ id }) => id === current.id) ? models : [current, ...(models || [])]), [models, current]);
  const found = useMemo(() => findModels(all, { search, filters, sort, recommended }), [all, search, filters, sort, recommended]);
  const chosen = all.find(({ id }) => id === value);
  const shown = found.slice(0, MAX_SHOWN);
  const toggle = (id) => setFilters((active) => (active.includes(id) ? active.filter((other) => other !== id) : [...active, id]));

  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-xs font-semibold text-neutral-300">Model: <span className="text-white">{chosen?.label || value}</span></legend>
      {all.length > 8 && (
        <>
          <div className="flex gap-2">
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} aria-label="Search models" placeholder={`Search ${all.length} models`} className={`${FIELD} min-w-0 flex-1`} />
            <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort models" className={`${FIELD} w-auto max-w-[45%]`}>
              {sortsFor(all).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
          <div role="group" aria-label="Filter models" className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
            {filtersFor(all).map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={filters.includes(id)} onClick={() => toggle(id)} className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${filters.includes(id) ? 'border-white text-white' : 'border-neutral-800 text-neutral-300 hover:border-neutral-600'}`}>{label}</button>
            ))}
          </div>
        </>
      )}
      <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-neutral-800 p-1.5">
        {shown.map((model) => (
          <label key={model.id} className={`block ${CHOICE} ${model.id === value ? 'border-white' : 'border-transparent hover:border-neutral-700'}`}>
            <input type="radio" name={name} value={model.id} checked={model.id === value} onChange={() => onChange(model)} className="sr-only" />
            <span className="block break-words text-xs font-semibold text-white">{model.label}{model.id === recommended && <span className="ml-2 font-normal text-emerald-300">Recommended</span>}</span>
            <span className="mt-0.5 block break-words text-[11px] leading-snug text-neutral-400">
              {[model.label !== model.id && model.id, factsOf(model)].filter(Boolean).join(', ')}
              {model.expires && <span className="block text-amber-300">Goes offline on {model.expires}</span>}
              {models && !models.some(({ id }) => id === model.id) && !needsKey && <span className="block text-amber-300">{providerName} no longer lists this model</span>}
              <ToolNote tools={model.tools} />
            </span>
          </label>
        ))}
        {!shown.length && <p className="p-3 text-center text-xs text-neutral-400">No model fits. Change the search or the filters.</p>}
      </div>
      <div className="flex items-start justify-between gap-3 text-[11px] text-neutral-400">
        <p role="status">
          {isLoading && <span className="flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Asking {providerName} for its models</span>}
          {!isLoading && needsKey && `${providerName} shows its models only to a key. Enter yours to see them.`}
          {!isLoading && fetchedAt && `${found.length > MAX_SHOWN ? `The first ${MAX_SHOWN} of ${found.length}` : found.length} models, as ${providerName} listed them ${formatDistanceToNow(new Date(fetchedAt), { addSuffix: true })}.`}
          {!isLoading && problem && <span className="block text-amber-300">This list could be old: {problem}</span>}
          {error && <span className="text-red-300">{error}</span>}
        </p>
        {!isLoading && !needsKey && <button type="button" onClick={reload} className="flex shrink-0 items-center gap-1 font-semibold text-white underline underline-offset-4"><RefreshCw className="h-3 w-3" aria-hidden="true" /> Refresh</button>}
      </div>
    </fieldset>
  );
};

/** How long the model thinks, with only the levels it really has. */
export const EffortPicker = ({ modes, value, onChange }) => (modes.length > 1 ? (
  <fieldset>
    <legend className="text-xs font-semibold text-neutral-300">Effort</legend>
    <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
      {MODES.filter((mode) => modes.includes(mode.value)).map((mode) => (
        <label key={mode.value} className={`${CHOICE} ${value === mode.value ? 'border-white' : 'border-neutral-800 hover:border-neutral-600'}`}>
          <input type="radio" name="mode" value={mode.value} checked={value === mode.value} onChange={() => onChange(mode.value)} className="sr-only" />
          <span className="block text-xs font-semibold text-white">{mode.label}</span>
          <span className="mt-0.5 block text-[11px] leading-snug text-neutral-400">{mode.hint}</span>
        </label>
      ))}
    </div>
  </fieldset>
) : <p className="text-xs text-neutral-400">This model has no setting for how long it thinks.</p>);
