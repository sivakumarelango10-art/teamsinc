import React from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import { insightsApi } from '../../api/insightsApi';
import { Briefing } from '../../components/insights/Briefing';
import { Activity, Approvals, Automations, Concerns, Incidents, Meetings, Money, People, Projects, Tasks } from '../../components/insights/InsightPanels';
import { ActionButton, Loaded, Nothing, Page, showTime } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';

const load = () => insightsApi.getInsights();

const Overview = () => {
  const state = useLoaded(load, { failure: 'The overview could not be loaded.' });
  const { data } = state;
  return (
    <Page
      wide title="Leadership overview" description="Every module on one page. Each figure is read from the records at the moment you open it."
      actions={data && <><span className="text-[11px] text-neutral-400">Read {showTime(data.at)}</span><ActionButton onAction={state.reload}><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Read again</ActionButton></>}
    >
      <Loaded {...state} isEmpty={!data} empty={null}>
        {data && (
          <>
            <Concerns concerns={data.concerns} />
            <Briefing />
            <Projects projects={data.projects} />
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <div className="min-w-0 space-y-5">
                <Tasks tasks={data.tasks} />
                {data.approvals && <Approvals approvals={data.approvals} />}
                <Meetings meetings={data.meetings} />
                <Incidents incidents={data.incidents} />
              </div>
              <div className="min-w-0 space-y-5">
                <People people={data.people} organization={data.organization} />
                {data.automations && <Automations automations={data.automations} />}
                <Activity organization={data.organization} changes={data.changes} />
              </div>
            </div>
            {data.money && <Money money={data.money} today={data.today} />}
            {!data.approvals && <p className="text-[11px] text-neutral-400">Approvals, automations and expenses are shown to the Founder and Admins only.</p>}
          </>
        )}
      </Loaded>
    </Page>
  );
};

const Insights = () => {
  const { isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  if (!isFounder && !isAdmin && !isFoundingAdvisor) return <Page title="Leadership overview"><Nothing icon={Lock} title="This page is for the leadership">Your own work is on your dashboard.</Nothing></Page>;
  return <Overview />;
};

export default Insights;
