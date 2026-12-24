import React, { useCallback, useEffect, useState } from 'react';
import { ClipboardList, Plus, Trash2 } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { projectsApi } from '../../api/projectsApi';
import { recognitionApi } from '../../api/recognitionApi';
import { useLoaded } from '../../hooks/useLoaded';
import { addDays, today } from '../../utils/calendarDays';
import { showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import { ActionButton, Bar, Chip, Loaded, Nothing, Panel, Person, PRIMARY, QUIET, RecordDialog, showDay } from '../workspace/ui';

const KINDS = { PULSE: 'Short survey', RETROSPECTIVE: 'Look back', FEEDBACK: 'Feedback' };
const START = {
  PULSE: [['SCALE', 'How was your work in the last weeks?'], ['SCALE', 'Do you have what you need to do good work?'], ['TEXT', 'What would help you most right now?']],
  RETROSPECTIVE: [['TEXT', 'What went well?'], ['TEXT', 'What was difficult?'], ['TEXT', 'What do we change next time?']],
  FEEDBACK: [['TEXT', 'What do you want to tell us?']]
};
const questionsOf = (kind) => START[kind].map(([type, body]) => ({ kind: type, body, options: '' }));

export const SurveyDialog = ({ onSaved, onClose }) => {
  const [values, setValues] = useState({ title: '', introduction: '', kind: 'PULSE', isAnonymous: true, minAnswers: 5, asks: '', closesOn: addDays(today(), 7), sharesResults: true });
  const [questions, setQuestions] = useState(() => questionsOf('PULSE'));
  const [lists, setLists] = useState({ departments: [], projects: [] });
  useEffect(() => { Promise.all([departmentsApi.getDepartments(), projectsApi.getProjects()]).then(([departments, projects]) => setLists({ departments, projects })).catch((err) => showError(err, 'Departments and projects could not be loaded.')); }, []);
  const set = (field) => (event) => setValues({ ...values, [field]: event.target.value });
  const change = (index, part) => setQuestions(questions.map((question, i) => (i === index ? { ...question, ...part } : question)));
  const save = async () => {
    const [type, id] = values.asks.split(':');
    await onSaved(await recognitionApi.createSurvey({ ...values, minAnswers: values.isAnonymous ? Number(values.minAnswers) : undefined, departmentId: type === 'department' ? id : null, projectId: type === 'project' ? id : null, questions: questions.map(({ kind, body, options }) => ({ kind, body, options: kind === 'CHOICE' ? options.split('\n').map((line) => line.trim()).filter(Boolean) : [] })) }));
  };
  return (
    <FormDialog title="Ask the team" submitLabel="Start survey" failure="The survey could not be started." canSubmit={values.title.trim().length > 2 && questions.length > 0 && questions.every(({ body }) => body.trim().length > 2)} onSubmit={save} onClose={onClose}>
      <Field label="Kind"><select data-autofocus value={values.kind} onChange={(e) => { setValues({ ...values, kind: e.target.value }); setQuestions(questionsOf(e.target.value)); }} className={FIELD}>{Object.entries(KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <Field label="Title"><input required minLength={3} maxLength={200} value={values.title} onChange={set('title')} placeholder="How are we doing in December?" className={FIELD} /></Field>
      <Field label="Introduction" optional><textarea rows={2} maxLength={2000} value={values.introduction} onChange={set('introduction')} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who is asked"><select value={values.asks} onChange={set('asks')} className={FIELD}><option value="">Everybody</option><optgroup label="Department">{lists.departments.map(({ id, name }) => <option key={id} value={`department:${id}`}>{name}</option>)}</optgroup><optgroup label="Project team">{lists.projects.map(({ id, name }) => <option key={id} value={`project:${id}`}>{name}</option>)}</optgroup></select></Field>
        <Field label="Last day"><input type="date" required min={today()} max={addDays(today(), 90)} value={values.closesOn} onChange={set('closesOn')} className={FIELD} /></Field>
      </div>
      <fieldset className="space-y-3"><legend className="mb-1 text-xs font-semibold text-white">Questions</legend>
        {questions.map((question, index) => (
          <div key={index} className="space-y-2 rounded-xl border border-neutral-800 p-3">
            <div className="flex gap-2">
              <select value={question.kind} aria-label="Kind of answer" onChange={(e) => change(index, { kind: e.target.value })} className={`${FIELD} text-xs`}><option value="SCALE">A number from 1 to 5</option><option value="CHOICE">One of several choices</option><option value="TEXT">Free text</option></select>
              <button type="button" aria-label="Remove this question" className="shrink-0 p-2 text-neutral-400 hover:text-white" onClick={() => setQuestions(questions.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></button>
            </div>
            <input required maxLength={500} value={question.body} aria-label="Question" onChange={(e) => change(index, { body: e.target.value })} className={FIELD} />
            {question.kind === 'CHOICE' && <textarea required rows={3} value={question.options} aria-label="Choices, one in each line" placeholder="One choice in each line" onChange={(e) => change(index, { options: e.target.value })} className={FIELD} />}
          </div>
        ))}
        {questions.length < 15 && <button type="button" className={QUIET} onClick={() => setQuestions([...questions, { kind: 'SCALE', body: '', options: '' }])}><Plus className="h-3.5 w-3.5" /> Add a question</button>}
      </fieldset>
      <CheckField label="Anonymous" checked={values.isAnonymous} onChange={(isAnonymous) => setValues({ ...values, isAnonymous })} hint="No name and no time is stored with an answer. Results appear only after the end and only with enough answers." />
      {values.isAnonymous && <Field label="Show results only from this many answers"><input type="number" min={5} max={100} required value={values.minAnswers} onChange={set('minAnswers')} className={FIELD} /></Field>}
      <CheckField label="Share the results" checked={values.sharesResults} onChange={(sharesResults) => setValues({ ...values, sharesResults })} hint="Everybody who was asked sees them after the end." />
    </FormDialog>
  );
};

const AnonymityNote = ({ survey }) => <p className="rounded-xl border border-neutral-800 p-3 text-xs leading-relaxed text-neutral-300">{survey.isAnonymous
  ? `Anonymous: TeamSinc stores that you took part, but not which answer is yours or when it was written. Results appear after the end, and only when at least ${survey.minAnswers} people answered. Your words can still show who you are, and when everybody gives the same answer, everybody knows it.`
  : 'Not anonymous: your name is shown with your answers.'} {survey.sharesResults ? 'Everybody who was asked sees the results.' : 'Only the author of the survey, the Founder and Admins see the results.'}</p>;

const Results = ({ survey }) => {
  const { state, questions } = survey.results;
  if (state !== 'READY') return <p className="text-sm text-neutral-300">{{ OPEN: `The results appear after ${showDay(survey.closesOn)}.`, TOO_FEW: `Only ${survey.answered} of ${survey.asked} people answered. This survey needs ${survey.minAnswers}, so its results stay closed.`, PRIVATE: 'Only the author of the survey, the Founder and Admins see the results.' }[state]}</p>;
  return survey.questions.map((question) => {
    const result = questions.find(({ id }) => id === question.id);
    return (
      <section key={question.id} className="space-y-2"><h3 className="text-sm font-semibold text-white">{question.body}</h3>
        {result.count === null ? <p className="text-xs text-neutral-400">Too few people answered this question to show it.</p> : <p className="text-xs text-neutral-400">{result.count} {result.count === 1 ? 'answer' : 'answers'}{result.average !== null && result.average !== undefined && `, ${result.average} on average`}</p>}
        {result.counts?.map(([option, count]) => <div key={option} className="grid grid-cols-[minmax(0,9rem)_1fr_2rem] items-center gap-3 text-xs text-neutral-200"><span className="truncate" title={option}>{option}</span><Bar value={result.count ? Math.round((count / result.count) * 100) : 0} label={`${option}: ${count}`} /><span className="text-right tabular-nums">{count}</span></div>)}
        {result.texts?.map(({ text, author }, index) => <div key={index} className="rounded-xl border border-neutral-800 p-3 text-xs leading-relaxed text-neutral-200"><p className="whitespace-pre-wrap break-words">{text}</p>{author && <p className="mt-1.5"><Person person={author} /></p>}</div>)}
      </section>
    );
  });
};

const SurveyDetails = ({ id, onChanged, onClose }) => {
  const load = useCallback(() => recognitionApi.getSurvey(id), [id]);
  const { data: survey, error, reload } = useLoaded(load, { tables: ['surveys'], failure: 'The survey could not be opened.' });
  const [answers, setAnswers] = useState({});
  const [question, setQuestion] = useState('');
  if (survey?.id !== id) return <RecordDialog title={error ? 'Survey' : 'Loading the survey'} onClose={onClose}>{error && <p role="alert" className="text-xs text-red-300">{error}</p>}</RecordDialog>;
  const canAnswer = survey.isOpen && survey.isAsked && !survey.hasAnswered;
  const run = async (action, failure) => { try { await action(); onChanged(); } catch (err) { showError(err, failure); } setQuestion(''); };
  return (
    <>
      <RecordDialog title={survey.title} subtitle={`${KINDS[survey.kind]}, ${survey.answered} of ${survey.asked} answered, ${survey.isOpen ? `open until ${showDay(survey.closesOn)}` : 'ended'}`} onClose={onClose}
        footer={<>
          {survey.canManage && <button type="button" className={QUIET} onClick={() => setQuestion('delete')}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
          {survey.canManage && survey.isOpen && <button type="button" className={QUIET} onClick={() => setQuestion('close')}>End now</button>}
          {canAnswer && <ActionButton className={PRIMARY} disabled={!Object.values(answers).some((value) => value.trim())} failure="Your answers could not be sent." onAction={async () => { await recognitionApi.answerSurvey(id, answers); showNotice('Thank you. Your answers were sent.'); onChanged(); await reload(); }}>Send answers</ActionButton>}
        </>}>
        {survey.introduction && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{survey.introduction}</p>}
        {canAnswer ? (
          <>
            <AnonymityNote survey={survey} />
            {survey.questions.map(({ id: questionId, kind, body, options }) => {
              const set = (value) => setAnswers({ ...answers, [questionId]: value });
              if (kind === 'TEXT') return <Field key={questionId} label={body} optional><textarea rows={3} maxLength={3000} value={answers[questionId] || ''} onChange={(e) => set(e.target.value)} className={FIELD} /></Field>;
              return (
                <fieldset key={questionId}><legend className="mb-2 text-sm font-semibold text-white">{body}</legend>
                  <div className={kind === 'SCALE' ? 'flex flex-wrap items-center gap-2' : 'space-y-2'}>
                    {kind === 'SCALE' && <span className="text-xs text-neutral-400">Not at all</span>}
                    {(kind === 'SCALE' ? ['1', '2', '3', '4', '5'] : options).map((option) => <label key={option} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${answers[questionId] === option ? 'border-white text-white' : 'border-neutral-700 text-neutral-300'}`}><input type="radio" name={questionId} checked={answers[questionId] === option} onChange={() => set(option)} className="accent-white" />{option}</label>)}
                    {kind === 'SCALE' && <span className="text-xs text-neutral-400">Very much</span>}
                  </div>
                </fieldset>
              );
            })}
          </>
        ) : <>{survey.hasAnswered && survey.isOpen && <p className="text-sm text-neutral-300">You answered this survey. Thank you.</p>}<Results survey={survey} /></>}
      </RecordDialog>
      <ConfirmModal isOpen={question === 'close'} title="End this survey now?" message="Nobody can answer any more. It cannot be opened again." confirmText="End survey" onCancel={() => setQuestion('')} onConfirm={() => run(async () => { await recognitionApi.closeSurvey(id); await reload(); }, 'The survey could not be ended.')} />
      <ConfirmModal isOpen={question === 'delete'} title="Delete this survey?" message="All its answers are deleted. This cannot be undone." onCancel={() => setQuestion('')} onConfirm={() => run(async () => { await recognitionApi.removeSurvey(id); onClose(); }, 'The survey could not be deleted.')} />
    </>
  );
};

export const Surveys = ({ openId, onOpen }) => {
  const state = useLoaded(recognitionApi.getSurveys, { tables: ['surveys'], failure: 'The surveys could not be loaded.' });
  const surveys = state.data || [];
  return (
    <>
      <Loaded {...state} isEmpty={!surveys.length} empty={<Nothing icon={ClipboardList} title="No surveys yet">A short survey shows how the team is doing. Three questions are enough.</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">
          {surveys.map((survey) => (
            <li key={survey.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
              <div className="min-w-0 flex-1 basis-56"><button type="button" onClick={() => onOpen(survey.id)} className="break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{survey.title}</button>
                <p className="mt-0.5 text-neutral-400">{KINDS[survey.kind]} for {survey.department || survey.project || 'everybody'}, {survey.isOpen ? `until ${showDay(survey.closesOn)}` : 'ended'}</p></div>
              {survey.isAnonymous && <Chip>Anonymous</Chip>}
              {survey.isOpen && survey.isAsked && <Chip tone={survey.hasAnswered ? 'good' : 'warn'}>{survey.hasAnswered ? 'Answered' : 'Waiting for you'}</Chip>}
            </li>
          ))}
        </ul></Panel>
      </Loaded>
      {openId && <SurveyDetails key={openId} id={openId} onChanged={state.reload} onClose={() => onOpen('')} />}
    </>
  );
};
