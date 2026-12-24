import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ListChecks } from 'lucide-react';
import { insightsApi } from '../../api/insightsApi';
import { ActionButton, Panel, showTime } from '../workspace/ui';

/** Sentences of the AI, each with the records it is based on. The server leaves out what the records do not support. */
export const Briefing = () => {
  const [briefing, setBriefing] = useState(null);
  const write = async () => setBriefing(await insightsApi.writeBriefing());
  return (
    <Panel title="Briefing for today" actions={<ActionButton onAction={write} failure="The briefing could not be written."><ListChecks className="h-4 w-4" aria-hidden="true" /> {briefing ? 'Write it again' : 'Write the briefing'}</ActionButton>}>
      <div aria-live="polite">
        {!briefing && <p className="px-4 py-3.5 text-xs leading-relaxed text-neutral-400">The AI sums up the records below in a few sentences and names the source of each one. It takes a few seconds.</p>}
        {briefing && (
          <>
            <div className="grid gap-x-8 gap-y-5 p-4 md:grid-cols-2">
              {briefing.sections.map(({ key, title, items }) => (
                <section key={key}>
                  <h3 className="text-xs font-bold text-white">{title}</h3>
                  <ul className="mt-2 space-y-2.5">
                    {items.map(({ text, sources }) => (
                      <li key={text} className="text-xs leading-relaxed text-neutral-200">
                        {text}
                        <ul aria-label="Sources" className="mt-1 space-y-0.5">
                          {sources.map((source) => <li key={source.id} className="text-[11px] text-neutral-400"><Link to={source.link} className="underline decoration-neutral-600 underline-offset-2 hover:text-white">{source.text}</Link>{source.at && `, ${showTime(source.at)}`}</li>)}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            <p className="border-t border-neutral-800 px-4 py-3 text-[11px] text-neutral-400">
              From the records of {showTime(briefing.at)}, written by {briefing.model || 'the AI'}. {briefing.dropped > 0 && `${briefing.dropped === 1 ? 'One sentence was' : `${briefing.dropped} sentences were`} left out, because the records do not support ${briefing.dropped === 1 ? 'it' : 'them'}. `}Open the source before you decide.
            </p>
          </>
        )}
      </div>
    </Panel>
  );
};
