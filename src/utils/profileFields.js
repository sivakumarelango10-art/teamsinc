/** Account names on other sites. The database accepts names only, so a profile never carries a foreign link. */
export const NETWORKS = {
  instagram: { label: 'Instagram', host: 'instagram.com', path: '', pattern: /^[A-Za-z0-9._]{1,30}$/ },
  github: { label: 'GitHub', host: 'github.com', path: '', pattern: /^[A-Za-z0-9-]{1,39}$/ },
  linkedin: { label: 'LinkedIn', host: 'linkedin.com', path: 'in/', pattern: /^[A-Za-z0-9_-]{3,100}$/ }
};
const PHONE = /^\+?[0-9][0-9 ()-]{6,19}$/;

export const VISIBILITY = [
  { value: 'EVERYONE', label: 'Everyone in the team' },
  { value: 'LEADERSHIP', label: 'Founder, admins and advisors' },
  { value: 'ONLY_ME', label: 'Only me' }
];

export const profileLink = (network, name) => {
  const { host, path } = NETWORKS[network];
  return `https://www.${host}/${path}${encodeURIComponent(name)}`;
};

/** Accepts a name, @name or a pasted profile link. Returns the name, or null when empty. */
export function parseHandle(network, input) {
  const { label, host, path, pattern } = NETWORKS[network];
  const text = input.trim();
  if (!text) return null;
  const link = text.match(/^(?:https?:\/\/)?(?:[a-z]+\.)?([a-z]+\.com)\/([^?#]*)/i);
  if (link && link[1].toLowerCase() !== host) throw new Error(`This is not a ${label} link.`);
  const name = (link ? link[2].replace(new RegExp(`^${path}`), '') : text.replace(/^@/, '')).replace(/\/+$/, '');
  if (!pattern.test(name)) throw new Error(`Enter your ${label} account name or profile link.`);
  return name;
}

export function parsePhone(input) {
  const text = input.trim();
  if (!text) return null;
  if (!PHONE.test(text)) throw new Error('Enter a phone number like +91 98765 43210.');
  return text;
}
