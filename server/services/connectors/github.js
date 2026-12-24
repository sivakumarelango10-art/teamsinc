/** What TeamSinc does with GitHub, in the name of the person who connected it. */
import { isRepository } from '../../../src/utils/integrationCatalog.js';
import { readText } from '../../utils/fields.js';
import { httpError } from '../../utils/httpError.js';

const API = 'https://api.github.com';
const readRepository = (value) => { if (!isRepository(value)) throw httpError(400, 'Choose a repository in the form owner/name.'); return value; };
const firstLine = (text) => String(text || '').split('\n')[0].slice(0, 200);
const toRun = (run) => ({ id: run.id, name: run.name, title: run.display_title, branch: run.head_branch, commit: run.head_sha?.slice(0, 7), status: run.status, result: run.conclusion, by: run.actor?.login, at: run.created_at, link: run.html_url });
const toIssue = ({ number, title, state, html_url: link, user, created_at: at, labels = [] }) => ({ number, title, state, link, by: user?.login, at, labels: labels.map((label) => label.name || label) });

export const github = {
  repositories: { right: 'read', label: 'Looked at repositories', run: async ({ api }) => (await api.get(`${API}/user/repos?per_page=100&sort=pushed`, { maxBytes: 4_000_000 })).map((repo) => ({ name: repo.full_name, description: repo.description || '', isPrivate: repo.private, pushedAt: repo.pushed_at, link: repo.html_url })) },
  issues: { right: 'read', label: 'Searched issues', async run({ api, input }) {
    // Words like repo:other/name in the search would look somewhere else.
    const text = readText(input.query, 'The search', { max: 200 }).replace(/\b(repo|org|user):\S*/gi, '').trim();
    const { items = [] } = await api.get(`${API}/search/issues?${new URLSearchParams({ q: `repo:${readRepository(input.repo)} is:issue ${text}`.trim(), per_page: 25 })}`);
    return items.map(toIssue);
  } },
  createIssue: { right: 'write', label: 'Created an issue', isOutside: true, async run({ api, input }) {
    return toIssue(await api.post(`${API}/repos/${readRepository(input.repo)}/issues`, { title: readText(input.title, 'The title', { max: 250, required: true }), body: readText(input.text, 'The text', { max: 60_000 }) }));
  } },
  commits: { right: 'read', label: 'Looked at commits', async run({ api, input }) {
    const repo = readRepository(input.repo);
    const list = await api.get(`${API}/repos/${repo}/commits?per_page=10`, { maxBytes: 4_000_000 });
    const checks = list[0] ? await api.get(`${API}/repos/${repo}/commits/${list[0].sha}/check-runs?per_page=50`, { maxBytes: 4_000_000 }) : { check_runs: [] };
    const results = checks.check_runs.map(({ status, conclusion }) => (status === 'completed' ? conclusion : 'running'));
    const state = !results.length ? '' : results.some((one) => ['failure', 'timed_out', 'cancelled', 'action_required'].includes(one)) ? 'failure' : results.includes('running') ? 'running' : 'success';
    return list.map(({ sha, commit, html_url: link }, index) => ({ id: sha.slice(0, 7), title: firstLine(commit.message), by: commit.author?.name, at: commit.author?.date, link, ...(!index && { checks: state }) }));
  } },
  deployments: { right: 'read', label: 'Looked at deployments', async run({ api, input }) {
    const repo = readRepository(input.repo);
    const list = await api.get(`${API}/repos/${repo}/deployments?per_page=5`);
    return Promise.all(list.map(async ({ id, environment, sha, created_at: at }) => {
      const [status] = await api.get(`${API}/repos/${repo}/deployments/${id}/statuses?per_page=1`);
      return { id, environment, commit: sha.slice(0, 7), at, state: status?.state || 'unknown', link: /^https:\/\//.test(status?.environment_url || '') ? status.environment_url : '' };
    }));
  } },
  runs: { right: 'read', label: 'Looked at workflow runs', async run({ api, input }) {
    const query = new URLSearchParams({ per_page: 20, ...(input.onlyFailed && { status: 'failure' }), ...(input.since && { created: `>=${input.since}` }) });
    return (await api.get(`${API}/repos/${readRepository(input.repo)}/actions/runs?${query}`, { maxBytes: 4_000_000 })).workflow_runs.map(toRun);
  } }
};
