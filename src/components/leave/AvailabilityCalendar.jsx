import React, { useCallback, useEffect, useState } from 'react';
import { addMonths } from 'date-fns';
import { ChevronLeft, ChevronRight, Users } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { departmentsApi } from '../../api/departmentsApi';
import { leaveApi } from '../../api/leaveApi';
import { useLoaded } from '../../hooks/useLoaded';
import { daysBetween, monthOf, today, weekdayOf } from '../../utils/calendarDays';
import { showError } from '../../utils/notices';
import { parseDay, toDayString } from '../../utils/projectMetrics';
import Avatar from '../common/Avatar';
import PersonLink from '../common/PersonLink';
import { Loaded, Nothing, Panel, QUIET, Select, showDay } from '../workspace/ui';

export const EFFECTS = { AWAY: 'Away', REMOTE: 'Works from home', OUT_OF_OFFICE: 'Out of office' };
const MARKS = { AWAY: 'bg-amber-400', REMOTE: 'bg-sky-400', OUT_OF_OFFICE: 'bg-neutral-400' };
const PART = { MORNING: 'morning', AFTERNOON: 'afternoon' };

/** A month with everybody who is away, works from home or is out of office. It does not say why. */
export const AvailabilityCalendar = () => {
  const [month, setMonth] = useState(today);
  const [params] = useSearchParams();
  const [departmentId, setDepartmentId] = useState(params.get('department') || '');
  const [departments, setDepartments] = useState([]);
  const [from, to] = monthOf(month);
  const load = useCallback(() => leaveApi.getAvailability({ from, to, departmentId }), [from, to, departmentId]);
  const state = useLoaded(load, { tables: ['leaves', 'holidays'], failure: 'The calendar could not be loaded.' });
  useEffect(() => { departmentsApi.getDepartments().then(setDepartments).catch((err) => showError(err, 'The departments could not be loaded.')); }, []);

  const days = daysBetween(from, to);
  const { people = [], away = [], holidays = [], schedule } = state.data || {};
  const holidayOf = Object.fromEntries(holidays.map(({ day, name }) => [day, name]));
  const isOff = (day) => Boolean(holidayOf[day]) || (schedule && !schedule.weekdays.includes(weekdayOf(day)));
  const go = (step) => setMonth(toDayString(addMonths(parseDay(from), step)));
  const awayToday = away.filter(({ startsOn, endsOn }) => startsOn <= today() && endsOn >= today());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={QUIET} onClick={() => go(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
        <h2 className="min-w-32 text-center text-sm font-bold text-white" aria-live="polite">{showDay(from, 'MMMM yyyy')}</h2>
        <button type="button" className={QUIET} onClick={() => go(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
        <button type="button" className={QUIET} onClick={() => setMonth(today())}>Today</button>
        <Select label="Department" value={departmentId} onChange={setDepartmentId} options={[['', 'Every department'], ...departments.map(({ id, name }) => [id, name])]} className="sm:ml-auto" />
      </div>
      <Loaded {...state} isEmpty={!people.length} empty={<Nothing icon={Users} title="Nobody in this department" />}>
        <Panel>
          <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Availability by person and day">
            <table className="w-full min-w-[760px] border-collapse text-[11px]">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 bg-neutral-950 px-4 py-2 text-left font-semibold text-neutral-400">Person</th>
                  {days.map((day) => <th key={day} scope="col" title={holidayOf[day]} className={`px-0 py-2 text-center font-medium tabular-nums ${day === today() ? 'text-white' : 'text-neutral-400'} ${isOff(day) ? 'bg-neutral-900/70' : ''}`}><span className={day === today() ? 'rounded bg-white px-1 py-0.5 font-bold text-black' : ''}>{Number(day.slice(8))}</span></th>)}
                </tr>
              </thead>
              <tbody>
                {people.map((person) => {
                  const mine = away.filter(({ profileId }) => profileId === person.id);
                  return (
                    <tr key={person.id} className="border-t border-neutral-900">
                      <th scope="row" className="sticky left-0 z-10 max-w-44 bg-neutral-950 px-4 py-2 text-left text-xs font-medium text-neutral-200"><span className="flex items-center gap-2"><Avatar src={person.avatar_url} name={person.full_name} size="xs" rounded="rounded-full" /><PersonLink person={person} className="truncate">{person.full_name}</PersonLink></span></th>
                      {days.map((day) => {
                        const entry = mine.find(({ startsOn, endsOn }) => startsOn <= day && endsOn >= day);
                        const text = entry && `${EFFECTS[entry.effect]}${PART[entry.part] ? ` in the ${PART[entry.part]}` : ''}`;
                        return (
                          <td key={day} title={text && `${person.full_name}: ${text}`} className={`h-9 p-0 ${isOff(day) ? 'bg-neutral-900/70' : ''}`}>
                            {entry && !isOff(day) && <span className={`mx-px block h-4 rounded-sm ${MARKS[entry.effect]} ${entry.part === 'MORNING' ? 'mr-[50%]' : entry.part === 'AFTERNOON' ? 'ml-[50%]' : ''}`}><span className="sr-only">{text}</span></span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap gap-x-5 gap-y-2 border-t border-neutral-800 px-4 py-3 text-[11px] text-neutral-400">
            {Object.entries(EFFECTS).map(([key, name]) => <span key={key} className="flex items-center gap-1.5"><span aria-hidden="true" className={`h-2.5 w-4 rounded-sm ${MARKS[key]}`} />{name}</span>)}
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-4 rounded-sm bg-neutral-800" />Free day</span>
            {holidays.length > 0 && <span className="basis-full">Holidays: {holidays.map(({ day, name }) => `${name} (${showDay(day, 'd MMM')})`).join(', ')}</span>}
          </footer>
        </Panel>
        {month.slice(0, 7) === today().slice(0, 7) && <p className="text-xs text-neutral-400">{awayToday.length ? `Today: ${awayToday.map(({ profileId, effect }) => `${people.find(({ id }) => id === profileId)?.full_name} (${EFFECTS[effect].toLowerCase()})`).join(', ')}.` : 'Nobody is away today.'}</p>}
      </Loaded>
    </div>
  );
};
