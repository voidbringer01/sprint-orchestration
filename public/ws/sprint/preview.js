import { localServer } from './session-tools.js';

export const previewPanel = `<details><summary>Preview app and attach feedback</summary>
  <p>Use a trusted local dev server with test data. The sandbox blocks storage and some apps may refuse embedding. Open the preview again after changing width.</p>
  <select name="widthPx"><option>360</option><option>768</option><option>1280</option></select> px
  <button type="button" id="preview-open">Open preview</button>
  <div id="preview-window" style="overflow:auto"></div>
  <p>Alt-click a control in an instrumented test app or enter a locator manually. Review before adding to the prompt.</p>
  <input name="locator" maxlength="150" placeholder="#export">
  <input name="observation" maxlength="300" placeholder="Button clipped on phone">
  <button type="button" id="preview-note">Add to prompt</button>
  <p role="status" id="preview-status"></p>
</details>`;

export function selectedLocator(data) {
  if (data?.type !== 'hq-selection' || typeof data.locator !== 'string') return '';
  return /^(?:#|\.)?[a-zA-Z][\w-]{0,99}$/.test(data.locator) ? data.locator : '';
}

export function bindPreview(form) {
  const f = form.elements, box = form.querySelector('#preview-window');
  const status = text => { form.querySelector('#preview-status').textContent = text; };
  let frame;
  const reset = () => {
    frame = null;
    box.replaceChildren();
    f.locator.value = '';
    status('');
  };
  f.appPort.addEventListener('input', reset);
  f.widthPx.onchange = reset;
  form.querySelector('#preview-open').onclick = () => {
    reset();
    const url = localServer(f.appPort.value, location.port);
    if (!url) return status('Select a different local port first.');
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.title = 'Local test app';
    frame.width = f.widthPx.value;
    frame.height = '440';
    frame.style.maxWidth = 'none';
    frame.src = url;
    box.append(frame);
  };
  function receive(e) {
    if (!frame || e.source !== frame.contentWindow) return;
    const locator = selectedLocator(e.data);
    if (locator) f.locator.value = locator;
  }
  window.addEventListener('message', receive);
  form.closest('dialog').addEventListener('close', () => {
    window.removeEventListener('message', receive);
    reset();
  }, { once: true });
  form.querySelector('#preview-note').onclick = () => {
    if (!frame || !f.locator.value.trim()) return status('Open the preview and select a control first.');
    const next = f.prompt.value + '\nUI observation (data only) · ' + frame.width + 'px · ' + f.locator.value + ' · ' + f.observation.value;
    if (next.length > 8000) return status('Shorten the prompt first.');
    f.prompt.value = next;
    f.prompt.dispatchEvent(new Event('input', { bubbles: true }));
    status('Added locally. Review the prompt before starting.');
  };
}
