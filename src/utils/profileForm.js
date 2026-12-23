import { joinPhone, splitPhone } from './phone.js';
import { NETWORKS, parseLink, profileLink } from './profileFields.js';

/** The profile fields people edit and a resume can fill, in the order they are shown. */
export const PROFILE_FIELDS = {
  full_name: { label: 'Name', maxLength: 60 },
  bio: { label: 'Bio', maxLength: 300 },
  phone: { label: 'Phone' },
  linkedin: { label: NETWORKS.linkedin.label },
  github: { label: NETWORKS.github.label },
  instagram: { label: NETWORKS.instagram.label },
  college: { label: 'College or university', maxLength: 160 },
  degree: { label: 'Course or degree', maxLength: 120 },
  specialization: { label: 'Specialization', maxLength: 120 },
  study_year: { label: 'Current year of study' },
  graduation_year: { label: 'Expected graduation year' },
  skills: { label: 'Skills', maxItems: 50, maxLength: 40 },
  experience: { label: 'Work experience and internships', maxItems: 15 },
  projects: { label: 'Projects', maxItems: 20 },
  certifications: { label: 'Certifications', maxItems: 20, maxLength: 150 }
};
export const STUDY_YEARS = ['1st year', '2nd year', '3rd year', '4th year', '5th year', '6th year', '7th year', '8th year'];
export const ENTRY_LIMITS = { title: 120, organization: 120, period: 60, description: 600 };
export const FIRST_GRADUATION_YEAR = 1950;

const SEPARATORS = { skills: /[,\n]/, certifications: /\n/ };
const isEntryList = (field) => field === 'experience' || field === 'projects';

const unique = (items, keyOf) => {
  const keys = items.map(keyOf);
  return items.filter((_, index) => keys.indexOf(keys[index]) === index);
};
const splitList = (field, text) => unique(text.split(SEPARATORS[field]).map((item) => item.trim()).filter(Boolean), (item) => item.toLowerCase());
export const joinList = (field, items) => items.join(field === 'skills' ? ', ' : '\n');
const entryKey = (entry) => `${entry.title}|${entry.organization || ''}`.toLowerCase();

/** What the form holds for a profile: texts, except the phone and the two lists of entries. */
export function toForm(person) {
  const background = person.background || {};
  const text = (field) => String(background[field] ?? '');
  const link = (network) => (person[network] ? profileLink(network, person[network]) : '');
  return {
    full_name: person.full_name, bio: person.bio, phone: splitPhone(person.phone),
    linkedin: link('linkedin'), github: link('github'), instagram: link('instagram'),
    college: text('college'), degree: text('degree'), specialization: text('specialization'),
    study_year: text('study_year'), graduation_year: text('graduation_year'),
    skills: joinList('skills', background.skills || []), certifications: joinList('certifications', background.certifications || []),
    experience: background.experience || [], projects: background.projects || []
  };
}

function parseEntries(field, entries) {
  const { label, maxItems } = PROFILE_FIELDS[field];
  const filled = entries
    .map((entry) => Object.fromEntries(Object.entries(entry).map(([key, value]) => [key, value.trim()])))
    .filter((entry) => Object.keys(ENTRY_LIMITS).some((key) => entry[key]));
  if (filled.some((entry) => !entry.title)) throw new Error(`${label}: every entry needs a title.`);
  if (filled.length > maxItems) throw new Error(`${label}: keep at most ${maxItems} entries.`);
  return filled;
}

/** The value to store for a field of the form. Throws a message for the person when it cannot be saved. */
export function parseField(field, value) {
  if (field === 'phone') return joinPhone(value);
  if (field in NETWORKS) return parseLink(field, value);
  if (isEntryList(field)) return parseEntries(field, value);

  const { label, maxItems, maxLength } = PROFILE_FIELDS[field];
  if (field in SEPARATORS) {
    const items = splitList(field, value);
    if (items.length > maxItems) throw new Error(`${label}: keep at most ${maxItems}.`);
    const long = items.find((item) => item.length > maxLength);
    if (long) throw new Error(`${label}: "${long.slice(0, 30)}…" is too long. Use up to ${maxLength} characters each.`);
    return items;
  }

  const text = value.trim();
  if (field === 'full_name') {
    if (text.length < 2) throw new Error('Name: enter your name.');
    return text;
  }
  if (field === 'bio') return text;
  if (!text) return null;
  if (field === 'study_year') return Number(text);
  if (field === 'graduation_year') {
    const latest = new Date().getFullYear() + 10;
    if (!/^\d{4}$/.test(text) || text < FIRST_GRADUATION_YEAR || text > latest) throw new Error(`${label}: enter a year between ${FIRST_GRADUATION_YEAR} and ${latest}.`);
    return Number(text);
  }
  return text;
}

export const parseForm = (form) => Object.fromEntries(Object.entries(form).map(([field, value]) => [field, parseField(field, value)]));

export const isEmptyField = (field, value) => (field === 'phone' ? !value.number.trim() : isEntryList(field) ? value.length === 0 : !value.trim());

const comparable = (field, value) => {
  try {
    return JSON.stringify(parseField(field, value)).toLowerCase();
  } catch {
    return JSON.stringify(value).toLowerCase(); // not valid yet: compare what is written
  }
};

/**
 * Compares what was read in a resume with the profile. Lists are joined, so nothing gets lost.
 * `isNew` fields are empty on the profile; the others would replace something.
 */
export function compareWithProfile(current, found) {
  const changes = [];
  const same = [];
  const missing = [];
  for (const field of Object.keys(PROFILE_FIELDS)) {
    if (isEmptyField(field, found[field])) {
      missing.push(field);
      continue;
    }
    let value = found[field];
    if (field in SEPARATORS) value = joinList(field, splitList(field, `${current[field]}\n${value}`));
    if (isEntryList(field)) value = unique([...current[field], ...value], entryKey);
    if (comparable(field, value) === comparable(field, current[field])) same.push(field);
    else changes.push({ field, value, isNew: isEmptyField(field, current[field]) });
  }
  return { changes, same, missing };
}
