import React from 'react';
import { knowledgeApi } from '../../api/knowledgeApi';
import { useLoaded } from '../../hooks/useLoaded';
import { Ago, Figures, Heading, Loaded, RecordDialog } from '../workspace/ui';

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const Rows = ({ title, items, empty, children }) => (
  <section className="space-y-2">
    <Heading>{title}</Heading>
    {items.length ? <ul className="divide-y divide-neutral-800 text-xs text-neutral-300">{items.map((item, index) => <li key={item.id || item.words || index} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">{children(item)}</li>)}</ul> : <p className="text-xs text-neutral-400">{empty}</p>}
  </section>
);

/** What is read and searched, and what needs work. */
export const Insights = ({ onOpen, onClose }) => {
  const state = useLoaded(knowledgeApi.getInsights, { failure: 'The figures could not be loaded.' });
  const { data } = state;
  const Title = ({ article }) => <button type="button" onClick={() => onOpen(article.id)} className="text-left font-semibold text-white hover:underline">{article.title}</button>;
  return (
    <RecordDialog wide title="How the knowledge base is used" subtitle={`The last ${data?.days || 90} days, for the articles you can read. Readers and searches are counted without names.`} onClose={onClose}>
      <Loaded {...state} isEmpty={!data} empty={null}>
        {data && (
          <>
            <Figures items={[['Articles', data.total], ['To check again', data.outdated], ['Without an owner', data.withoutOwner.length], ['Look the same', plural(data.duplicates.length, 'pair')]]} />
            <Rows title="Articles that look the same" items={data.duplicates} empty="No two articles are about the same thing.">
              {({ articles: [first, second] }) => <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><Title article={first} /><span className="text-neutral-400">in {first.spaceName}, and</span><Title article={second} /><span className="text-neutral-400">in {second.spaceName}</span></span>}
            </Rows>
            <div className="grid gap-5 sm:grid-cols-2">
              <Rows title="Most read" items={data.mostRead} empty="Nobody has read an article yet.">{(article) => <><Title article={article} /><span className="tabular-nums text-neutral-400">{plural(article.readers, 'reader')}</span></>}</Rows>
              <Rows title="Published for a month and not read" items={data.unread} empty="Every older article has readers.">{(article) => <><Title article={article} /><span className="text-neutral-400"><Ago at={article.publishedAt} /></span></>}</Rows>
              {data.searches && <Rows title="Searched and not found" items={data.searches.withoutResult} empty="Every search found something.">{({ words, withoutResult }) => <><span className="break-words text-white">{words}</span><span className="tabular-nums text-neutral-400">{plural(withoutResult, 'time')}</span></>}</Rows>}
              {data.searches && <Rows title="Searched most" items={data.searches.frequent} empty="Nobody has searched yet.">{({ words, times }) => <><span className="break-words text-white">{words}</span><span className="tabular-nums text-neutral-400">{plural(times, 'time')}</span></>}</Rows>}
            </div>
            {data.withoutOwner.length > 0 && <Rows title="Nobody looks after these" items={data.withoutOwner}>{(article) => <><Title article={article} /><span className="text-neutral-400">{article.spaceName}</span></>}</Rows>}
          </>
        )}
      </Loaded>
    </RecordDialog>
  );
};
