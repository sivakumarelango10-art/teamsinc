import React from 'react';
import { useLoaded } from '../../hooks/useLoaded';
import { SERVICES } from '../../utils/integrationCatalog';
import { Ago, Chip, Loaded, Nothing, Panel } from '../workspace/ui';

const BY = { AUTOMATION: 'through an automation', COPILOT: 'with the Copilot', SYSTEM: 'by the background work' };

/** What was done through connections and servers. The content is never written down. */
export const ActivityList = ({ load }) => {
  const list = useLoaded(load, { failure: 'The activity could not be loaded.' });
  const entries = list.data || [];
  return (
    <Loaded {...list} isEmpty={!entries.length} empty={<Nothing title="Nothing was used yet" />}>
      <Panel><ul className="divide-y divide-neutral-800">
        {entries.map((entry) => (
          <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 text-xs">
            <div className="min-w-0 flex-1 basis-56"><p className="break-words font-semibold text-neutral-100">{entry.operation}</p><p className="mt-0.5 break-words text-neutral-400">{[entry.server || SERVICES[entry.provider]?.name || 'Removed connection', entry.actor?.full_name, BY[entry.actorKind]].filter(Boolean).join(', ')}, <Ago at={entry.at} /></p>{entry.error && <p className="mt-1 break-words text-red-300">{entry.error}</p>}</div>
            <Chip tone={entry.isOk ? 'good' : 'bad'}>{entry.isOk ? 'Done' : 'Failed'}</Chip>
          </li>
        ))}
      </ul></Panel>
    </Loaded>
  );
};
