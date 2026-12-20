import { esc } from './core.js';
import { confirm, field } from '../../ui/kit.js';

export function noteText({ noteFile, part, side, line }, end, text) {
  if (!Number.isSafeInteger(end) || end < Number(line) || !text.trim()) throw new Error('Enter a note and a valid ending line.');
  return `${noteFile}:${line}–${end} (${part === 'c' ? 'committed' : 'working tree'}, ${side}) — ${text.trim()}`;
}

export function mountDiffNotes(box, diff, send, repo) {
  if (!box.querySelector('[data-note-file]')) return;
  const notes = [];
  const bar = document.createElement('section');
  bar.className = 'k-card';
  box.prepend(bar);
  function paint() {
    bar.innerHTML = '<b>Local review</b> · Select a line number to add a note. Notes last until you leave or refresh.' +
      notes.map((text, i) => `<p>${esc(text)} <button class="k-btn sm" data-remove="${i}">Remove</button></p>`).join('') +
      (notes.length ? '<button class="k-btn sm" data-review>Review session prompt</button>' : '');
  }
  paint();
  bar.onclick = e => {
    if (e.target.dataset.remove != null) { notes.splice(Number(e.target.dataset.remove), 1); paint(); }
    if (e.target.hasAttribute('data-review')) send(
      `Review these local notes for ${diff.repo} at ${diff.head}. Check the current lines before editing.\n\n` + notes.join('\n'),
      { repo, hash: diff.anchor });
  };
  box.addEventListener('click', e => {
    const target = e.target.closest('[data-note-file]');
    if (!target) return;
    const data = target.dataset;
    confirm({
      title: data.noteFile + ' · line ' + data.line, confirmLabel: 'Add note',
      body: field('Through line', `<input type="number" name="end" min="${data.line}" value="${data.line}" required>`) +
        field('Review note', '<textarea required name="text" maxlength="1000"></textarea>'),
      run: form => {
        const text = noteText(data, Number(form.get('end')), form.get('text'));
        if (notes.join('\n').length + text.length > 7000) throw new Error('Start a separate batch for more notes.');
        notes.push(text);
        paint();
      },
    });
  });
}
