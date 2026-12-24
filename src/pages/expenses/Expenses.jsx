import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { expensesApi } from '../../api/expensesApi';
import { ExpenseDialog } from '../../components/expenses/ExpenseForms';
import { ExpenseList, Payable } from '../../components/expenses/ExpenseLists';
import { ExpenseReport } from '../../components/expenses/ExpenseReport';
import { ExpenseRules } from '../../components/expenses/ExpenseRules';
import { ExpenseView } from '../../components/expenses/ExpenseView';
import { Loaded, Page, PRIMARY, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';

const Expenses = () => {
  const { isFounder } = useAuth();
  const [params, setParams] = useSearchParams();
  const [isNew, setIsNew] = useState(false);
  // Counts the changes made here, so the lists load again even when Realtime is not connected.
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((prev) => prev + 1);
  const settings = useLoaded(expensesApi.getSettings, { failure: 'The expenses could not be loaded.' });
  const { scopes = [], canManage = false } = settings.data || {};
  const tabs = [['mine', 'My expenses'], ...(scopes.length ? [['team', 'Of others']] : []), ...(canManage ? [['payable', 'To pay back']] : []), ['report', 'Reports'], ...(canManage ? [['rules', 'Rules and budgets']] : [])];
  const wanted = params.get('tab');
  const tab = tabs.some(([key]) => key === wanted) ? wanted : 'mine';
  const openId = params.get('expense');
  const go = (changes) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    return next;
  });
  // Other pages open the form with ?new=1. The address is cleaned at once, so a reload does not open it again.
  useEffect(() => {
    if (!params.get('new')) return;
    setIsNew(true);
    setParams((prev) => { const next = new URLSearchParams(prev); next.delete('new'); return next; }, { replace: true });
  }, [params, setParams]);
  const add = <button type="button" className={PRIMARY} disabled={!settings.data} onClick={() => setIsNew(true)}><Plus className="h-4 w-4" /> New expense</button>;
  const open = (id) => go({ expense: id });

  return (
    <Page title="Expenses" description="Write down what you paid for the work, and follow it until the money is back." actions={add}>
      <Tabs label="Expenses" value={tab} onChange={(key) => go({ tab: key === 'mine' ? '' : key })} tabs={tabs} />
      <Loaded {...settings} isEmpty={!settings.data} empty={null}>
        {(tab === 'mine' || tab === 'team') && <ExpenseList key={tab} version={version} view={tab} onOpen={open} action={add} />}
        {tab === 'payable' && <Payable version={version} onOpen={open} />}
        {tab === 'report' && settings.data && <ExpenseReport version={version} settings={settings.data} onShowBudgets={() => go({ tab: 'rules' })} />}
        {tab === 'rules' && settings.data && <ExpenseRules settings={settings.data} isFounder={isFounder} reload={settings.reload} />}
      </Loaded>
      {openId && <ExpenseView key={openId} id={openId} settings={settings.data} onChanged={changed} onOpen={open} onClose={() => go({ expense: null })} />}
      {isNew && settings.data && <ExpenseDialog settings={settings.data} onSaved={({ id }) => { settings.reload(); changed(); go({ tab: '', expense: id }); }} onClose={() => setIsNew(false)} />}
    </Page>
  );
};

export default Expenses;
