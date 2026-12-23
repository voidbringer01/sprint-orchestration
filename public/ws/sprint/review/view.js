// The review screen: a ticket's change in one repo, one file at a time. The list of files and the file on the screen stay
// as they are while an agent works on; check() only offers the newer version.
import { btn, chip, esc, get, seg, skel, state, tHref, kn, STALE } from '../core.js';
import { holdFocus } from '../../../ui/kit.js';
import { isOn } from '../../../shell/features.js';
import { mountBundle } from '../review-bundle.js';
import { mountContracts } from '../contracts.js';
import { selectionPanel } from '../test-selection.js';
import { mountScout } from '../maintenance.js';
import { fileHtml } from './code.js';

const GROUPS = ['Read closely', 'Then check', 'Skim'];
const SCOPES = { all: 'All changes', local: 'Not committed' };
const EMPTY = { all: 'No changes against the base branch.', local: 'Everything is committed.' };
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
  const S = shown?.id === id ? shown.S : { scope: 'all', order: localStorage.getItem('hq-review-order') ?? 'guided', split: localStorage.getItem('hq-review-split') === '1', open: new Map() };
  const query = (scope, more = '') => `/api/changes${more}key=${kn(t.key)}&repo=${repo}&scope=${scope}`;
  let list, newer = null, checking = false, files, file;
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

  function use(fresh) {
    list = fresh;
    newer = null;
    files = new Map();
    if (!list.files.some(f => f.path === S.path)) S.path = listed()[0]?.path ?? null;
  }

  function paintHead() {
    part('head').innerHTML = `<div class="rv-title"><b class="mono">${esc(list.branch)}</b>
        <span class="muted">${list.baseRef ? `against ${esc(list.baseRef)}` : 'no base branch found'} · ${plural(list.files.length, 'file')}</span>
        ${list.log.length ? `<details><summary>${plural(list.log.length, 'commit')}</summary><pre class="mono">${esc(list.log.join('\n'))}</pre></details>` : ''}</div>
      <div class="rv-tools">${list.worktree ? seg('scope', SCOPES, S.scope) : ''}${seg('order', { guided: 'Guided', path: 'By path' }, S.order)}${seg('split', { 0: 'One column', 1: 'Side by side' }, S.split ? '1' : '0')}</div>
      <p class="rv-say" role="status">${newer ? `The files changed after this was loaded. ${btn('Show the new version', { sm: true, attrs: 'data-rv="newer"' })}` : ''}</p>`;
  }

  const item = f => `<button type="button" class="rv-file" data-path="${esc(f.path)}" title="${esc(f.path)}" aria-current="${f.path === S.path}"><b>${esc(nameOf(f.path))}</b>
    <small>${counts(f)}${f.status === 'modified' ? '' : ` ${esc(STATUS[f.status].toLowerCase())}`}</small></button>`;
  function paintList() {
    const all = listed(), group = (title, items) => (items.length ? `<div><h3>${esc(title)}</h3>${items.map(item).join('')}</div>` : '');
    part('list').innerHTML = (S.order === 'guided' ? GROUPS.map((g, i) => group(g, all.filter(f => f.group === i))).join('') : group('By path', all)) +
      (list.left.length ? `<div><h3>Not shown</h3><p class="small muted">Too large, or a repository of its own: ${list.left.map(f => `<code>${esc(f)}</code>`).join(', ')}</p></div>` : '');
  }

  function code(f) {
    const { lines, binary, hidden } = file.file;
    const say = html => `<div class="rv-empty">${html}</div>`;
    if (f.skim && !S.open.has(f.path)) return say(`<p>${SKIM[f.skim]}${f.skim === 'renamed' ? ` It was <code>${esc(f.oldPath)}</code>.` : ''}</p>${btn('Show the change', { attrs: 'data-rv="open"' })}`);
    if (binary) return say('<p>This is a binary file, so there are no lines to show.</p>');
    if (hidden) return say(`<p>${plural(hidden, 'line')}: too long to show here. Open the file in your editor.</p>`);
    if (!lines.length) return say('<p>No line changed, only the name, the mode or an empty file.</p>');
    return `<div class="rv-code">${fileHtml({ path: f.path, lines, whole: file.whole, split: S.split, open: S.open.get(f.path) })}</div>`;
  }
  function paintFile() {
    part('body').toggleAttribute('data-split', S.split);
    const f = list.files.find(x => x.path === S.path), i = at();
    if (!f) { part('pane').innerHTML = `<div class="rv-empty"><p>${S.scope === 'all' && !list.baseRef ? 'HQ found no base branch on origin to compare this branch with.' : EMPTY[S.scope]}</p></div>`; return; }
    part('pane').innerHTML = `<header><div class="rv-name"><h2>${esc(nameOf(f.path))}</h2>
        ${f.status === 'modified' ? '' : chip(STATUS[f.status])}${f.local ? chip('Not committed', 'attn') : ''}
        <div class="mono small muted">${esc(dirOf(f.path))}${f.oldPath !== f.path && f.skim !== 'renamed' ? ` was ${esc(f.oldPath)}` : ''}</div></div>
      ${btn('Previous', { sm: true, attrs: `data-rv="previous" title="k" ${i > 0 ? '' : 'disabled'}` })}${btn('Next', { sm: true, attrs: `data-rv="next" title="j" ${i < list.files.length - 1 ? '' : 'disabled'}` })}</header>
      ${file ? code(f) : `<div class="rv-empty">${skel(3)}</div>`}`;
  }

  /** Shows a file: at once when its lines are here, else when they come, unless the reader went on to another one. */
  async function go(name) {
    S.path = name;
    onPath(name);
    paintList();
    part('list').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
    if (name === null) return paintFile();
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
    S.scope = scope;
    S.open.clear();
    use(fresh);
    paintHead();
    await go(S.path);
  }
  /** Asks whether the files changed. Commits alone change no line, so they only update the list. */
  async function check() {
    if (!box.isConnected || checking || document.hidden) return;
    checking = true;
    try {
      const fresh = await get(query(S.scope, '?'));
      if (fresh.tree === list.tree && fresh.files.length === list.files.length) { list = fresh; newer = null; } else newer = fresh;
      const refocus = holdFocus(box);
      paintHead();
      paintList();
      refocus();
    } catch { /* the next check, or the next file, says what is wrong */ } finally { checking = false; }
  }

  const act = {
    next: () => step(1),
    previous: () => step(-1),
    open: () => { opened(S.path); paintFile(); },
    newer: () => { S.open.clear(); use(newer); paintHead(); return go(S.path); },
    split: () => { S.split = !S.split; localStorage.setItem('hq-review-split', S.split ? '1' : '0'); paintHead(); paintFile(); },
  };
  const fail = e => { if (e !== STALE) part('say').textContent = e.message; };
  async function run(work) {
    const refocus = holdFocus(box);
    try { await work(); } catch (e) { fail(e); } finally { refocus(); }
  }
  function onClick(e) {
    const { rv, path: name, fold, seg: which, v } = e.target.closest('[data-rv], [data-path], [data-fold], [data-seg]')?.dataset ?? {};
    if (rv) run(act[rv]);
    else if (name) run(() => go(name));
    else if (fold) run(() => { const [from, to] = fold.split('-').map(Number); for (let i = from; i <= to; i++) opened(S.path).add(i); paintFile(); });
    else if (which === 'scope' && v !== S.scope) run(() => change(v));
    else if (which === 'split' && (v === '1') !== S.split) run(act.split);
    else if (which === 'order') run(() => { S.order = v; localStorage.setItem('hq-review-order', v); paintHead(); paintList(); paintFile(); });
  }
  function onKey(e) {
    if (!box.isConnected) { removeEventListener('keydown', onKey); removeEventListener('focus', check); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing()) return;
    const work = { j: act.next, k: act.previous, s: act.split }[e.key];
    if (work && list.files.length) { e.preventDefault(); run(work); }
  }

  const first = await get(query(S.scope, '?')).catch(e => { if (S.scope === 'all') throw e; S.scope = 'all'; return get(query('all', '?')); });
  S.path = path ?? S.path;
  use(first);
  box.innerHTML = `<section class="rv" aria-label="Review">
    <div class="rv-head"></div>
    <div class="rv-body"><nav class="rv-list" aria-label="Changed files"></nav><section class="rv-pane" aria-label="File"></section></div>
    <p class="rv-keys small muted"><kbd>j</kbd> next file, <kbd>k</kbd> previous, <kbd>s</kbd> side by side.</p>
    ${tools ? `<details class="k-card rv-more"><summary>More checks${(n => (n ? `: ${plural(n, 'JSON schema')} changed` : ''))(list.files.filter(f => f.path.endsWith('.schema.json')).length)}</summary><div class="stack"></div></details>` : ''}</section>`;
  shown = { id, S, check };
  box.firstElementChild.addEventListener('click', onClick);
  addEventListener('keydown', onKey);
  addEventListener('focus', check);
  part('more')?.addEventListener('toggle', e => { if (e.target.open) more(part('more').querySelector('.stack')).catch(fail); }, { once: true });
  paintHead();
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
