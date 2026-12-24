/**
 * What the Copilot can look up and do around the organization: joining and leaving, clients, skills and learning, expenses
 * and the overview of the leadership. It calls the services of the pages, so a person finds and may do the same here as there.
 */
import { EXPENSE_STATUSES } from '../../src/utils/expenses.js';
import { LEVELS, levelName, STEP_KINDS } from '../../src/utils/skills.js';
import { factsOf } from '../utils/briefing.js';
import { query } from '../db.js';
import { addNote, clientLink, getClient, getOverview } from './clientService.js';
import { byName, departmentNamed, details, findProject, page, personNamed, say, today } from './copilotFinders.js';
import { day, input, isEmpty, MANAGERS, oneOf, optional, required, text, toolError } from './copilotInput.js';
import { saysADay } from './copilotNames.js';
import { expenseLink, getExpenseReport, getExpenseSettings, listExpenses, saveExpense } from './expenseService.js';
import { getInsights } from './insightService.js';
import { getLearning, getPath, pathLink, savePath } from './learningService.js';
import { getJourney, listJourneys, listTemplates, saveTemplate } from './lifecycleService.js';
import { getDirectory, getSkillProfile, getTeamSkills, listTeams, skillLink } from './skillService.js';

const MAX_ROWS = 25;
const LEADERS = ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'];
const limited = (rows) => ({ shown: Math.min(rows.length, MAX_ROWS), hasMore: rows.length > MAX_ROWS, items: rows.slice(0, MAX_ROWS) });
const cut = (value, length = 400) => (value && value.length > length ? `${value.slice(0, length)}…` : value || '');
const nameOf = (person) => person?.full_name || null;
const by = ({ user }) => ({ ...user, actorKind: 'COPILOT' });
const number = (description) => ({ type: 'number', description });
const journeyLink = (id) => `/lifecycle?journey=${id}`;
const has = (value, words) => !words || String(value || '').toLowerCase().includes(String(words).trim().toLowerCase());
const showExpense = ({ id, reference, title, person, category, amount, currency, spentOn, status, needsChanges, project, department, reimbursedOn }) => ({
  reference, title, person: nameOf(person), category: category.name, amount, currency, day: spentOn, status: needsChanges ? 'Changes needed' : EXPENSE_STATUSES[status][0], project: project?.name, department: department?.name, paidBackOn: reimbursedOn, link: expenseLink(id)
});

