import { esc, tHref, toast } from './core.js';

const categories = ['Behavior', 'Tests', 'Configuration', 'Generated'];
function category(path) {
  if (/(^|\/)(generated|dist|vendor)\/|\.generated\.|\.min\.|-lock\.json$|\.lock$/i.test(path)) return 3;
  if (/(^|\/)(__tests__|tests?|specs?)\/|\.(test|spec)\.|Test\.java$/i.test(path)) return 1;
  if (/\.(json|ya?ml|toml|ini|properties|xml)$|(^|\/)(Dockerfile|\.env)|\.config\./i.test(path)) return 2;
  return 0;
}

export function readingOrder(files, entry) {
  return files.map(({ file }, index) => {
    const rank = file === entry ? -1 : category(file);
    return { file, index, rank, group: categories[rank] ?? 'Start here' };
  }).sort((a, b) => a.rank - b.rank);
}

export function groupFiles(nav, files) {
  const buttons = [...nav.querySelectorAll('[data-jump]')];
  if (!buttons.length) return;
  const choice = document.createElement('select');
  choice.className = 'k-select';
  choice.setAttribute('aria-label', 'First file to review');
  choice.innerHTML = '<option value="">Suggested order</option>' +
    files.map(({ file }, i) => `<option value="${i}">Start at ${esc(file)}</option>`).join('');
  function reorder() {
    const entry = files[choice.value]?.file;
    nav.replaceChildren(choice);
    let previous;
    for (const { index, group } of readingOrder(files, entry)) {
      if (previous !== group) {
        const header = document.createElement('strong');
        header.textContent = group;
        nav.append(header);
        previous = group;
      }
      nav.append(buttons[index]);
    }
  }
  choice.onchange = reorder;
  reorder();
}

export function reviewOrder(repos, order) {
  const rank = r => order.includes(r.name) ? order.indexOf(r.name) : order.length;
  return repos.filter(r => r.state.branch).sort((a, b) => rank(a) - rank(b));
}

export function mountBundle(root, ticket, profile) {
  const key = 'hq-bundle:' + JSON.stringify([profile, ticket.n, ticket.key]);
  let order = [];
  try {
    const stored = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(stored)) order = stored;
  } catch { /* use ticket order */ }
  const repos = reviewOrder(ticket.repos, order);
  if (repos.length < 2) return;
  root.innerHTML = `<section class="k-card"><b>Review together</b>
    <p>Read the producer before its consumers. Approve each PR separately.</p><ol></ol>
    <a href="${tHref(ticket.key, 'tests')}">Shared acceptance checklist</a></section>`;
  const list = root.querySelector('ol');
  function paint() {
    list.innerHTML = repos.map((r, index) => {
      const links = (r.remote?.status?.prs ?? []).filter(p => /^https?:\/\//i.test(p.url)).map(p =>
        `<a href="${esc(p.url)}" target="_blank" rel="noopener">PR #${esc(p.id)} · ${esc(p.state)}</a>`);
      return `<li><a href="${tHref(ticket.key, 'changes/' + ticket.repos.indexOf(r))}">${esc(r.name)}</a>
        ${links.join(' · ') || 'No linked PR'}
        ${index ? `<button type="button" class="k-btn sm" data-up="${index}">Move earlier</button>` : ''}</li>`;
    }).join('');
  }
  list.onclick = e => {
    const pos = Number(e.target.dataset.up);
    if (!pos) return;
    repos.splice(pos - 1, 0, repos.splice(pos, 1)[0]);
    paint();
    try { localStorage.setItem(key, JSON.stringify(repos.map(r => r.name))); }
    catch { toast('Review order is available only on this page.', 'error'); }
  };
  paint();
}
