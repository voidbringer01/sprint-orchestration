// What changed in a Product brief since a ticket was built from it, and how one change goes into that ticket's plan. Pure.
import { createHash } from 'node:crypto';
import { labels } from '../../../public/ws/product/brief.js';
import { plainText } from '../../parse.mjs';

const FIELDS = ['success', 'scope'];
const LINE = /^(\s*)((?:(?:#+|[-*+]|\d+[.)])[ \t]+)*(?:\[[ xX]\][ \t]+)?)(.*)$/;
const byName = new Map(Object.values(labels).map(l => [l.toLowerCase(), l]));

export const snapshot = idea => Object.fromEntries(FIELDS.map(f => [f, String(idea[f] ?? '')]));

/** Lines as items: an indented or lowercase line goes on with the item above it. `label`: the brief section the item is in, `head`: it names one. */
function items(lines, from = 0) {
  const out = [];
  let label = null, open = null;
  lines.forEach((line, i) => {
    const [, indent, mark, rest] = LINE.exec(line), raw = rest.trim(), at = from + i;
    if (!raw) { open = null; return; }
    const text = plainText(raw), named = byName.get(text.replace(/:$/, '').toLowerCase());
    const head = !!named || mark.startsWith('#');
    if (open && !head && !mark && (indent.length > open.indent.length || /^\p{Ll}/u.test(raw))) {
      Object.assign(open, { raw: `${open.raw} ${raw}`, text: `${open.text} ${text}`, end: at });
      return;
    }
    if (head) label = named ?? null;
    const item = { indent, mark, raw, text, label, head, at, end: at };
    out.push(item);
    open = head ? null : item;
  });
  return out;
}

const join = list => list.map(i => i.text).join(' ');

function differences(field, before, after) {
  const a = items(before.split(/\r?\n/)), b = items(after.split(/\r?\n/));
  const gone = a.filter(x => !b.some(y => y.text === x.text)), fresh = b.filter(x => !a.some(y => y.text === x.text));
  if (join(gone) === join(fresh)) return [];
  return Array.from({ length: Math.max(gone.length, fresh.length) }, (_, i) => {
    const was = gone[i], now = fresh[i];
    return { id: createHash('sha256').update(JSON.stringify([field, was?.text, now?.text])).digest('hex').slice(0, 12),
      field, label: labels[field], was: was?.raw ?? '', now: now?.raw ?? '' };
  });
}

/** The items of the plan's Goal and Acceptance criteria. */
function planItems(lines) {
  const part = re => {
    const at = lines.findIndex(l => re.test(l));
    if (at < 0) return [];
    const next = lines.findIndex((l, i) => i > at && l.startsWith('## '));
    return items(lines.slice(at + 1, next < 0 ? lines.length : next), at + 1);
  };
  return [...part(/^## goal/i), ...part(/^## acceptance criteria/i)];
}

function find(all, raw, label) {
  const same = raw ? all.filter(i => !i.head && i.text === plainText(raw)) : [];
  const own = same.filter(i => i.label === label);
  return own.length ? own : same.filter(i => !i.label);
}

/**
 * How a change can go into the plan: `replace` or `remove` the submitted text, or `add` the new text when the plan has no single line with
 * the submitted one, for example after a developer edited it. `hand`: nothing HQ can safely write. null: the plan already says it.
 */
function placed(md, change) {
  const lines = md.split(/\r?\n/), all = planItems(lines), hits = find(all, change.was, change.label), [hit] = hits;
  if (!hit && change.now && find(all, change.now, change.label).length) return null;
  if (hits.length !== 1) return { how: change.now && lines.some(l => /^## goal/i.test(l)) ? 'add' : 'hand' };
  const rest = all.slice(all.indexOf(hit) + 1), next = rest.findIndex(i => i.indent.length <= hit.indent.length && !/^must exclude:/i.test(i.text));
  const under = next < 0 ? rest : rest.slice(0, next);
  return { how: change.now ? 'replace' : under.length ? 'hand' : 'remove', hit, checked: under.some(i => /^(?:VIOLATED|CLEAR) \(/.test(i.text)) };
}

/** The open changes of a ticket built from an idea; none when it was built before HQ kept what was submitted. */
export function briefChanges(idea, draft, md) {
  if (!draft.submitted || !md) return [];
  return FIELDS.flatMap(f => differences(f, draft.submitted[f], idea[f] ?? '')).filter(c => !draft.dismissed?.includes(c.id)).flatMap(c => {
    const place = placed(md, c);
    return place ? [{ ...c, how: place.how, checked: !!place.checked }] : [];
  });
}

/** The plan with the change in it. Only the submitted text is ever replaced or removed. */
export function acceptInPlan(md, change) {
  const lines = md.split(/\r?\n/), { how, hit } = placed(md, change);
  if (how === 'replace') lines.splice(hit.at, hit.end - hit.at + 1, hit.indent + hit.mark + change.now);
  if (how === 'remove') lines.splice(hit.at, hit.end - hit.at + 1);
  if (how === 'add') {
    const all = planItems(lines), head = all.findIndex(i => i.head && i.label === change.label), first = all[head + 1];
    if (head < 0) {
      const goal = lines.findIndex(l => /^## goal/i.test(l));
      let end = lines.findIndex((l, i) => i > goal && l.startsWith('## '));
      if (end < 0) end = lines.length;
      while (!lines[end - 1].trim()) end--;
      lines.splice(end, 0, '', change.label, change.now);
    } else if (!first || first.head || first.label !== change.label) lines.splice(all[head].end + 1, 0, change.now);
    else {
      let last = head + 1;
      while (all[last + 1]?.at === all[last].end + 1 && !all[last + 1].head) last++;
      lines.splice(all[last].end + 1, 0, ...(first.mark ? [first.indent + first.mark + change.now] : ['', change.now]));
    }
  }
  return lines.join(md.includes('\r\n') ? '\r\n' : '\n');
}

/** What was submitted, with the change in it: the next edit of the brief is compared with what the plan got. */
export function acceptInSnapshot(submitted, { field, was, now }) {
  const list = items(submitted[field].split('\n')).map(i => i.raw), at = was ? list.indexOf(was) : list.length;
  list.splice(at, 1, now);
  return { ...submitted, [field]: list.filter(Boolean).join('\n\n') };
}
