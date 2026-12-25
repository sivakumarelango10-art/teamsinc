import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, Plus } from 'lucide-react';
import { incidentsApi } from '../../api/incidentsApi';
import { IncidentDetails } from '../../components/incidents/IncidentDetails';
import { IncidentDialog } from '../../components/incidents/IncidentForms';
import { SEVERITY_TONES, showDuration, STATUS_LABELS, STATUS_TONES, TYPE_LABELS } from '../../components/incidents/incidentText';
import { Ago, Chip, Figures, Loaded, Nothing, Page, Panel, Person, PRIMARY, SearchField, Select, Tabs } from '../../components/workspace/ui';
import { useLoaded } from '../../hooks/useLoaded';

const NO_LABELS = { P0: 'Critical', P1: 'High', P2: 'Medium', P3: 'Low' };

const Incidents = () => {
  const [params, setParams] = useSearchParams();
  const state = params.get('state') || 'open';
  const openId = params.get('incident');
  const [search, setSearch] = useState('');
  const [words, setWords] = useState('');
  const [type, setType] = useState('');
  const [severity, setSeverity] = useState('');
  const [isReporting, setIsReporting] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setWords(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const load = useCallback(() => incidentsApi.getIncidents({ state, type, severity, search: words }), [state, type, severity, words]);
  const list = useLoaded(load, { tables: ['incidents'], failure: 'The incidents could not be loaded.' });
  const { incidents = [], figures, severityLabels: labels = NO_LABELS } = list.data || {};
  const change = (values) => setParams((prev) => { const next = new URLSearchParams(prev); Object.entries(values).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; });
  const isFiltered = Boolean(words || type || severity);

  return (
    <Page title="Incidents" description="What is broken right now, who works on it and what was learned. Problems that TeamSinc records again and again appear here by themselves."
      actions={<button type="button" className={PRIMARY} onClick={() => setIsReporting(true)}><Plus className="h-4 w-4" /> Report an incident</button>}>
      <Figures items={[['Open', figures?.open ?? '–'], ['Critical or major', figures?.critical ?? '–'], ['New in 30 days', figures?.last30Days ?? '–'], ['Time to resolve', figures ? showDuration(figures.minutesToResolve) : '–', 'on average, last 90 days']]} />
      <Tabs label="Incidents" value={state} onChange={(value) => change({ state: value })} tabs={[['open', 'Open'], ['done', 'Resolved']]} />
      <div className="flex flex-wrap gap-2">
        <SearchField label="Search incidents and services" value={search} onChange={setSearch} />
        <Select label="Kind" value={type} onChange={setType} options={[['', 'Every kind'], ...Object.entries(TYPE_LABELS)]} />
        <Select label="Severity" value={severity} onChange={setSeverity} options={[['', 'Every severity'], ...Object.entries(labels).map(([key, name]) => [key, `${key}: ${name}`])]} />
      </div>
      <Loaded {...list} isEmpty={!incidents.length} empty={<Nothing icon={Activity} title={isFiltered ? 'Nothing found' : state === 'open' ? 'Nothing is broken' : 'No resolved incidents'}>{isFiltered ? 'No incident fits what you chose.' : state === 'open' ? 'Report it here as soon as something does not work for several people.' : 'Resolved incidents stay here with their timeline.'}</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">
          {incidents.map((incident) => (
            <li key={incident.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
              <Chip tone={SEVERITY_TONES[incident.severity]}>{incident.severity}</Chip>
              <div className="min-w-0 flex-1 basis-56">
                <button type="button" onClick={() => change({ incident: incident.id })} className="break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{incident.title}</button>
                <p className="mt-0.5 text-neutral-400"><span className="font-mono">{incident.reference}</span>, {TYPE_LABELS[incident.type]}, <Ago at={incident.detectedAt} /></p>
              </div>
              <span className="relative"><Person person={incident.owner} fallback="No owner" /></span>
              <Chip tone={STATUS_TONES[incident.status]}>{STATUS_LABELS[incident.status]}</Chip>
            </li>
          ))}
        </ul></Panel>
      </Loaded>
      {isReporting && <IncidentDialog labels={labels} canAssign={figures?.canAssign} onSaved={async ({ id }) => { await list.reload(); change({ incident: id, state: 'open' }); }} onClose={() => setIsReporting(false)} />}
      {openId && <IncidentDetails key={openId} id={openId} labels={labels} canAssign={figures?.canAssign} onChanged={list.reload} onOpen={(id) => change({ incident: id })} onClose={() => change({ incident: '' })} />}
    </Page>
  );
};

export default Incidents;
