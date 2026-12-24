import React, { useCallback, useState } from 'react';
import { CalendarPlus, Plus, Trash2 } from 'lucide-react';
import { leaveApi } from '../../api/leaveApi';
import { useLoaded } from '../../hooks/useLoaded';
import { WEEKDAYS } from '../../utils/calendarDays';
import { ActionButton, Chip, Loaded, Panel, Person, QUIET, showDay } from '../workspace/ui';
import { EFFECTS } from './AvailabilityCalendar';
import { EntitlementDialog, HolidaysDialog, LeaveCategoryDialog, ScheduleDialog } from './LeaveForms';

const describe = ({ weekdays, hoursPerDay }) => `${weekdays.map((day) => WEEKDAYS[day - 1]).join(', ')}, ${hoursPerDay} hours a day`;

/** Kinds of leave, holidays, working time and days per person. For the Founder and Admins. */
export const LeavePolicies = ({ year, categories, holidays, onChanged }) => {
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => leaveApi.getPolicies(year), [year]);
  const state = useLoaded(load, { failure: 'The rules could not be loaded.' });
  const reload = async () => { await Promise.all([state.reload(), onChanged()]); };
  const { standard, people = [] } = state.data || {};
  const close = () => setDialog(null);

  return (
    <Loaded {...state} isEmpty={!state.data} empty={null}>
      {standard && (
        <div className="space-y-4">
          <Panel title="Working time" actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'schedule', schedule: standard })}>Change</button>}>
            <p className="px-4 py-3.5 text-xs text-neutral-200">{describe(standard)}. This is used for leave and for planning, unless a person has their own.
              {!standard.isConfirmed && <span className="mt-2 block text-amber-300">This is a starting value. Check it and save it once, so that everybody can rely on it.</span>}</p>
          </Panel>
          <Panel title={`Days per person in ${year}`} actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'days' })}><Plus className="h-3.5 w-3.5" /> Set days</button>}>
            <ul className="divide-y divide-neutral-800">
              {people.map((person) => (
                <li key={person.id} className="grid gap-2 px-4 py-3 text-xs sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-center">
                  <Person person={person} />
                  <span className="text-neutral-400">
                    {person.entitlements.length ? person.entitlements.map(({ categoryId, days }) => `${categories.find(({ id }) => id === categoryId)?.name}: ${days}`).join(', ') : 'No days set, so no balance is shown'}
                    {person.schedule && <span className="block">Own working time: {describe(person.schedule)}</span>}
                  </span>
                  <button type="button" className={QUIET} onClick={() => setDialog({ type: 'schedule', person, schedule: person.schedule || standard })}>Working time</button>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Kinds of leave" actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'category' })}><Plus className="h-3.5 w-3.5" /> New kind</button>}>
            <ul className="divide-y divide-neutral-800">
              {categories.map((category) => (
                <li key={category.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs">
                  <span className="min-w-0 flex-1 font-semibold text-white">{category.name}</span>
                  <span className="text-neutral-400">{EFFECTS[category.effect]}</span>
                  {category.needsDocument && <Chip>Needs a document</Chip>}{!category.isActive && <Chip>Off</Chip>}
                  <button type="button" className={QUIET} onClick={() => setDialog({ type: 'category', category })}>Change</button>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title={`Holidays in ${year}`} actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'holidays' })}><CalendarPlus className="h-3.5 w-3.5" /> Add holidays</button>}>
            {holidays.length ? (
              <ul className="divide-y divide-neutral-800">
                {holidays.map((holiday) => (
                  <li key={holiday.id} className="flex items-center gap-3 px-4 py-2.5 text-xs text-neutral-200">
                    <span className="w-28 tabular-nums text-neutral-400">{showDay(holiday.day)}</span><span className="min-w-0 flex-1">{holiday.name}</span>
                    <ActionButton className="p-1.5 text-neutral-400 hover:text-white" aria-label={`Remove ${holiday.name}`} failure="The holiday could not be removed." onAction={async () => { await leaveApi.removeHoliday(holiday.id); await reload(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3.5 text-xs text-neutral-400">No holidays entered for this year.</p>}
          </Panel>
        </div>
      )}
      {dialog?.type === 'schedule' && <ScheduleDialog {...dialog} onSaved={reload} onClose={close} />}
      {dialog?.type === 'days' && <EntitlementDialog categories={categories} people={people} year={year} onSaved={reload} onClose={close} />}
      {dialog?.type === 'category' && <LeaveCategoryDialog category={dialog.category} onSaved={reload} onClose={close} />}
      {dialog?.type === 'holidays' && <HolidaysDialog year={year} onSaved={reload} onClose={close} />}
    </Loaded>
  );
};
