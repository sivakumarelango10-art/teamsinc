/** Compares two texts line by line: [{ type: 'same' | 'added' | 'removed', text }]. */
export function diffLines(before, after) {
  const [a, b] = [before.split('\n'), after.split('\n')];
  // What is equal at the beginning and the end needs no search, which keeps long articles fast.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end += 1;
  const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const same = (lines) => lines.map((text) => ({ type: 'same', text }));

  let middle;
  if (left.length * right.length > 4_000_000) {
    middle = [...left.map((text) => ({ type: 'removed', text })), ...right.map((text) => ({ type: 'added', text }))];
  } else {
    // lengths[i][j]: how many lines the rest of both texts have in common.
    const lengths = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1));
    for (let i = left.length - 1; i >= 0; i -= 1) for (let j = right.length - 1; j >= 0; j -= 1) lengths[i][j] = left[i] === right[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    middle = [];
    let [i, j] = [0, 0];
    while (i < left.length || j < right.length) {
      if (i < left.length && j < right.length && left[i] === right[j]) { middle.push({ type: 'same', text: left[i] }); i += 1; j += 1; }
      else if (i < left.length && (j === right.length || lengths[i + 1][j] >= lengths[i][j + 1])) { middle.push({ type: 'removed', text: left[i] }); i += 1; }
      else { middle.push({ type: 'added', text: right[j] }); j += 1; }
    }
  }
  return [...same(a.slice(0, start)), ...middle, ...same(end ? a.slice(-end) : [])];
}

/** Leaves out long equal parts: { type: 'skipped', count } stands for them. */
export function shortenDiff(lines, around = 2) {
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - around), index + around + 1).some(({ type }) => type !== 'same'));
  const short = [];
  lines.forEach((line, index) => {
    if (near[index]) short.push(line);
    else if (short.at(-1)?.type === 'skipped') short.at(-1).count += 1;
    else short.push({ type: 'skipped', count: 1 });
  });
  return short;
}
