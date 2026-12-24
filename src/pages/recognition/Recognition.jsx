import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { projectsApi } from '../../api/projectsApi';
import { recognitionApi } from '../../api/recognitionApi';
import { KUDOS_LABELS, KudosDialog, KudosFeed } from '../../components/recognition/Kudos';
import { showMonth, SuggestionDialog, Suggestions } from '../../components/recognition/Suggestions';
import { SurveyDialog, Surveys } from '../../components/recognition/Surveys';
import { Loaded, Page, Panel, Person, PRIMARY, QUIET, showDay, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { today } from '../../utils/calendarDays';

const TABS = [['feed', 'Recognition'], ['month', 'This month'], ['suggestions', 'Suggestions'], ['surveys', 'Surveys']];
const moveMonth = (month, by) => { const [year, number] = month.split('-').map(Number); const next = new Date(Date.UTC(year, number - 1 + by, 1)); return next.toISOString().slice(0, 7); };

const List = ({ title, items, empty, children }) => <Panel title={title}>{items.length ? <ul className="space-y-2.5 p-4 text-xs leading-relaxed text-neutral-200">{items.map(children)}</ul> : <p className="p-4 text-xs text-neutral-400">{empty}</p>}</Panel>;

const Month = () => {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const load = useCallback(() => recognitionApi.getHighlights(month), [month]);
  const state = useLoaded(load, { tables: ['kudos', 'projects', 'goals'], failure: 'The month could not be loaded.' });
  const { projects = [], milestones = [], goals = [], welcomed = [], departments = [], kinds = [] } = state.data || {};
  const day = (at) => <span className="text-neutral-400">{showDay(at, 'd MMM')}</span>;
  return (
    <>
      <div className="flex items-center gap-2">
        <button type="button" className={QUIET} aria-label="Previous month" onClick={() => setMonth(moveMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></button>
        <h2 className="min-w-40 text-center text-sm font-bold text-white">{showMonth(month)}</h2>
        <button type="button" className={QUIET} aria-label="Next month" disabled={month >= today().slice(0, 7)} onClick={() => setMonth(moveMonth(month, 1))}><ChevronRight className="h-4 w-4" /></button>
      </div>
      <Loaded {...state} isEmpty={!state.data} empty={null}>
        <div className="grid gap-5 md:grid-cols-2">
          <List title="Projects and milestones completed" items={[...projects, ...milestones]} empty="None this month.">{(item) => <li key={item.id}>{item.name || <>{item.title} <span className="text-neutral-400">in {item.project}</span></>} {day(item.at)}</li>}</List>
          <List title="Goals reached" items={goals} empty="None this month.">{(item) => <li key={item.id}><Link to={`/goals?goal=${item.id}`} className="font-semibold text-sky-300 hover:underline">{item.title}</Link> {day(item.at)}</li>}</List>
          <List title="Recognition in the departments" items={departments} empty="No recognition for everybody was sent this month.">{(item) => <li key={item.id}>{item.name}: {item.count} {item.count === 1 ? 'recognition' : 'recognitions'}</li>}</List>
          <List title="What people were recognised for" items={kinds} empty="Nothing yet.">{(item) => <li key={item.kind}>{KUDOS_LABELS[item.kind]}: {item.count}</li>}</List>
          <List title="New in the team" items={welcomed} empty="Nobody joined this month.">{(item) => <li key={item.person.id} className="flex items-center gap-2"><Person person={item.person} /> {day(item.at)}</li>}</List>
          <Panel title="Monthly improvement discussion"><div className="space-y-2 p-4 text-xs leading-relaxed text-neutral-300">
            <p>Once a month, look at the suggestions together: what is planned, what is done, what do we try next?</p>
            <p><Link to="/recognition?tab=suggestions" className="font-semibold text-sky-300 hover:underline">Open the suggestions</Link> or <Link to="/meetings" className="font-semibold text-sky-300 hover:underline">plan the meeting</Link>.</p>
          </div></Panel>
        </div>
      </Loaded>
    </>
  );
};

const Recognition = () => {
  const { profile, isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'feed';
  const [dialog, setDialog] = useState('');
  const [version, setVersion] = useState(0);
  const [leads, setLeads] = useState(false);
  const isLeader = isFounder || isAdmin || isFoundingAdvisor;
  useEffect(() => {
    if (isLeader || !profile?.id) return;
    // Somebody who leads a department or a project can ask that team. The server checks it again.
    Promise.all([departmentsApi.getDepartments(), projectsApi.getProjects()]).then(([departments, projects]) => setLeads(departments.some(({ manager_id: id }) => id === profile.id) || projects.some(({ owner_id: id }) => id === profile.id))).catch((err) => console.error('Whether you lead a team could not be checked:', err));
  }, [isLeader, profile?.id]);
  const saved = () => setVersion((count) => count + 1);
  const actions = { feed: ['kudos', 'Recognise somebody'], month: ['kudos', 'Recognise somebody'], suggestions: ['suggestion', 'Make a suggestion'], ...((isLeader || leads) && { surveys: ['survey', 'Ask the team'] }) }[tab];
  return (
    <Page title="Recognition and surveys" description="Say thank you, collect ideas and ask how the team is doing. There are no rankings here." actions={actions && <button type="button" className={PRIMARY} onClick={() => setDialog(actions[0])}><Plus className="h-4 w-4" /> {actions[1]}</button>}>
      <Tabs label="Recognition" value={tab} onChange={(value) => setParams(value === 'feed' ? {} : { tab: value })} tabs={TABS} />
      <React.Fragment key={version}>
        {tab === 'feed' && <KudosFeed box={params.get('box') || 'all'} onBox={(box) => setParams(box === 'all' ? {} : { box })} />}
        {tab === 'month' && <Month />}
        {tab === 'suggestions' && <Suggestions />}
        {tab === 'surveys' && <Surveys openId={params.get('survey')} onOpen={(survey) => setParams(survey ? { tab, survey } : { tab })} />}
      </React.Fragment>
      {dialog === 'kudos' && <KudosDialog onSaved={saved} onClose={() => setDialog('')} />}
      {dialog === 'suggestion' && <SuggestionDialog onSaved={saved} onClose={() => setDialog('')} />}
      {dialog === 'survey' && <SurveyDialog onSaved={({ id }) => { saved(); setParams({ tab: 'surveys', survey: id }); }} onClose={() => setDialog('')} />}
    </Page>
  );
};

export default Recognition;
