import React, { useEffect, useState } from 'react';
import { leaveApi } from '../../api/leaveApi';
import { showDay } from '../workspace/ui';

/** Says it when the chosen person is away on the day the work is due. */
export const AwayHint = ({ personId, day }) => {
  const [away, setAway] = useState(null);
  useEffect(() => {
    setAway(null);
    if (!personId || !day) return undefined;
    let isCurrent = true;
    leaveApi.getAway(personId, day.slice(0, 10), day.slice(0, 10)).then((found) => { if (isCurrent) setAway(found[0] || null); })
      // Only a hint: the task can be saved without it.
      .catch((err) => console.error('The availability could not be checked:', err));
    return () => { isCurrent = false; };
  }, [personId, day]);
  if (!away) return null;
  return <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-300">This person is away on that day ({away.startsOn === away.endsOn ? showDay(away.startsOn) : `${showDay(away.startsOn, 'd MMM')} to ${showDay(away.endsOn)}`}). Choose another day or somebody else.</p>;
};
