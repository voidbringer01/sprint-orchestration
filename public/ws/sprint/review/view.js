// The review screen: a ticket's change in one repo, one file at a time, with read marks and notes on lines. The list of files
// and the file on the screen stay as they are while an agent works on; check() only offers the newer version.
import { ago, btn, chip, esc, get, post, seg, skel, state, kn, STALE } from '../core.js';
import { holdFocus } from '../../../ui/kit.js';
import { isOn } from '../../../shell/features.js';
import { mountBundle } from '../review-bundle.js';
import { mountContracts } from '../contracts.js';
import { selectionPanel } from '../test-selection.js';
import { mountScout } from '../maintenance.js';
import { sessionDialog } from '../dialogs.js';
import { fileHtml } from './code.js';
import { placeNote } from './notes.js';

const GROUPS = ['Read closely', 'Then check', 'Skim'];
const EMPTY = { all: 'No changes against the base branch.', local: 'Everything is committed.', new: 'Nothing changed since your last review.' };
const CHANGE = { here: ['Changed here since you sent it', 'ok'], near: ['Changed nearby, not on these lines', 'attn'], none: ['Not changed yet', ''] };
const SEVERITY = { blocker: 'danger', major: 'attn', minor: '' };
const PROOF = { met: 'ok', unmet: 'danger', unknown: '' };
const MAX_CODE = 2000, MAX_BODY = 1000;
const SKIM = { generated: 'By its name, this file is generated or comes from somewhere else.', renamed: 'This file was only renamed.', indent: 'Only the indentation changed.' };
const STATUS = { added: 'New file', removed: 'Deleted', renamed: 'Renamed', copied: 'Copied' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const nameOf = path => path.slice(path.lastIndexOf('/') + 1), dirOf = path => path.slice(0, path.lastIndexOf('/') + 1);
const counts = f => (f.binary ? 'binary' : `${f.add ? `<span class="add">+${f.add}</span> ` : ''}${f.del ? `<span class="del">−${f.del}</span>` : ''}`);
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.querySelector('dialog[open], #ws :popover-open');

let shown = null; // the review on the screen
export const checkReview = () => shown?.check();

/** box: the element to fill; repo: its index in t.repos; path: the file of the address; onPath: called with the file shown. */
export async function mountReview(box, { t, repo, path, onPath }) {
  const id = `${t.key}/${repo}`, tools = isOn(state.ctx.settings, 'diffnotes');
  // A repaint of the ticket page mounts the review again: what the reader opened stays open.
  const S = shown?.id === id ? shown.S : { scope: 'auto', order: localStorage.getItem('hq-review-order') ?? 'guided', split: localStorage.getItem('hq-review-split') === '1', open: new Map(), draft: null };
  const query = (scope, more = '') => `/api/changes${more}key=${kn(t.key)}&repo=${repo}&scope=${scope}`;
  let list, newer = null, checking = false, askAgain = false, files, file, said = '', proof = [];
  const listed = () => (S.order === 'guided' ? list.files : [...list.files].sort((a, b) => (a.path < b.path ? -1 : 1)));
  const at = () => listed().findIndex(f => f.path === S.path);
  const part = name => box.querySelector(`.rv-${name}`);

  box.innerHTML = skel(4);
  const opened = f => { if (!S.open.has(f)) S.open.set(f, new Set()); return S.open.get(f); };
  /** The lines of a file, kept until the list changes: going back to a file, or on to the next, does not wait. */
  function load(name) {
    if (!files.has(name)) files.set(name, get(query(S.scope, '/file?') + '&path=' + encodeURIComponent(name)).catch(e => { files?.delete(name); throw e; }));
    return files.get(name);
  }

  const drafts = () => list.notes?.filter(n => n.state === 'draft') ?? [];
  const findings = () => list.review?.findings ?? [];
  /** Files with a note or a finding that are not among the files shown, so that none is out of reach. */
  const elsewhere = () => [...new Set([...list.notes ?? [], ...findings()].map(x => x.path ?? x.file))].flatMap(p => (!p || list.files.some(f => f.path === p) ? [] : [{ path: p }]));

  function use(fresh) {
    list = fresh;
    S.scope = fresh.scope;
    newer = null;
    files = new Map();
    if (![...list.files, ...elsewhere()].some(f => f.path === S.path)) S.path = (listed().find(f => f.read !== 'yes') ?? listed()[0] ?? elsewhere()[0])?.path ?? null;
  }

  const sameFiles = fresh => fresh.tree === list.tree && fresh.files.length === list.files.length;
  const messages = () => [
    newer && (sameFiles(newer) ? `The agent review is ready: ${plural(newer.review.findings.length, 'finding')}. ${btn('Show it', { sm: true, attrs: 'data-rv="newer"' })}`
      : `The files changed after this was loaded. ${btn('Show the new version', { sm: true, attrs: 'data-rv="newer"' })}`),
    list.broken && `Read marks and notes are off. ${esc(list.broken)}`,
    list.round?.gone && 'The version of your last review is gone, so all changes show.',
    esc(said),
  ].filter(Boolean).join('<br>');
  function paintHead() {
    const read = list.files.filter(f => f.read === 'yes').length, total = list.files.length, notes = drafts().length;
    const scopes = { all: 'All changes', ...list.worktree && { local: 'Not committed' }, ...list.round && !list.round.gone && { new: 'New since my review' } };
    part('head').innerHTML = `<div class="rv-title"><b class="mono">${esc(list.branch)}</b>
        <span class="muted">${list.baseRef ? `against ${esc(list.baseRef)}` : 'no base branch found'} · ${plural(list.files.length, 'file')}</span>
        ${list.log.length ? `<details><summary>${plural(list.log.length, 'commit')}</summary><pre class="mono">${esc(list.log.map(c => `${c.sha}  ${c.at}  ${c.subject}`).join('\n'))}</pre></details>` : ''}
        ${list.notes && total ? `<label class="rv-progress"><span>${read} of ${plural(total, 'file')} read</span><progress max="${total}" value="${read}"></progress></label>` : ''}${list.review ? reviewHtml(list.review) : ''}</div>
      <div class="rv-tools">${Object.keys(scopes).length > 1 ? seg('scope', scopes, S.scope) : ''}${seg('order', { guided: 'Guided', path: 'By path' }, S.order)}${seg('split', { 0: 'One column', 1: 'Side by side' }, S.split ? '1' : '0')}
        ${notes ? `<span class="spacer"></span>${btn(`Send ${plural(notes, 'note')}…`, { tone: 'primary', attrs: 'data-rv="send"' })}` : ''}</div>
      <p class="rv-say" role="status">${messages()}</p>`;
  }

  function reviewHtml(r) {
    const general = r.findings.filter(f => !f.file);
    return `<details class="rv-review"><summary>Agent review ${ago(r.at)}: ${r.total ? `${r.findings.length} of ${plural(r.total, 'finding')} open` : 'no findings'}${general.length ? `, ${general.length} on the whole change` : ''}</summary>
      ${r.summary ? `<p>${esc(r.summary)}</p>` : ''}${general.map(f => findingHtml(f)).join('')}</details>`;
  }

  function item(f) {
    const notes = list.notes?.filter(n => n.path === f.path).length, found = findings().filter(x => x.file === f.path).length;
    const facts = [f.status && counts(f), STATUS[f.status]?.toLowerCase(), f.read === 'again' && '<span class="attn-text">changed again</span>', found && `<span class="attn-text">${plural(found, 'finding')}</span>`, notes && plural(notes, 'note')].filter(Boolean).join(' · ');
    return `<button type="button" class="rv-file ${f.read === 'yes' ? 'is-read' : ''}" data-path="${esc(f.path)}" title="${esc(f.path)}" aria-current="${f.path === S.path}">
      ${f.read ? `<span class="rv-tick" role="img" aria-label="${f.read === 'yes' ? 'Read' : 'Not read'}"></span>` : ''}<b>${esc(nameOf(f.path))}</b><small>${facts}</small></button>`;
  }
  function paintList() {
    const all = listed(), group = (title, items) => (items.length ? `<div><h3>${esc(title)}</h3>${items.map(item).join('')}</div>` : '');
    part('list').innerHTML = (S.order === 'guided' ? GROUPS.map((g, i) => group(g, all.filter(f => f.group === i))).join('') : group('By path', all)) + group(findings().length ? 'Notes and findings on other files' : 'Notes on other files', elsewhere()) +
      (list.left.length ? `<div><h3>Not shown</h3><p class="small muted">Too large, or a repository of its own: ${list.left.map(f => `<code>${esc(f)}</code>`).join(', ')}</p></div>` : '');
  }

  const lineNames = n => (n.end > n.line ? `lines ${n.line} to ${n.end}` : `line ${n.line}`) + (n.side === 'old' ? ' of the old version' : '');
  function noteHtml(n, away = false) {
    const [text, tone] = CHANGE[n.change] ?? [], act = (name, label) => btn(label, { sm: true, attrs: `data-rv="${name}" data-id="${n.id}"` });
    const where = `Your note on ${lineNames(n)}${away ? ', whose code is not here any more' : ''}`;
    return `<div class="rv-note"><div class="k-row"><b>${where}</b>${text ? chip(text, tone) : ''}</div>${away && n.code ? `<pre class="mono">${esc(n.code)}</pre>` : ''}<p>${esc(n.body)}</p>
      <div class="k-row">${n.state === 'sent' ? act('remove', 'Resolve') + act('again', 'Ask again') : act('edit', 'Edit') + act('remove', 'Remove')}</div></div>`;
  }
  function findingHtml(f, away = false) {
    const where = !f.line ? (f.file ? 'On the whole file' : 'On the whole change') : away ? `On line ${f.line} of an older version` : `On line ${f.line}`;
    return `<div class="rv-note is-finding"><div class="k-row">${chip(f.severity, SEVERITY[f.severity])}<b>${where}</b><span class="muted small">Agent review${f.category ? ` · ${esc(f.category)}` : ''}</span></div>
      ${away && f.code ? `<pre class="mono">${esc(f.code)}</pre>` : ''}<p>${esc(f.issue)}${f.suggested_fix ? `\n<span class="muted">Fix:</span> ${esc(f.suggested_fix)}` : ''}</p>
      <div class="k-row">${f.file ? btn('Add to my notes', { sm: true, attrs: `data-rv="take" data-id="${esc(f.id)}"` }) : ''}${btn('Dismiss', { sm: true, attrs: `data-rv="dismiss" data-id="${esc(f.id)}"` })}</div></div>`;
  }
  const draftHtml = d => `<form class="rv-note" data-pending-draft><label>${d.id ? 'Change your note' : 'Note'} on ${lineNames(d)}
      <textarea name="body" required maxlength="1000" rows="3" placeholder="What should the agent change?">${esc(d.body)}</textarea></label>
    <div class="k-row">${btn('Save note', { sm: true, tone: 'primary' }).replace('type="button"', 'type="submit"')}${btn('Cancel', { sm: true, attrs: 'data-rv="cancel"' })}
      ${d.id ? '' : '<span class="small muted">Shift and another line number makes it a range.</span>'}</div></form>`;
  /** Index of the line a note goes under, or null. The server followed the lines of a sent note, for a removed line the one after it (near). */
  function under(n, lines) {
    const sent = n.state === 'sent' && n.side === 'new' ? lines.findIndex(l => l.new === n.end) : -1;
    if (sent >= 0) return sent;
    const near = lines.findIndex(l => l.new === n.near);
    return placeNote(lines, n)?.to ?? (n.near && near >= 0 ? near : null);
  }
  /** Where a finding is now, by the text its line had when the review ended. */
  const spotOf = (f, lines) => (f.line && f.code != null ? placeNote(lines, { side: 'new', line: f.line, end: f.line, code: f.code })?.to ?? null : null);
  /** The notes and findings of a file: under = index of a line → HTML below it, away = HTML of those without a line here. */
  function notesOf(f, lines) {
    const below = new Map(), away = [];
    const put = (i, html) => (i == null ? away.push(html) : below.set(i, (below.get(i) ?? '') + html));
    for (const x of findings()) if (x.file === f.path) { const i = spotOf(x, lines); put(i, findingHtml(i == null ? x : { ...x, line: lines[i].new }, i == null)); }
    for (const n of list.notes ?? []) if (n.path === f.path && n.id !== S.draft?.id) {
      const i = under(n, lines), end = n.state === 'draft' && lines[i]?.[n.side];
      put(i, noteHtml(end ? { ...n, line: end - (n.end - n.line), end } : n, i == null));
    }
    if (S.draft?.path === f.path) put(placeNote(lines, S.draft)?.to, draftHtml(S.draft));
    return { below, away: away.join('') };
  }

  function code(f) {
    const { lines, binary, hidden } = file.file, { below, away } = notesOf(f, lines);
    const say = html => `${away}<div class="rv-empty">${html}</div>`;
    if (f.skim && !S.open.has(f.path) && !below.size) return say(`<p>${SKIM[f.skim]}${f.skim === 'renamed' ? ` It was <code>${esc(f.oldPath)}</code>.` : ''}</p>${btn('Show the change', { attrs: 'data-rv="open"' })}`);
    if (binary) return say('<p>This is a binary file, so there are no lines to show.</p>');
    if (hidden) return say(`<p>${plural(hidden, 'line')}: too long to show here. Open the file in your editor.</p>`);
    if (!lines.length) return say('<p>No line changed, only the name, the mode or an empty file.</p>');
    return `${away}<div class="rv-code">${fileHtml({ under: below, notes: !!list.notes, path: f.path, lines, whole: file.whole, split: S.split, open: S.open.get(f.path) })}</div>`;
  }
  /** What is known about a file besides its lines: the commits that changed it, and the criteria that a linked test in it proves. */
  function factsOf(f) {
    const commits = list.log.filter(c => c.files.includes(f.path)), proofs = proof.filter(e => e.repo === list.repo && e.source.replace(/:\d+$/, '') === f.path);
    return `${commits.length ? `<div class="rv-facts"><b>${commits.length > 1 ? 'Commits' : 'Commit'}</b><ul>${commits.slice(0, 3).map(c => `<li>${esc(c.subject)} <span class="mono muted">${esc(c.sha)}</span></li>`).join('')}${commits.length > 3 ? `<li class="muted">and ${commits.length - 3} older</li>` : ''}</ul></div>` : ''}
      ${proofs.length ? `<div class="rv-facts"><b>Tests</b><ul>${proofs.map(e => `<li>${esc(e.criterion)} ${chip(e.assertion, PROOF[e.assertion])}</li>`).join('')}</ul></div>` : ''}`;
  }
  function paintFile() {
    part('body').toggleAttribute('data-split', S.split);
    const f = list.files.find(x => x.path === S.path), i = at();
    if (!f && S.path) {
      part('pane').innerHTML = `<header><div class="rv-name"><h2>${esc(nameOf(S.path))}</h2><div class="mono small muted">${esc(dirOf(S.path))}</div></div></header>
        ${findings().filter(x => x.file === S.path).map(x => findingHtml(x, true)).join('')}${list.notes.filter(n => n.path === S.path).map(n => (n.id === S.draft?.id ? draftHtml(S.draft) : noteHtml(n, true))).join('')}
        <div class="rv-empty"><p>This file is not among the changes shown here.</p>${S.scope === 'all' ? '' : btn('Show all changes', { attrs: 'data-seg="scope" data-v="all"' })}</div>`;
      return;
    }
    if (!f) { part('pane').innerHTML = `<div class="rv-empty"><p>${S.scope === 'all' && !list.baseRef ? 'HQ found no base branch on origin to compare this branch with.' : EMPTY[S.scope]}</p></div>`; return; }
    part('pane').innerHTML = `<header><div class="rv-name"><h2>${esc(nameOf(f.path))}</h2>
        ${f.status === 'modified' ? '' : chip(STATUS[f.status])}${f.local ? chip('Not committed', 'attn') : ''}
        <div class="mono small muted">${esc(dirOf(f.path))}${f.oldPath !== f.path && f.skim !== 'renamed' ? ` was ${esc(f.oldPath)}` : ''}</div></div>
      ${btn('Previous', { sm: true, attrs: `data-rv="previous" title="k" ${i > 0 ? '' : 'disabled'}` })}${btn('Next', { sm: true, attrs: `data-rv="next" title="j" ${i < list.files.length - 1 ? '' : 'disabled'}` })}
      ${f.read === 'yes' ? btn('Mark unread', { sm: true, attrs: 'data-rv="read" title="v"' }) : f.read ? btn('Mark read', { sm: true, tone: 'primary', attrs: 'data-rv="read" title="Mark read and go to the next file (v)"' }) : ''}${factsOf(f)}</header>
      ${file ? code(f) : `<div class="rv-empty">${skel(3)}</div>`}`;
    // One stop for Tab; the arrow keys go from line to line.
    part('pane').querySelector('button.rv-n')?.removeAttribute('tabindex');
  }

  /** Shows a file: at once when its lines are here, else when they come, unless the reader went on to another one. */
  async function go(name) {
    S.path = name;
    onPath(name);
    paintList();
    part('list').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
    if (!list.files.some(f => f.path === name)) return paintFile();
    const wait = load(name);
    file = null;
    const slow = setTimeout(paintFile, 150); // no flash of an empty pane when the answer is quick
    try {
      const answer = await wait;
      if (S.path !== name) return;
      file = answer;
      if (file.tree !== list.tree) check();
      paintFile();
      const next = listed()[at() + 1];
      if (next) load(next.path).catch(() => {});
    } catch (e) {
      if (e === STALE || S.path !== name) return;
      part('pane').innerHTML = `<div class="rv-empty" role="alert"><p>${esc(e.message)}</p></div>`;
      check();
    } finally { clearTimeout(slow); }
    if (part('pane').getBoundingClientRect().top < 76) part('pane').scrollIntoView();
  }
  const step = by => { const f = listed()[at() + by]; if (f) go(f.path); };

  async function change(scope) {
    const fresh = await get(query(scope, '?'));
    said = '';
    S.open.clear();
    use(fresh);
    paintHead();
    await go(S.path);
  }
  /** Asks whether the files changed. Commits alone change no line, so they only update the list. */
  async function check() {
    if (!box.isConnected || document.hidden) return;
    if (checking) { askAgain = true; return; }
    checking = true;
    askAgain = false;
    try {
      const fresh = await get(query(S.scope, '?'));
      const reviewed = fresh.review && fresh.review.id !== list.review?.id;
      if (sameFiles(fresh) && !reviewed) { list = fresh; newer = null; } else newer = fresh;
      const refocus = holdFocus(box);
      paintHead();
      paintList();
      refocus();
    } catch { /* the next check, or the next file, says what is wrong */ } finally { checking = false; }
    if (askAgain) await check();
  }

  /** Marks the file read and goes to the next one that is not. The version kept at the end is the one on the screen. */
  async function markRead() {
    const f = list.files.find(x => x.path === S.path), read = f?.read !== 'yes';
    if (!f?.read) return;
    const left = [...listed().slice(at() + 1), ...listed().slice(0, at())].filter(x => x.read !== 'yes');
    const { round } = await post('/api/changes/read', { key: kn(t.key), repo, path: f.path, blob: file?.file.blob ?? f.blob, read, last: read && !left.length && list.tree });
    f.read = read ? 'yes' : 'no';
    if (round) list.round = round;
    const open = [drafts().length && plural(drafts().length, 'note') + ' to send', findings().length && plural(findings().length, 'finding') + ' to decide'].filter(Boolean).join(', ');
    said = !read || left.length ? '' : [round ? 'Every file is read. What changes from now on shows under New since my review.' : 'Every file shown here is read.',
      open && `Still open: ${open}.`].filter(Boolean).join(' ');
    paintHead();
    if (read && left.length) await go(left[0].path);
    else { paintList(); paintFile(); }
  }

  /** The range of a note, from the line it starts on to this one: { side, line, end, code }. */
  function linesOf(side, a, b) {
    const [line, end] = [Math.min(a, b), Math.max(a, b)], own = file.file.lines.filter(l => l[side] >= line && l[side] <= end && l[side] != null);
    let code = '';
    for (const { text } of own) { if (code.length + text.length >= MAX_CODE) break; code += `${code ? '\n' : ''}${text}`; }
    return { side, line, end, code: code || own[0]?.text.slice(0, MAX_CODE) || '' };
  }
  function startNote(i, extend) {
    const l = file.file.lines[i], side = l.kind === 'del' ? 'old' : 'new', d = S.draft;
    const from = extend && d && !d.id && d.path === S.path && d.side === side ? d.from : l[side];
    S.draft = { path: S.path, from, body: d && !d.id ? d.body : '', ...linesOf(side, from, l[side]) };
    paintNote();
  }
  function paintNote() {
    paintFile();
    part('pane').querySelector('textarea')?.focus();
  }
  const sendNote = body => post('/api/changes/note', { key: kn(t.key), repo, ...body });
  function changed() { paintHead(); paintList(); paintFile(); }
  async function saveNote() {
    const d = S.draft, { note } = await sendNote({ ...d, action: d.id ? 'edit' : 'add' });
    if (d.id) Object.assign(list.notes.find(n => n.id === d.id), note);
    else list.notes.push(note);
    if (S.draft === d) S.draft = null;
    changed();
  }

  function settled(id) { list.review.findings = findings().filter(f => f.id !== id); changed(); }
  const act = {
    read: markRead,
    cancel: () => { S.draft = null; paintFile(); },
    edit: id => { S.draft = { ...list.notes.find(n => n.id === id) }; paintNote(); },
    remove: async id => {
      const note = list.notes.find(n => n.id === id);
      await sendNote({ action: 'remove', id });
      list.notes = list.notes.filter(n => n.id !== id);
      if (note.finding) await check(); // the finding of a note that was never sent is open again
      changed();
    },
    take: async id => {
      const f = findings().find(x => x.id === id), body = `${f.issue}${f.suggested_fix ? `\nSuggested fix: ${f.suggested_fix}` : ''}`.slice(0, MAX_BODY), line = f.line ?? 1;
      const { note } = await sendNote({ action: 'add', finding: id, path: f.file, side: 'new', line, end: line, code: f.code ?? '', body });
      list.notes.push(note);
      settled(id);
    },
    dismiss: async id => { await post('/api/changes/dismiss', { key: kn(t.key), repo, finding: id }); settled(id); },
    again: async id => {
      const n = list.notes.find(x => x.id === id), now = file && S.path === n.path ? linesOf('new', n.near ?? n.line, n.near ?? n.end) : null;
      const { note } = await sendNote({ action: 'again', id, path: n.path, side: n.side, line: n.line, end: n.end, code: n.code, ...now?.code && now });
      list.notes = list.notes.map(x => (x.id === id ? note : x));
      changed();
    },
    send: () => sessionDialog(t, 'reviewnotes', `&review=${repo}`, null, { review: { repo, tree: list.tree }, path: list.worktree }),
    next: () => step(1),
    previous: () => step(-1),
    open: () => { opened(S.path); paintFile(); },
    newer: () => change(!sameFiles(newer) && S.scope === 'all' && newer.round && !newer.round.gone ? 'auto' : S.scope),
    split: () => { S.split = !S.split; localStorage.setItem('hq-review-split', S.split ? '1' : '0'); paintHead(); paintFile(); },
  };
  const fail = e => { if (e !== STALE) { said = e.message; paintHead(); } };
  async function run(work) {
    const refocus = holdFocus(box);
    try { await work(); } catch (e) { fail(e); } finally { refocus(); }
  }
  function onClick(e) {
    const { rv, id: note, line, path: name, fold, seg: which, v } = e.target.closest('[data-rv], [data-line], [data-path], [data-fold], [data-seg]')?.dataset ?? {};
    if (rv) run(() => act[rv](note));
    else if (line) run(() => startNote(Number(line), e.shiftKey));
    else if (name) run(() => go(name));
    else if (fold) run(() => { const [from, to] = fold.split('-').map(Number); for (let i = from; i <= to; i++) opened(S.path).add(i); paintFile(); });
    else if (which === 'scope' && v !== S.scope) run(() => change(v));
    else if (which === 'split' && (v === '1') !== S.split) run(act.split);
    else if (which === 'order') run(() => { S.order = v; localStorage.setItem('hq-review-order', v); paintHead(); paintList(); paintFile(); });
  }
  function onArrow(e) {
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!by || !e.target.matches('.rv-n')) return;
    const all = [...part('pane').querySelectorAll('.rv-n')];
    e.preventDefault();
    all[all.indexOf(e.target) + by]?.focus();
  }
  function onKey(e) {
    if (!box.isConnected) { removeEventListener('keydown', onKey); removeEventListener('focus', check); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing()) return;
    const work = { j: act.next, k: act.previous, s: act.split, v: list.notes && markRead }[e.key];
    if (work && list.files.length) { e.preventDefault(); run(work); }
  }

  const first = await get(query(S.scope, '?')).catch(e => { if (e === STALE || S.scope === 'auto') throw e; return get(query('auto', '?')); });
  S.path = path ?? S.path;
  use(first);
  box.innerHTML = `<section class="rv" aria-label="Review">
    <div class="rv-head"></div>
    <div class="rv-body"><nav class="rv-list" aria-label="Changed files"></nav><section class="rv-pane" aria-label="File"></section></div>
    <p class="rv-keys small muted"><kbd>j</kbd> next file, <kbd>k</kbd> previous, <kbd>s</kbd> side by side${list.notes ? ', <kbd>v</kbd> mark read. Select a line number to add a note' : ''}.</p>
    ${tools ? `<details class="k-card rv-more"><summary>More checks${(n => (n ? `: ${plural(n, 'JSON schema')} changed` : ''))(list.files.filter(f => f.path.endsWith('.schema.json')).length)}</summary><div class="stack"></div></details>` : ''}</section>`;
  shown = { id, S, check };
  box.firstElementChild.addEventListener('click', onClick);
  box.firstElementChild.addEventListener('keydown', onArrow);
  box.firstElementChild.addEventListener('input', e => { if (e.target.name === 'body') S.draft.body = e.target.value; });
  box.firstElementChild.addEventListener('submit', e => { e.preventDefault(); run(saveNote); });
  addEventListener('keydown', onKey);
  addEventListener('focus', check);
  part('more')?.addEventListener('toggle', e => { if (e.target.open) more(part('more').querySelector('.stack')).catch(fail); }, { once: true });
  paintHead();
  if (isOn(state.ctx.settings, 'taskhistory')) get('/api/evidence?key=' + kn(t.key)).then(({ evidence }) => { proof = evidence?.entries.filter(e => e.source) ?? []; if (proof.length && file) paintFile(); }, () => {});
  await go(S.path);

  /** What is not about one file: the tickets' other repos, JSON schemas, which tests to run first, repeated code. */
  async function more(root) {
    root.innerHTML = skel(2);
    const [{ contracts, patch }, tasks] = await Promise.all([get(`/api/changes/more?key=${kn(t.key)}&repo=${repo}`),
      isOn(state.ctx.settings, 'taskhistory') ? get('/api/tasks?key=' + kn(t.key)) : null]);
    root.innerHTML = '';
    const receipts = tasks?.repos[repo]?.receipts ?? [];
    if (tasks && isOn(state.ctx.settings, 'findings')) mountScout(root, receipts, patch, t.repos[repo].name, t.key);
    if (tasks) selectionPanel(root, list.files.map(f => f.path), receipts);
    mountContracts(root, contracts);
    const bundle = document.createElement('div');
    root.prepend(bundle);
    mountBundle(bundle, t, state.ctx.settings?.profile);
    if (!root.textContent.trim()) root.innerHTML = '<p class="muted">Nothing to check for this change.</p>';
  }
}
