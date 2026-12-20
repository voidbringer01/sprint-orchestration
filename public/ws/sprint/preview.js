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
  <fieldset><legend>Local walkthrough · no screenshots or values</legend>
    <input name="buildSha" placeholder="Tested Git SHA" maxlength="40">
    <button type="button" id="step-add">Record selected control</button>
    <button type="button" id="step-clear">Discard steps</button>
    <ol id="steps"></ol>
    <button type="button" id="step-save">Save reviewed steps</button>
    <button type="button" id="step-play">Show saved walkthrough</button>
    <button type="button" id="step-delete">Delete saved walkthrough</button>
    <pre id="playback" class="cmd"></pre>
  </fieldset>
  <p role="status" id="preview-status"></p>
</details>`;

export function selectedLocator(data) {
  if (data?.type !== 'hq-selection' || typeof data.locator !== 'string') return '';
  return /^(?:#|\.)?[a-zA-Z][\w-]{0,99}$/.test(data.locator) ? data.locator : '';
}

export function walkthrough(sha, width, steps) {
  if (!/^[a-f0-9]{7,40}$/i.test(sha) || !steps.length || !['360', '768', '1280'].includes(width)) return null;
  if (steps.some(locator => !selectedLocator({ type: 'hq-selection', locator }))) return null;
  return ['Reported revision ' + sha + ' · ' + width + 'px', ...steps.map((s, i) => (i + 1) + '. Select ' + s)].join('\n');
}

export function bindPreview(form, key) {
  const f = form.elements, box = form.querySelector('#preview-window');
  const status = text => { form.querySelector('#preview-status').textContent = text; };
  const storage = 'hq.walkthrough.' + key;
  const playback = form.querySelector('#playback'), list = form.querySelector('#steps');
  const steps = [];
  function show() {
    list.replaceChildren();
    steps.forEach((locator, i) => {
      const li = document.createElement('li'), remove = document.createElement('button');
      li.textContent = locator + ' ';
      remove.type = 'button';
      remove.textContent = 'Redact';
      remove.onclick = () => { steps.splice(i, 1); show(); };
      li.append(remove);
      list.append(li);
    });
  }
  function clear() {
    steps.length = 0;
    show();
  }
  form.querySelector('#step-clear').onclick = clear;
  form.querySelector('#step-add').onclick = () => {
    if (!frame || !selectedLocator({ type: 'hq-selection', locator: f.locator.value })) return status('Select a simple, non-sensitive identifier first.');
    steps.push(f.locator.value);
    show();
  };
  for (const action of ['save', 'play', 'delete']) {
    form.querySelector('#step-' + action).onclick = () => {
      try {
        if (action === 'save') {
          const text = walkthrough(f.buildSha.value.trim(), frame?.width, steps);
          if (!text) return status('Enter the tested commit and capture at least one step.');
          if (!window.confirm('Save or replace this local walkthrough? Check for sensitive identifiers.\n\n' + text)) return;
          localStorage.setItem(storage, text);
        }
        if (action === 'delete') localStorage.removeItem(storage);
        playback.textContent = localStorage.getItem(storage) || 'No saved steps.';
        status('');
      } catch { status('Local storage unavailable.'); }
    };
  }
  let frame;
  const reset = () => {
    clear();
    f.buildSha.value = '';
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
