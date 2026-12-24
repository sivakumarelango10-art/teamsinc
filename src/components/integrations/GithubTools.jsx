import React, { useCallback, useState } from 'react';
import { ExternalLink, FolderGit2, Plus } from 'lucide-react';
import { integrationsApi } from '../../api/integrationsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { showNotice } from '../../utils/notices';
import { Field, FIELD, FormDialog } from '../common/FormDialog';
import { Ago, Chip, Loaded, Nothing, Panel, PRIMARY, SearchField, Select, Tabs } from '../workspace/ui';

const TONES = { success: 'good', active: 'good', failure: 'bad', error: 'bad', timed_out: 'bad', cancelled: 'warn', running: 'info', in_progress: 'info', queued: 'info', pending: 'info', open: 'good', closed: 'quiet' };
const State = ({ value }) => (value ? <Chip tone={TONES[value]}>{value.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase())}</Chip> : null);
const ROWS = {
  issues: ({ number, title, state, by, at }) => [title, state, `#${number}, by ${by || 'nobody'}`, at],
  commits: ({ id, title, by, at, checks }) => [title, checks, `${id}, by ${by}`, at],
  runs: ({ title, name, status, result, branch, commit, at }) => [title || name, result || status, `${name}, ${branch} at ${commit}`, at],
  deployments: ({ environment, state, commit, at }) => [environment, state, `Commit ${commit}`, at]
};
const EMPTY = { issues: 'No issues', commits: 'No commits', runs: 'No workflow runs', deployments: 'No deployments' };

const IssueDialog = ({ connection, repo, onSaved, onClose }) => {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const save = async () => { const { number } = await integrationsApi.use('github', 'createIssue', { repo, title, text }, connection.id); showNotice(`Issue ${number} was created in ${repo}.`); await onSaved(); };
  return (
    <FormDialog title={`New issue in ${repo}`} submitLabel="Create the issue" failure="The issue could not be created." canSubmit={Boolean(title.trim())} onSubmit={save} onClose={onClose}>
      <Field label="Title"><input data-autofocus maxLength={250} value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} /></Field>
      <Field label="Text" optional><textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} className={FIELD} /></Field>
      <p className="text-[11px] text-neutral-400">It is created in the name of {connection.account}. Everybody who can see the repository can read it.</p>
    </FormDialog>
  );
};

export const GithubTools = ({ connection }) => {
  const [chosen, setChosen] = useState('');
  const [tab, setTab] = useState('runs');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [isWriting, setIsWriting] = useState(false);
  const loadRepos = useCallback(() => integrationsApi.use('github', 'repositories', {}, connection.id), [connection.id]);
  const repos = useLoaded(loadRepos, { failure: 'The repositories could not be loaded.' });
  const repo = chosen || repos.data?.[0]?.name || '';
  const load = useCallback(async () => (repo ? { tab, rows: await integrationsApi.use('github', tab, { repo, ...(tab === 'issues' && { query }) }, connection.id) } : null), [repo, tab, query, connection.id]);
  const list = useLoaded(load, { failure: 'This could not be loaded from GitHub.' });
  const rows = list.data?.tab === tab ? list.data.rows : [];
  return (
    <Loaded {...repos} isEmpty={!repos.data?.length} empty={<Nothing icon={FolderGit2} title="No repositories">Choose in the settings of the GitHub App which repositories TeamSinc may see.</Nothing>}>
      <div className="flex flex-wrap items-center gap-2">
        <Select label="Repository" value={repo} onChange={setChosen} options={(repos.data || []).map(({ name, isPrivate }) => [name, isPrivate ? `${name} (private)` : name])} className="flex-1 basis-56" />
        {connection.myRights.includes('write') && <button type="button" className={PRIMARY} onClick={() => setIsWriting(true)}><Plus className="h-4 w-4" /> New issue</button>}
      </div>
      <Tabs label="Repository" value={tab} onChange={setTab} tabs={[['runs', 'Workflow runs'], ['issues', 'Issues'], ['commits', 'Commits'], ['deployments', 'Deployments']]} />
      {tab === 'issues' && <form onSubmit={(e) => { e.preventDefault(); setQuery(search.trim()); }}><SearchField label="Search issues, then press Enter" value={search} onChange={setSearch} /></form>}
      <Loaded {...list} loading={list.loading || list.data?.tab !== tab} isEmpty={!rows.length} empty={<Nothing title={EMPTY[tab]} />}>
        <Panel><ul className="divide-y divide-neutral-800">
          {rows.map((row) => {
            const [title, state, detail, at] = ROWS[tab](row);
            return (
              <li key={row.id || row.number} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
                <div className="min-w-0 flex-1 basis-56">
                  {row.link ? <a href={row.link} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-white hover:underline"><span className="break-words">{title}</span> <ExternalLink className="inline h-3 w-3 text-neutral-400" aria-label="opens in a new tab" /></a> : <span className="break-words text-sm font-semibold text-white">{title}</span>}
                  <p className="mt-0.5 break-words text-neutral-400">{detail}, <Ago at={at} /></p>
                </div>
                <State value={state} />
              </li>
            );
          })}
        </ul></Panel>
      </Loaded>
      {isWriting && <IssueDialog connection={connection} repo={repo} onSaved={list.reload} onClose={() => setIsWriting(false)} />}
    </Loaded>
  );
};
