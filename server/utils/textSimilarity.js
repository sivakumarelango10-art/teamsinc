const STOP = new Set('a an and are as at be by can do for from has have how if in into is it its may must not of on or our so that the their them then there these they this to was we were what when where which who will with you your'.split(' '));
/** Meaningful words, in small letters. */
export const wordsOf = (text) => (String(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((word) => !STOP.has(word));

const share = (a, b) => {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const item of a) if (b.has(item)) common += 1;
  return common / (a.size + b.size - common);
};
/** Groups of three words following each other: two texts that share many were copied from each other. */
const phrasesOf = (words) => new Set(words.slice(0, 5000).map((_, i) => words.slice(i, i + 3).join(' ')).slice(0, -2));

/** How much two articles have in common, from 0 to 1. `isDuplicate` means the same text or the same subject in the title. */
export function compareTexts(a, b) {
  const [bodyA, bodyB] = [wordsOf(a.body), wordsOf(b.body)];
  const title = share(new Set(wordsOf(a.title)), new Set(wordsOf(b.title)));
  const phrases = share(phrasesOf(bodyA), phrasesOf(bodyB));
  const words = share(new Set(bodyA), new Set(bodyB));
  return { similarity: Math.max(phrases, title * 0.6 + words * 0.4), isDuplicate: phrases >= 0.4 || (title >= 0.75 && words >= 0.35) || (title === 1 && Boolean(wordsOf(a.title).length)) };
}

/** Cuts an article at its headings, so an answer can use the part that fits instead of the beginning. */
export function sectionsOf(body, max = 2500) {
  const sections = [];
  let current = { heading: '', text: '' };
  let isCode = false;
  for (const line of String(body).split('\n')) {
    if (line.trim().startsWith('```')) isCode = !isCode;
    const heading = !isCode && /^#{1,4}\s+(.+)$/.exec(line);
    if (heading || current.text.length + line.length > max) {
      if (current.text.trim()) sections.push(current);
      current = { heading: heading ? heading[1].trim() : current.heading, text: '' };
      if (heading) continue;
    }
    current.text += `${line}\n`;
  }
  if (current.text.trim()) sections.push(current);
  return sections;
}

/** The sections with the most words of the question, in the order of the article. */
export function bestSections(body, question, count = 3) {
  const wanted = new Set(wordsOf(question).map((word) => word.slice(0, 5)));
  const scored = sectionsOf(body).map((section, index) => {
    const found = new Set(wordsOf(`${section.heading} ${section.heading} ${section.text}`).map((word) => word.slice(0, 5)).filter((word) => wanted.has(word)));
    const inHeading = wordsOf(section.heading).filter((word) => wanted.has(word.slice(0, 5))).length;
    return { ...section, index, score: found.size + inHeading };
  });
  return scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, count).sort((a, b) => a.index - b.index);
}