export const ORGANIZATION_TOOLS = [
  // ─── Joining and leaving ──────────────────────────────────────────────────
  {
    name: 'find_journeys', label: 'Joining and leaving', area: 'lifecycle',
    description: 'Who joins or leaves, from when, and how far their checklist is. Only what this person may see: their own, their department, or all for the Founder and Admins.',
    parameters: input({ kind: text('Both when left out', ['ONBOARDING', 'OFFBOARDING']), person: text('Part of the name') }),
    run: async (wanted, { user }) => limited((await listJourneys(user, { kind: wanted.kind })).filter(({ fullName }) => has(fullName, wanted.person)).map(({ id, kind, status, fullName, department, day: date, mentor, progress }) => ({
      journeyId: id, kind: kind === 'ONBOARDING' ? 'joins' : 'leaves', person: fullName, state: say(status), department: department?.name, day: date, mentor: nameOf(mentor), stepsDone: progress.done, steps: progress.total, link: journeyLink(id)
    })))
  },
  {
    name: 'get_journey', label: 'Checklist of a person', area: 'lifecycle',
    description: 'The checklist of somebody who joins or leaves: each step, who does it, until when and whether it is done. When somebody leaves, also the work that still has to be handed over. Needs the id from find_journeys.',
    parameters: input({ journeyId: text('Id from find_journeys') }, ['journeyId']),
    async run({ journeyId }, { user }) {
      const { kind, status, fullName, day: date, mentor, manager, department, items, progress, work, id } = await getJourney(user, journeyId);
      return {
        person: fullName, kind: kind === 'ONBOARDING' ? 'joins' : 'leaves', state: say(status), day: date, department: department?.name, mentor: nameOf(mentor), manager: nameOf(manager), progress,
        steps: items.map(({ title, doer, dueOn, state }) => ({ title, doneBy: say(doer), due: dueOn, state: say(state) })),
        ...(work && { workToHandOver: Object.fromEntries(Object.entries(work).filter(([, rows]) => rows.length).map(([name, rows]) => [name, rows.slice(0, 15).map(({ title }) => title)])) }), link: journeyLink(id)
      };
    }
  },
  {
    name: 'get_checklists', label: 'Checklists for joining and leaving', area: 'lifecycle', roles: MANAGERS,
    description: 'The checklists that new members and people who leave get, for everybody and for each department.',
    parameters: input(),
    run: async (_, { user }) => limited((await listTemplates(user)).map(({ kind, name, department, items }) => ({ kind, name, department: department?.name || 'Everybody', steps: items.map(({ title, doer, days }) => ({ title, doneBy: say(doer), days })) })))
  },

  // ─── Clients ──────────────────────────────────────────────────────────────
  {
    name: 'find_clients', label: 'Clients', area: 'clients',
    description: 'Clients this person looks after (all for the Founder and Admins), their open deals, follow-ups that are due and open requests of clients.',
    parameters: input({ name: text('Part of the name of a client. All when left out') }),
    async run(wanted, { user }) {
      const { clients, deals, followUps, requests } = await getOverview(user);
      const mine = clients.filter(({ name }) => has(name, wanted.name));
      const ids = new Set(mine.map(({ id }) => id));
      const of = (rows) => rows.filter(({ clientId }) => ids.has(clientId)).slice(0, MAX_ROWS);
      return {
        ...limited(mine.map(({ id, name, status, industry, owner, lastContactAt, openDeals }) => ({ clientId: id, name, status: say(status), industry, owner: nameOf(owner), lastContactAt, openDeals, link: clientLink(id) }))),
        deals: of(deals).map(({ clientName, title, stage, value, currency, closeOn }) => ({ client: clientName, title, stage: say(stage), value, currency, expectedClose: closeOn })),
        followUps: of(followUps).map(({ clientName, body, followUpOn, followUpBy }) => ({ client: clientName, about: cut(body, 200), due: followUpOn, by: nameOf(followUpBy) })),
        requests: of(requests).map(({ clientName, title, status, createdAt }) => ({ client: clientName, title, status: say(status), since: createdAt }))
      };
    }
  },
  {
    name: 'get_client', label: 'Client', area: 'clients',
    description: 'One client for a summary: notes of the last conversations, deals, projects, requests and follow-ups. Needs the id from find_clients.',
    parameters: input({ clientId: text('Id from find_clients') }, ['clientId']),
    async run({ clientId }, { user }) {
      const client = await getClient(user, clientId);
      return {
        name: client.name, status: say(client.status), industry: client.industry, about: cut(client.notes), owner: nameOf(client.owner), team: client.team.map(nameOf), contacts: client.contacts.map(({ fullName, position }) => ({ name: fullName, position })),
        deals: client.deals.slice(0, MAX_ROWS).map(({ title, stage, value, currency, closeOn, lostReason }) => ({ title, stage: say(stage), value, currency, expectedClose: closeOn, lostReason })),
        conversations: client.entries.slice(0, 15).map(({ kind, body, happenedAt, contactName, author, followUpOn, followedUpAt }) => ({ kind: say(kind), at: happenedAt, with: contactName, by: nameOf(author), text: cut(body), ...(followUpOn && { followUp: followUpOn, isFollowedUp: Boolean(followedUpAt) }) })),
        projects: client.projects.map(({ name, status, isShared }) => ({ name, status: say(status), isShared })), requests: client.requests.slice(0, MAX_ROWS).map(({ title, status, createdAt }) => ({ title, status: say(status), since: createdAt })),
        note: 'Internal notes. Contact details are on the page.', link: clientLink(clientId)
      };
    }
  },

  // ─── Skills and learning ──────────────────────────────────────────────────
  {
    name: 'find_people_by_skill', label: 'Who knows what', area: 'learning', isNames: true,
    description: 'Who has a skill and at which level (1 basics, 2 independent, 3 advanced, 4 expert). Without a skill it lists the skills that are recorded.',
    parameters: input({ skill: text('Name of the skill, such as Spring Boot') }),
    async run(wanted, { user }) {
      const { skills } = await getDirectory(user);
      if (isEmpty(wanted.skill)) return { skills: skills.slice(0, 150).map(({ name, people }) => ({ name, people: people.length })), note: 'Only what people or managers wrote down.' };
      const found = skills.filter(({ name }) => has(name, wanted.skill));
      if (!found.length) return { skills: [], note: `Nobody wrote down "${wanted.skill}". That does not mean that nobody knows it.` };
      return { skills: found.slice(0, 10).map(({ name, people }) => ({ name, people: people.slice(0, MAX_ROWS).map(({ person, level, verifiedAt }) => ({ name: nameOf(person), level: levelName(level), isConfirmed: Boolean(verifiedAt) })) })) };
    }
  },
  {
    name: 'get_skill_gaps', label: 'Skills a team needs', area: 'learning', isNames: true,
    description: 'Which skills a department or project needs, who in it has them, what is missing, who else could help, and learning paths for it. Needs were written down by the lead of the team.',
    parameters: input({ team: text('Part of the name of the department or project. Lists the teams when left out') }),
    async run(wanted, { user }) {
      const teams = await listTeams(user);
      if (isEmpty(wanted.team)) return { teams: teams.map(({ type, name }) => ({ kind: type, name })) };
      const team = byName(teams, wanted.team, 'team that this person can see');
      const { gaps, people, withoutSkills } = await getTeamSkills(user, team.type, team.id);
      const names = (rows) => rows.map(({ person, level }) => ({ name: nameOf(person), level: levelName(level) }));
      return {
        team: team.name, people, withoutRecordedSkills: withoutSkills.map(nameOf),
        needs: gaps.map(({ name, level, people: wantedPeople, missing, have, near, helpers, paths }) => ({ skill: name, level: levelName(level), needed: wantedPeople, missing, have: names(have), couldGrow: names(near), outsideTheTeam: names(helpers), learningPaths: paths.map(({ id, title }) => ({ title, link: pathLink(id) })) })),
        note: gaps.length ? 'Only recorded skills count. Do not judge people by it.' : 'Nobody has written down what this team needs yet, so nothing can be missing.', link: `/skills?tab=teams&team=${team.type}:${team.id}`
      };
    }
  },
  {
    name: 'get_skills_of_person', label: 'Skills and certificates', area: 'learning',
    description: 'Skills of one person, and their certificates when this person may see them (their own, or of people they lead). Without a person it is the person who asks.',
    parameters: input({ person: text('Part of the name') }),
    async run(wanted, context) {
      const person = await personNamed(wanted.person, context);
      const { isMe, canAssess, skills, certificates, person: who } = await getSkillProfile(context.user, person?.id);
      return {
        person: nameOf(who), skills: skills.map(({ name, level, verifiedAt }) => ({ name, level: levelName(level), isConfirmed: Boolean(verifiedAt) })),
        certificates: isMe || canAssess ? certificates.map(({ title, issuer, issuedOn, expiresOn, isExpired }) => ({ title, issuer, issuedOn, expiresOn, isExpired })) : 'Only the person, their manager, the Founder and Admins see certificates.', link: skillLink(person?.id)
      };
    }
  },
  {
    name: 'get_learning', label: 'Learning paths', area: 'learning',
    description: 'Learning paths that exist, and how far this person is with theirs. With pathId also the steps of one path. Look here before you suggest a new path.',
    parameters: input({ pathId: text('Id of one path'), about: text('A word in the title or goal') }),
    async run(wanted, { user }) {
      if (!isEmpty(wanted.pathId)) {
        const { id, title, objective, skillName, steps } = await getPath(user, wanted.pathId);
        return { title, objective: cut(objective), skill: skillName, steps: steps.map(({ kind, title: name, hours, isOptional }) => ({ kind: STEP_KINDS[kind], title: name, hours, isOptional })), link: pathLink(id) };
      }
      const { paths, mine } = await getLearning(user);
      return {
        mine: mine.map(({ title, dueOn, completedAt, progress }) => ({ title, due: dueOn, isDone: Boolean(completedAt), percent: progress?.percent })),
        ...limited(paths.filter(({ title, objective }) => has(`${title} ${objective}`, wanted.about)).map(({ id, title, objective, steps, hours, isShared }) => ({ pathId: id, title, goal: cut(objective, 200), steps, hours, isShared, link: pathLink(id) })))
      };
    }
  },

  // ─── Expenses ─────────────────────────────────────────────────────────────
  {
    name: 'find_expenses', label: 'Expenses', area: 'expenses',
    description: 'Expenses with their status: "mine" are those of the person who asks, "team" those of others they may see, "payable" what still has to be paid back (Founder and Admins).',
    parameters: input({ whose: text('mine when left out', ['mine', 'team', 'payable']), status: text('Only one status', Object.keys(EXPENSE_STATUSES)), search: text('Words in the title, person or project') }),
    run: async (wanted, { user }) => limited((await listExpenses(user, { view: wanted.whose || 'mine', status: wanted.status, search: wanted.search, limit: MAX_ROWS + 1 })).map(showExpense))
  },
  {
    name: 'get_expense_summary', label: 'Summary of expenses', area: 'expenses',
    description: 'Sums of expenses in a period for each currency, category and project. Of the person who asks, or of a department, a project or the whole workspace when they lead it. Also lists the categories with their limits.',
    parameters: input({ from: text('First day, YYYY-MM-DD'), to: text('Last day, YYYY-MM-DD. Today when left out'), of: text('"me" when left out, "all" for the whole workspace, or the name of a department or project they lead') }, ['from']),
    async run(wanted, { user, timeZone }) {
      const { scopes, categories } = await getExpenseSettings(user);
      const scope = isEmpty(wanted.of) || wanted.of === 'me' ? { key: 'mine', name: 'Your own expenses' } : wanted.of === 'all' ? scopes.find(({ key }) => key === 'all') : byName(scopes, wanted.of, 'report that this person may see');
      if (!scope) throw toolError('Only the Founder and Admins see the expenses of the whole workspace.');
      const { expenses, isCut } = await getExpenseReport(user, { from: day(wanted.from, 'from'), to: day(wanted.to, 'to') || today(timeZone), scope: scope.key });
      const sums = new Map();
      for (const { currency, category, project, status, amount } of expenses) {
        for (const [group, name] of [['status', EXPENSE_STATUSES[status][0]], ['category', category.name], ['project', project?.name || 'No project']]) {
          const key = JSON.stringify([currency, group, name]);
          sums.set(key, { amount: (sums.get(key)?.amount || 0) + amount, count: (sums.get(key)?.count || 0) + 1 });
        }
      }
      return {
        of: scope.name, expenses: expenses.length, isCut, sums: [...sums].map(([key, { amount, count }]) => { const [currency, group, name] = JSON.parse(key); return { currency, group, name, amount: Math.round(amount * 100) / 100, count }; }),
        categories: categories.filter(({ isActive }) => isActive).map(({ name, needsReceipt, maxAmount, currency }) => ({ name, needsReceipt, limit: maxAmount ? `${maxAmount} ${currency}` : 'none' })), note: 'Without drafts and cancelled ones. Never add different currencies.', link: '/expenses?tab=report'
      };
    }
  },

  // ─── Leadership ───────────────────────────────────────────────────────────
  {
    name: 'get_organization_briefing', label: 'Leadership overview', area: 'overview', roles: LEADERS,
    description: 'Facts for a briefing about the whole organization: what changed since yesterday, risks, overdue work, decisions that wait, projects and incidents. Use only these facts, keep their numbers, link each statement to its source as a Markdown link, and say from when the records are.',
    parameters: input(),
    async run(_, { user }) {
      const insights = await getInsights(user);
      return { readAt: insights.at, facts: factsOf(insights).map(({ area, text: fact, link, at }) => ({ about: area, fact, link, ...(at && { at }) })), notVisible: insights.approvals ? undefined : 'Approvals, automations and expenses are not shown to advisors.', page: '/insights' };
    }
  }
];

