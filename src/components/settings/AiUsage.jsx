import React, { useCallback, useEffect, useState } from 'react';
import { eachDayOfInterval, format, parseISO, subDays } from 'date-fns';
import { Loader2, RefreshCw } from 'lucide-react';
import { aiKeysApi } from '../../api/aiKeysApi';
import { outcomeLabel } from '../../utils/aiKeys';
import { InlineLoader } from '../common/loading';
import { describeError } from '../../utils/notices';

const PROVIDERS = { gemini: 'Google Gemini', groq: 'Groq', openrouter: 'OpenRouter' };
const NOT_REPORTED = 'not reported';
const count = (value) => (value ?? null) === null ? NOT_REPORTED : value.toLocaleString();
const money = (value) => (value ?? null) === null ? NOT_REPORTED : `$${value.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
const CELL = 'px-3 py-2 text-left align-top';

const Figure = ({ label, value, hint }) => (
  <div className="rounded-xl border border-neutral-800 p-3">
    <dt className="text-xs text-neutral-400">{label}</dt>
    <dd className="mt-1 text-lg font-bold text-white">{value}</dd>
    {hint && <dd className="mt-0.5 text-[11px] text-neutral-400">{hint}</dd>}
  </div>
);

const Table = ({ caption, head, rows }) => (
  <div>
    <h3 className="text-sm font-bold text-white">{caption}</h3>
    <div className="mt-2 overflow-x-auto rounded-xl border border-neutral-800" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full min-w-[32rem] text-xs text-neutral-300">
        <thead className="border-b border-neutral-800 text-neutral-400"><tr>{head.map((name) => <th key={name} scope="col" className={`${CELL} font-semibold`}>{name}</th>)}</tr></thead>
        <tbody className="divide-y divide-neutral-800">
          {rows.map(({ key, cells }) => <tr key={key}>{cells.map((cell, index) => <td key={head[index]} className={`${CELL} ${index ? 'tabular-nums' : 'font-semibold text-white'}`}>{cell}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  </div>
);

/** Requests on each of the last 30 days. The day under the pointer, or the last one, is written out above the bars. */
const DailyRequests = ({ days }) => {
  const [active, setActive] = useState(null);
  const today = new Date();
  const all = eachDayOfInterval({ start: subDays(today, 29), end: today }).map((date) => {
    const start = format(date, 'yyyy-MM-dd');
    return days.find((entry) => entry.start === start) || { start, requests: 0, failed: 0 };
  });
  const highest = Math.max(1, ...all.map(({ requests }) => requests));
  const shown = all[active ?? all.length - 1];
  const text = ({ start, requests, failed }) => `${format(parseISO(start), 'd MMM')}: ${requests} requests${failed ? `, ${failed} failed` : ''}`;
  return (
    <figure>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-bold text-white">Requests each day</span>
        <span className="text-xs text-neutral-300">{text(shown)}</span>
      </figcaption>
      <ul className="mt-3 flex h-28 border-b border-neutral-700" onMouseLeave={() => setActive(null)}>
        {all.map((entry, index) => (
          <li key={entry.start} onMouseEnter={() => setActive(index)} className="flex h-full flex-1 items-end justify-center px-px">
            <span className="sr-only">{text(entry)}</span>
            <span aria-hidden="true" style={{ height: `${(entry.requests / highest) * 100}%` }} className={`block w-full max-w-4 rounded-t ${active === index ? 'bg-white' : 'bg-neutral-500'} ${entry.requests ? 'min-h-1' : ''}`} />
          </li>
        ))}
      </ul>
      <p aria-hidden="true" className="mt-1 flex justify-between text-[11px] text-neutral-400"><span>{format(parseISO(all[0].start), 'd MMM')}</span><span>Highest day: {highest}</span><span>Today</span></p>
    </figure>
  );
};

const sourceOf = ({ isWorkspace, keyLabel }) => (isWorkspace ? 'Workspace AI' : keyLabel || 'Key test or removed key');

const AMOUNTS = ['Requests', 'Failed', 'Limit reached', 'Tokens sent', 'Tokens received', 'Cost'];
const amountsOf = ({ requests, failed, limited, inputTokens, outputTokens, costUsd }) => [requests, failed, limited, count(inputTokens), count(outputTokens), money(costUsd)];

export const AiUsage = () => {
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const load = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      setUsage(await aiKeysApi.getUsage());
    } catch (err) {
      setError(describeError(err, 'Your AI usage could not be loaded.'));
    } finally {
      setIsLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const today = format(new Date(), 'yyyy-MM-dd');
  const requestsToday = usage?.days.find(({ start }) => start === today)?.requests || 0;
  return (
    <section aria-labelledby="ai-usage" className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="ai-usage" className="text-lg font-bold text-white">Your AI usage</h2>
        <button type="button" onClick={load} disabled={isLoading} aria-label="Refresh your AI usage" className="rounded-xl border border-neutral-700 p-2 text-white transition hover:bg-neutral-900 disabled:opacity-50">
          {isLoading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-neutral-400">Requests that TeamSinc sent for you. Tokens and costs are the numbers the providers reported, never estimates. What you use outside TeamSinc is not included.</p>
      {isLoading && !usage && <p className="mt-4"><InlineLoader>Loading your AI usage</InlineLoader></p>}
      {error && <p role="alert" className="mt-4 text-xs text-red-300">{error}</p>}
      {usage && !usage.totals.requests && <p className="mt-4 text-xs text-neutral-400">No requests yet.</p>}
      {usage && usage.totals.requests > 0 && (
        <div className="mt-5 space-y-6">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Figure label="Requests" value={count(usage.totals.requests)} hint={`${requestsToday} today, since ${format(new Date(usage.totals.since), 'd MMM yyyy')}`} />
            <Figure label="Failed" value={count(usage.totals.failed)} hint={`${usage.totals.limited} because a limit was reached`} />
            <Figure label="Tokens" value={count((usage.totals.inputTokens ?? null) === null ? null : usage.totals.inputTokens + (usage.totals.outputTokens || 0))} hint={`${count(usage.totals.inputTokens)} sent, ${count(usage.totals.outputTokens)} received`} />
            <Figure label="Reported cost" value={money(usage.totals.costUsd)} hint="Only OpenRouter reports costs" />
          </dl>
          <DailyRequests days={usage.days} />
          <Table caption="By key, last 30 days" head={['Key', ...AMOUNTS]} rows={usage.keys.map((row, index) => ({ key: index, cells: [sourceOf(row), ...amountsOf(row)] }))} />
          <Table caption="By provider, last 30 days" head={['Provider', ...AMOUNTS]} rows={usage.providers.map((row) => ({ key: row.provider, cells: [PROVIDERS[row.provider] || row.provider, ...amountsOf(row)] }))} />
          <Table
            caption="By model, last 30 days" head={['Model', 'Used through', 'Requests', 'Failed', 'Tokens sent', 'Tokens received', 'Cost']}
            rows={usage.models.map((row, index) => ({ key: index, cells: [row.model, sourceOf(row), row.requests, row.failed, count(row.inputTokens), count(row.outputTokens), money(row.costUsd)] }))}
          />
          <Table caption="By month" head={['Month', 'Requests', 'Failed', 'Tokens sent', 'Tokens received', 'Cost']} rows={[...usage.months].reverse().map((row) => ({ key: row.start, cells: [format(parseISO(row.start), 'MMMM yyyy'), row.requests, row.failed, count(row.inputTokens), count(row.outputTokens), money(row.costUsd)] }))} />
          {usage.failures.length > 0 && <Table caption="Why requests failed, last 30 days" head={['Reason', 'Requests']} rows={usage.failures.map(({ outcome, requests }) => ({ key: outcome, cells: [outcomeLabel(outcome), requests] }))} />}
        </div>
      )}
    </section>
  );
};
