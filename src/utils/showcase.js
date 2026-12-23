export const POST_KINDS = [
  { value: 'UPDATE', label: 'Update' },
  { value: 'FEATURE', label: 'Feature' },
  { value: 'MILESTONE', label: 'Milestone' },
  { value: 'DEMO', label: 'Demo' },
  { value: 'ANNOUNCEMENT', label: 'Announcement' }
];

export const MAX_MEDIA = 10;
const MAX_LINKS = 5;
const MB = 1024 * 1024;

export const MEDIA_EXTENSIONS = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov'
};

export const mediaTypeOf = (path) => (/\.(mp4|webm|mov)$/.test(path) ? 'video' : 'image');

/** What is wrong with a chosen file, or ''. The storage bucket has the same types and the 50 MB limit. */
export function checkMedia(file) {
  if (!MEDIA_EXTENSIONS[file.type]) return `"${file.name}" is not a photo (JPG, PNG, WebP, GIF) or video (MP4, WebM, MOV).`;
  const limit = file.type.startsWith('video/') ? 50 : 10;
  return file.size > limit * MB ? `"${file.name}" is larger than ${limit} MB.` : '';
}

/** One link per line; https:// is added when it is missing. */
export function checkLinks(text) {
  const links = text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => (/^[a-z][a-z0-9+.-]*:/i.test(line) ? line : `https://${line}`));
  if (links.length > MAX_LINKS) return { links, problem: `Add at most ${MAX_LINKS} links.` };
  const wrong = links.find((link) => {
    if (/\s/.test(link) || link.length > 500 || !URL.canParse(link)) return true;
    const { protocol, hostname } = new URL(link);
    return protocol !== 'https:' || !hostname.includes('.');
  });
  return { links, problem: wrong ? `"${wrong}" is not a link that starts with https://.` : '' };
}

/** The name shown for a link comes from the address itself, so it cannot pretend to be another site. */
export function describeLink(link) {
  const { hostname, pathname } = new URL(link);
  const host = hostname.replace(/^www\./, '');
  const [owner, repository] = pathname.split('/').filter(Boolean);
  const isRepository = host === 'github.com' && Boolean(repository);
  return { isRepository, label: isRepository ? `${owner}/${repository}` : host, host };
}
