import React, { useCallback, useState } from 'react';
import { workspaceApi } from '../../api/workspaceApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError } from '../../utils/notices';
import { CheckField } from '../common/FormDialog';
import { Loaded } from '../workspace/ui';

const KINDS = [
  ['requests', 'Requests', 'Something waits for your decision, or yours was decided'], ['leave', 'Leave', 'Changes to your leave'], ['lifecycle', 'Joining and leaving', 'Your steps when somebody joins or leaves, and equipment'], ['clients', 'Clients', 'Requests, messages and answers of your clients, and follow-ups that are due'], ['learning', 'Skills and learning', 'Confirmed skills, learning paths for you, and certificates that end'], ['expenses', 'Expenses', 'What is paid back to you, and what you have to pay back'], ['time', 'Time', 'A timer that runs for long, and your timesheets'],
  ['capacity', 'Capacity', 'Time that was reserved for you, and conflicts'], ['knowledge', 'Knowledge base', 'Comments and articles to check again'], ['goals', 'Goals', 'Goals that need attention or end soon'],
  ['meetings', 'Meeting follow-ups', 'Action items you look after'], ['incidents', 'Incidents', 'New incidents and changes to yours'], ['recognition', 'Recognition', 'Somebody thanked you, and new surveys'], ['automation', 'Automations', 'Messages from automations, and failures of yours']
];

/** Which news of the workspace a person wants. Tasks, invitations and calls always come. */
export const NotificationSettings = () => {
  const { profile } = useAuth();
  const load = useCallback(() => workspaceApi.getNotificationPreferences(profile.id), [profile.id]);
  const state = useLoaded(load, { failure: 'Your choices could not be loaded.' });
  const [changed, setChanged] = useState(null);
  const chosen = changed || state.data || {};

  const choose = async (kind, isOn) => {
    const next = { ...chosen, [kind]: isOn };
    setChanged(next);
    try {
      await workspaceApi.saveNotificationPreferences(next);
    } catch (err) {
      setChanged(chosen);
      showError(err, 'Your choice could not be saved.');
    }
  };

  return (
    <section className="rounded-2xl border border-neutral-800 bg-neutral-950 p-5 sm:p-6">
      <h2 className="text-lg font-bold text-white">Notifications</h2>
      <p className="mt-1 text-xs leading-relaxed text-neutral-400">Choose what the bell tells you. News about your tasks, invitations and calls always arrives.</p>
      <div className="mt-5">
        <Loaded {...state} isEmpty={!state.data}>
          <div className="grid gap-3 sm:grid-cols-2">
            {KINDS.map(([kind, label, hint]) => <CheckField key={kind} label={label} hint={hint} checked={chosen[kind] !== false} onChange={(isOn) => choose(kind, isOn)} />)}
          </div>
        </Loaded>
      </div>
    </section>
  );
};
