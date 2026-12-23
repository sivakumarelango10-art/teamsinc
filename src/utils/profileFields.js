/**
 * Social profiles. People enter links; only the account name is stored, and the link is built from it
 * again. A profile can therefore never carry a link to another site.
 */
export const NETWORKS = {
  github: {
    label: 'GitHub', home: 'https://github.com/', host: /^(www\.)?github\.com$/, path: [], pattern: /^[A-Za-z0-9](-?[A-Za-z0-9]){0,38}$/,
    pages: ['about', 'apps', 'collections', 'explore', 'features', 'login', 'marketplace', 'new', 'orgs', 'pricing', 'search', 'settings', 'sponsors', 'topics', 'trending']
  },
  linkedin: {
    label: 'LinkedIn', home: 'https://www.linkedin.com/in/', host: /^((www|m|[a-z]{2})\.)?linkedin\.com$/, path: ['in'], pattern: /^[A-Za-z0-9_-]{3,100}$/, pages: []
  },
  instagram: {
    label: 'Instagram', home: 'https://www.instagram.com/', host: /^((www|m)\.)?instagram\.com$/, path: [], pattern: /^[A-Za-z0-9._]{1,30}$/,
    pages: ['accounts', 'direct', 'explore', 'p', 'reel', 'reels', 'stories', 'tv']
  }
};

export const VISIBILITY = [
  { value: 'EVERYONE', label: 'Everyone in the team' },
  { value: 'LEADERSHIP', label: 'Founder, admins and advisors' },
  { value: 'ONLY_ME', label: 'Only me' }
];

export const profileLink = (network, name) => NETWORKS[network].home + encodeURIComponent(name);

/**
 * Checks a typed profile link. Returns { name } when it can be saved (null when empty), otherwise
 * { problem } and, when the right link can be worked out, { suggestion }.
 */
export function checkLink(network, input) {
  const { label, home, host, path, pattern, pages } = NETWORKS[network];
  const text = input.trim();
  if (!text) return { name: null };
  const example = `A ${label} profile link looks like ${home}your-name`;
  const isName = (name) => pattern.test(name) && !pages.includes(name.toLowerCase());

  if (!/^https?:\/\//i.test(text)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return { problem: `Links start with https://. ${example}` };
    if (text.includes('/') || host.test(text.toLowerCase())) {
      const { name, suggestion, problem } = checkLink(network, `https://${text}`);
      return name ? { problem: 'The link has to start with https://.', suggestion: profileLink(network, name) } : { problem, suggestion };
    }
    const name = text.replace(/^@/, '');
    return isName(name)
      ? { problem: 'This is a username, not a link.', suggestion: profileLink(network, name) }
      : { problem: `This is not a ${label} username or link. ${example}` };
  }

  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !host.test(url.hostname) || url.port || url.username) return { problem: `This link does not lead to ${label}. ${example}` };
  const parts = url.pathname.split('/').filter(Boolean);
  const name = parts[path.length];
  if (path.some((part, index) => parts[index] !== part) || !name || !isName(name)) return { problem: `This link does not open a personal profile. ${example}` };
  if (parts.length > path.length + 1) return { problem: 'This link opens a page inside the profile, not the profile itself.', suggestion: profileLink(network, name) };
  return { name };
}

/** The account name to store, or null when empty. Throws when the link cannot be saved. */
export function parseLink(network, input) {
  const { name, problem, suggestion } = checkLink(network, input);
  if (problem) throw new Error(`${NETWORKS[network].label}: ${problem}${suggestion ? ` Use ${suggestion}` : ''}`);
  return name;
}
