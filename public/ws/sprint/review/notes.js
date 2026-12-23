// Where a review note belongs in a file that has changed since it was written. Pure, used by the page and the server.
// A note: { side: 'new' | 'old', line, end, code }, code = the lines it was written on.

/** The note's place among the lines of the file: { from, to } as indexes, or null when its code is not there any more. */
export function placeNote(lines, { side, line, end, code }) {
  const own = lines.flatMap((l, i) => (l[side] != null ? [i] : [])), wanted = code.split('\n'), size = end - line;
  const fits = k => wanted.every((text, n) => lines[own[k + n]]?.text === text);
  const place = k => ({ from: own[k], to: own[Math.min(k + size, own.length - 1)] });
  const here = own.findIndex(i => lines[i][side] === line);
  if (here >= 0 && fits(here)) return place(here);
  if (!code.trim()) return null; // an empty line is everywhere
  const found = own.map((_, k) => k).filter(fits).sort((a, b) => Math.abs(lines[own[a]][side] - line) - Math.abs(lines[own[b]][side] - line));
  return found.length ? place(found[0]) : null;
}
