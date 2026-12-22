import { esc } from '../../ui/kit.js';
import { isOn } from '../../shell/features.js';
import { folderNote, isOpen, planField, planBucket, todayStr, setLinkKey } from './model.js';
import { S, load, mods, call, colls, collOf, itemsOf, titleOf, openItems, overdueCount, todayCount, defaultList, itemHref, collHref, copy, vaultPage, vaultCommands } from './data.js';
import { listPage, newPage } from './list.js';
import { learnPage, reviewPage, dueCount } from './learn.js';

document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/ws/notes/notes.css' }));

const QUICK_KEY = 'hq.notes.quickTarget';

async function quickAdd(ctx) {
  try { await load(); } catch (e) { ctx.toast(e.message, 'error'); return; }
  const lists = colls().filter(c => c.kind !== 'learning' && !c.readOnly);
  if (!lists.length) return;
  const last = localStorage.getItem(QUICK_KEY);
  const done = ctx.confirm({
    title: 'Quick add', confirmLabel: 'Add',
    body: `<label class="k-field">Text<input name="text" autocomplete="off" required placeholder="Type, Tab picks the list, Enter adds"></label>
      <label class="k-field">List<select name="list">${lists.map(c => `<option value="${esc(c.id)}" ${c.id === last ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <p class="k-meta">Adds one entry per line to the list's items.json in ${esc(S.data.dataDir)}.</p>`,
    run: async form => {
      const c = collOf(form.get('list')), { util } = await mods();
      const lines = util.pastedLines(form.get('text'));
      if (!lines.length) throw new Error('Type something first.');
      localStorage.setItem(QUICK_KEY, c.id);
      const key = c.fields.find(f => f.primary).id;
      if (lines.length === 1) await call('item:create', c.id, { [key]: lines[0] });
      else await call('item:createMany', c.id, lines.map(l => ({ [key]: l })));
      return { c };
    },
  });
  const dlg = document.querySelector('#k-dialog'), text = dlg.querySelector('[name=text]'), list = dlg.querySelector('[name=list]');
  text.focus();
  text.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    list.selectedIndex = (list.selectedIndex + (e.shiftKey ? -1 : 1) + list.options.length) % list.options.length;
  });
  const out = await done;
  if (!out?.c) return;
  ctx.toast(`Added to ${out.c.name}.`);
  ctx.refreshMenu();
  S.rerender?.();
}

function moveAllToToday(ctx) {
  const c = colls().find(x => planField(x));
  if (!c) return;
  const f = planField(c), today = todayStr();
  const late = openItems(c).filter(i => planBucket(i.values[f.id]) === 'overdue');
  if (!late.length) { ctx.toast('Nothing carried over.'); return; }
  return ctx.confirm({
    title: 'Move all to today', confirmLabel: 'Move all',
    body: `<p class="k-meta">Writes ${esc(f.name)} = ${today} for each entry in ${esc(c.name)}:</p><pre>${esc(late.map(i => `${titleOf(c, i)}  (${i.values[f.id]})`).join('\n'))}</pre>`,
    run: async () => {
      for (const i of late) await call('item:update', c.id, i.id, { [f.id]: today });
      return `${late.length} moved to today.`;
    },
  }).then(r => { if (r) { ctx.refreshMenu(); S.rerender?.(); } });
}

const reload = ctx => load(true).then(() => { ctx.refreshMenu(); S.rerender?.(); });

export default {
  id: 'notes',
  title: 'Notes',
  icon: 'notes',
  context: ctx => ['Personal', folderNote(S.data?.dataDir, ctx.settings.workspace)].filter(Boolean).join(' · '),
  primary: { label: 'Quick add', href: '#/notes/quick' },
  async init(ctx) {
    setLinkKey(ctx.settings.instance?.projectKey);
    addEventListener('keydown', e => {
      if (e.ctrlKey && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && !document.querySelector('dialog[open]')) { e.preventDefault(); quickAdd(ctx); }
    });
    document.addEventListener('click', e => {
      if (e.target.closest?.('a[href="#/notes/quick"]')) { e.preventDefault(); quickAdd(ctx); }
    }, true);
    ctx.on('visible', () => { if (location.hash.startsWith('#/notes')) reload(ctx).catch(() => {}); });
  },
  async menu(ctx) {
    try { await load(); } catch { return [{ label: 'Notes', items: [{ label: 'Unavailable', href: '#/notes/list' }] }]; }
    const of = kind => colls().filter(c => c.kind === kind);
    const due = await dueCount().catch(() => 0);
    return [
      { label: 'Lists', items: [...of('list').map(c => ({ label: c.name, href: collHref(c), count: todayCount(c) || null, warn: overdueCount(c) > 0 })), { label: '+ New list', href: '#/notes/new/list' }] },
      { label: 'Topics', items: [...of('topic').map(c => ({ label: c.name, href: collHref(c), count: openItems(c).length || null })), { label: '+ New topic', href: '#/notes/new/topic' }] },
      { label: 'Private', items: [...isOn(ctx.settings, 'vault') ? [{ label: 'Vault', href: '#/notes/vault' }] : [], { label: 'Learning', href: '#/notes/learn', count: due || null, warn: due > 0 }] },
    ];
  },
  async commands(ctx) {
    try { await load(); } catch { return []; }
    const { util } = await mods();
    const entries = colls().flatMap(c => itemsOf(c.id).map(i => ({
      label: titleOf(c, i),
      hint: `${c.name}${isOpen(c, i) ? '' : ' · done'} · ${util.itemSearchText(c, i).replace(/\s+/g, ' ').slice(0, 400)}`,
      run: () => ctx.go(itemHref(c, i)),
    })));
    const docs = colls().filter(c => c.overview?.documents?.length).map(c => ({ label: `${c.name}: documents`, hint: c.overview.documents.map(d => d.name).join(' '), run: () => ctx.go(collHref(c)) }));
    const questions = collOf('questions-team');
    return [
      { label: 'Quick add', hint: 'Ctrl Shift A', run: () => quickAdd(ctx) },
      { label: 'Move carried-over tasks to today', run: () => moveAllToToday(ctx) },
      ...(questions ? [{ label: 'Copy questions for the team', run: () => copy(util.formatListAsText(questions, openItems(questions)), 'Questions', ctx.toast) }] : []),
      { label: 'Reload notes from disk', run: () => reload(ctx).then(() => ctx.toast('Notes reloaded.'), e => ctx.toast(e.message, 'error')) },
      ...await vaultCommands(ctx).catch(() => []),
      ...docs, ...entries,
    ];
  },
  pages: {
    list: listPage,
    learn: learnPage,
    review: reviewPage,
    new: newPage,
    vault: vaultPage,
    quick: (el, params, ctx) => { location.replace(collHref(defaultList() ?? { id: 'todo' })); quickAdd(ctx); },
  },
  pageTitles: { list: 'To-do', learn: 'Learning', review: 'Review', new: 'New', vault: 'Vault', quick: 'Quick add' },
};
