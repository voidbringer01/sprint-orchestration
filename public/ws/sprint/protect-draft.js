export function protectDraft(card) {
  const resume = document.createElement('button');
  resume.type = 'button';
  resume.className = 'k-btn';
  resume.hidden = true;
  resume.textContent = 'Allow live refresh and discard unsaved input';
  const clear = () => {
    delete card.dataset.pendingDraft;
    resume.hidden = true;
    card.dispatchEvent(new Event('draft-released', { bubbles: true }));
  };
  const dirty = () => {
    card.dataset.pendingDraft = 'true';
    resume.hidden = false;
  };
  card.addEventListener('input', dirty);
  card.addEventListener('change', dirty);
  resume.onclick = clear;
  card.append(resume);
  return clear;
}