const STEP = { type: 'object', properties: { title: text('What has to be done'), detail: text('How, when the person said it'), doer: text('Who does it: the PERSON who joins or leaves, their MENTOR (only for joining), the MANAGER of the department, or an ADMIN', ['PERSON', 'MENTOR', 'MANAGER', 'ADMIN']), days: number('For joining: days after the first day. For leaving: days before the last day') }, required: ['title', 'doer'] };

export const ORGANIZATION_ACTIONS = [
  {
    name: 'add_checklist_steps', title: 'Steps of a checklist', label: 'Adding steps to the checklist', area: 'lifecycle', roles: MANAGERS,
    description: 'Adds steps to the checklist that new members (ONBOARDING) or people who leave (OFFBOARDING) of a department get. Look at get_checklists first and add only what is missing. It does not invite anybody and does not end an account.',
    parameters: input({ kind: text('For joining or leaving', ['ONBOARDING', 'OFFBOARDING']), department: text('Name of the department'), steps: { type: 'array', items: STEP, description: 'The new steps' } }, ['kind', 'department', 'steps']),
    async prepare(wanted, context) {
      const kind = oneOf(required(wanted.kind, 'kind', 20), ['ONBOARDING', 'OFFBOARDING'], 'kind');
      const department = await departmentNamed(required(wanted.department, 'department', 120), context);
      const templates = await listTemplates(context.user);
      const own = templates.find((template) => template.kind === kind && template.department?.id === department.id);
      // A department without its own list has used the one of everybody, so the new one starts from that.
      const base = own || templates.find((template) => template.kind === kind && !template.department);
      const known = new Set((base?.items || []).map(({ title }) => title.toLowerCase()));
      const steps = (Array.isArray(wanted.steps) ? wanted.steps : []).filter((step) => step?.title).map(({ title, detail, doer, days }) => ({ kind: 'STEP', title: String(title).trim(), detail: detail || '', doer, days: days ?? 0 }));
      const fresh = steps.filter(({ title }) => !known.has(title.toLowerCase()));
      if (!fresh.length) throw toolError(steps.length ? 'All of these steps are on the list already.' : 'Which steps? Give at least one with a title and who does it.');
      const values = { kind, departmentId: department.id, name: own?.name || `${department.name}: ${kind === 'ONBOARDING' ? 'joining' : 'leaving'}`, welcome: base?.welcome || '', items: [...(base?.items || []), ...fresh] };
      return {
        key: [kind, department.id, ...fresh.map(({ title }) => title.toLowerCase())], sendsText: true, asServer: true, confirm: `Everybody who ${kind === 'ONBOARDING' ? 'joins' : 'leaves'} ${department.name} from now on gets these steps.`,
        card: { title: values.name, details: details([...fresh.map(({ title, doer, days }) => [title, `${say(doer)}, ${days} ${days === 1 ? 'day' : 'days'} ${kind === 'ONBOARDING' ? 'after the first day' : 'before the last day'}`]), ['Steps so far', String(base?.items.length || 0)]]) },
        async run() {
          const saved = (await saveTemplate(by(context), own?.id || null, values)).find((template) => template.kind === kind && template.department?.id === department.id);
          return { type: 'journey_template', id: saved.id, link: page('/lifecycle?tab=checklists', 'Open checklists') };
        }
      };
    }
  },
  {
    name: 'add_client_note', title: 'Note about a client', label: 'Writing it down', area: 'clients',
    description: 'Writes down what happened with a client, or sets a follow-up for a day. The client never sees it and nothing is sent to them. Needs the id from find_clients.',
    parameters: input({ clientId: text('Id from find_clients'), text: text('What happened or what has to be done, only what the person said'), kind: text('NOTE when left out', ['NOTE', 'CALL', 'EMAIL', 'MEETING']), followUpOn: text('Day of the follow-up, YYYY-MM-DD'), followUpBy: text('Name of the person who follows up. The person who asks when left out') }, ['clientId', 'text']),
    async prepare(wanted, context) {
      const client = await getClient(context.user, wanted.clientId);
      const [body, followUpOn] = [required(wanted.text, 'text', 8000), day(wanted.followUpOn, 'followUpOn')];
      if (followUpOn && followUpOn < today(context.timeZone)) throw toolError('The follow-up is in the past.');
      const person = followUpOn ? await personNamed(wanted.followUpBy, context) : null;
      return {
        key: [client.id, body.toLowerCase(), followUpOn], about: [{ id: client.id, name: client.name }], sendsText: true, asServer: true,
        confirm: [followUpOn && !saysADay(context.said) && `You did not say a day. ${followUpOn} is a suggestion.`, person && person.id !== context.user.id && `${person.name} gets this follow-up.`].filter(Boolean).join(' ') || null,
        card: { title: client.name, text: body, details: details([['Kind', say(oneOf(wanted.kind, ['NOTE', 'CALL', 'EMAIL', 'MEETING'], 'kind') || 'NOTE')], ['Follow up on', followUpOn], ['By', followUpOn && (person?.name || 'You')]]) },
        async run() { await addNote(by(context), client.id, { body, kind: wanted.kind, followUpOn, followUpBy: person?.id }); return { type: 'client', id: client.id, link: page(clientLink(client.id), 'Open client') }; }
      };
    }
  },
  {
    name: 'draft_learning_path', title: 'Learning path', label: 'Saving the learning path', area: 'learning',
    description: 'Saves a learning path that only this person sees until they share it on the page. Look at get_learning and the knowledge base first. Order the steps from easy to hard. Give no web addresses, because you cannot check them.',
    parameters: input({
      title: text('Short title'), goal: text('What the person can do afterwards'), skill: text('Name of the skill, when it is recorded'), level: { type: 'integer', minimum: 1, maximum: 4, description: `Level at the end: ${LEVELS.map(([value, name]) => `${value} ${name}`).join(', ')}` },
      steps: { type: 'array', items: { type: 'object', properties: { kind: text('Kind of step', ['COURSE', 'TRAINING', 'LINK', 'PRACTICE']), title: text('What to learn or build'), description: text('What it is about'), hours: number('About how many hours') }, required: ['kind', 'title'] }, description: 'At most 20 steps' }
    }, ['title', 'goal', 'steps']),
    async prepare(wanted, context) {
      const title = required(wanted.title, 'title', 150);
      if (!Array.isArray(wanted.steps) || !wanted.steps.length || wanted.steps.length > 20) throw toolError('A learning path needs 1 to 20 steps.');
      const { rows: skills } = await query('SELECT id, name FROM public.skills ORDER BY name');
      const skill = isEmpty(wanted.skill) ? null : skills.find(({ name }) => name.toLowerCase() === String(wanted.skill).trim().toLowerCase());
      const values = { title, objective: optional(wanted.goal, 'goal', 2000) || '', skillId: skill?.id, level: skill ? wanted.level : null, isShared: false, steps: wanted.steps.map((step) => ({ kind: step?.kind, title: step?.title, description: step?.description, hours: step?.hours })) };
      return {
        key: [title.toLowerCase()], asServer: true,
        card: { title, text: values.objective, details: details([['Skill', skill?.name], ...values.steps.map((step, index) => [`Step ${index + 1}`, [step.title, step.hours && `about ${step.hours} hours`].filter(Boolean).join(', ')]), ['Visible for', 'Only you']]) },
        async run() { const id = await savePath(by(context), null, values); return { type: 'learning_path', id, link: page(pathLink(id), 'Open learning path') }; }
      };
    }
  },
  {
    name: 'draft_expense', title: 'Draft of an expense', label: 'Saving the draft', area: 'expenses',
    description: 'Writes down an expense of the person who asks as a draft that nobody else sees. The person adds the receipt and sends it on the page. Never guess the amount, the currency or the day.',
    parameters: input({ title: text('What was paid for'), amount: number('The amount'), currency: text('Three letters, such as INR'), day: text('When it was paid, YYYY-MM-DD'), category: text('Name of the category, from get_expense_summary'), purpose: text('Why it was needed for the work, only what the person said'), projectId: text('Id of the project, from find_projects'), paidBy: text('PERSON is their own money, which is the usual case', ['PERSON', 'COMPANY']) }, ['title', 'amount', 'currency', 'day', 'category']),
    async prepare(wanted, context) {
      const { categories } = await getExpenseSettings(context.user);
      const category = byName(categories.filter(({ isActive }) => isActive), required(wanted.category, 'category', 100), 'category of expenses');
      const [spentOn, project] = [day(required(wanted.day, 'day', 10), 'day'), await findProject(wanted.projectId, context)];
      const values = { title: required(wanted.title, 'title', 160), amount: wanted.amount, currency: required(wanted.currency, 'currency', 3).toUpperCase(), spentOn, categoryId: category.id, purpose: optional(wanted.purpose, 'purpose', 1000) || '', projectId: project?.id, paidBy: wanted.paidBy || 'PERSON' };
      if (!(Number(values.amount) > 0)) throw toolError('Ask the person for the amount.');
      // "450" is the amount here and not a day.
      const words = context.said.filter((word) => !/^\d+$/.test(word) || !String(values.amount).includes(word));
      return {
        key: [values.title.toLowerCase(), values.amount, values.currency, spentOn], about: [project].filter(Boolean), asServer: true, confirm: saysADay(words) ? null : `You did not say when you paid. ${spentOn} is a suggestion.`,
        card: { title: values.title, text: values.purpose, details: details([['Amount', `${values.amount} ${values.currency}`], ['Category', category.name], ['Paid on', spentOn], ['Project', project?.name], ['State', category.needsReceipt ? 'Draft. Add the receipt before you send it' : 'Draft, only you see it']]) },
        async run() { const saved = await saveExpense(by(context), null, values); return { type: 'expense', id: saved.id, link: page(expenseLink(saved.id), 'Open draft') }; }
      };
    }
  }
];
