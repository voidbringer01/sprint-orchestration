import { localServer } from './session-tools.js';

export const previewPanel = `<details class="k-form"><summary>Preview app and attach feedback</summary>
  <p>Use a trusted local dev server with test data. The sandbox blocks storage and some apps may refuse embedding. Open the preview again after changing width.</p>
  <label class="k-field">Width in px<select name="widthPx"><option>360</option><option>768</option><option>1280</option></select></label>
  <button type="button" class="k-btn" id="preview-open">Open preview</button>
  <div id="preview-window" style="overflow:auto"></div>
  <p>Alt-click a control in an instrumented test app or enter a locator manually. Review before adding to the prompt.</p>
  <label class="k-field">Control<input name="locator" maxlength="150" placeholder="#export"></label>
  <label class="k-field">What you saw<input name="observation" maxlength="300" placeholder="Button clipped on phone"></label>
  <button type="button" class="k-btn" id="preview-note">Add to prompt</button>
  <fieldset><legend>Local walkthrough · no screenshots or values</legend>
    <p>Choose the app’s ticket worktree. Saving requires a clean commit and a test app that reports its build revision.</p>
    <label class="k-field">Build revision<input name="buildSha" readonly placeholder="Waiting for build revision" maxlength="40"></label>
    <button type="button" class="k-btn" id="step-add">Record selected control</button>
    <button type="button" class="k-btn" id="step-clear">Discard steps</button>
    <ol id="steps"></ol>
    <button type="button" class="k-btn" id="step-save">Save reviewed steps</button>
    <button type="button" class="k-btn" id="step-play">Show saved walkthrough</button>
    <button type="button" class="k-btn" id="step-delete">Delete saved walkthrough</button>
    <pre id="playback" class="cmd"></pre>
  </fieldset>
  <p role="status" id="preview-status"></p>
</details>`;

export function selectedLocator(data) {
  if (data?.type !== 'hq-selection' || typeof data.locator !== 'string') return '';
  return /^(?:#|\.)?[a-zA-Z][\w-]{0,99}$/.test(data.locator) ? data.locator : '';
}

export function walkthrough(sha, width, steps, branch) {
  if (!/^[a-f0-9]{7,40}$/i.test(sha) || !steps.length || !['360', '768', '1280'].includes(width)) return null;
  if (steps.some(locator => !selectedLocator({ type: 'hq-selection', locator }))) return null;
  return [(branch ? 'Build matched ' + branch + ' at ' : 'Reported revision ') + sha + ' · ' + width + 'px', ...steps.map((s, i) => (i + 1) + '. Select ' + s)].join('\n');
}

export function matchesBuild(data, nonce, target) {
  return !!nonce && data?.type === 'hq-build' && data.nonce === nonce && target?.dirty === 0 &&
    /^[a-f0-9]{40}$/.test(data.sha) && data.sha === target.head;
}

export function bindPreview(form, key, inspect) {
  const f = form.elements, box = form.querySelector('#preview-window');
  const status = text => { form.querySelector('#preview-status').textContent = text; };
  const storage = 'hq.walkthrough.' + key;
  const playback = form.querySelector('#playback'), list = form.querySelector('#steps');
  const steps = [];
  let verified, pending;
  const server = form.querySelector('#ss-server');
  function probe() {
    if (!frame || pending) return Promise.resolve(null);
    return new Promise(resolve => {
      const nonce = crypto.randomUUID();
      const timer = setTimeout(() => finish(null), 4000);
      function finish(value) {
        clearTimeout(timer);
        pending = null;
        resolve(value);
      }
      pending = { nonce, finish };
      frame.contentWindow.postMessage({ type: 'hq-probe', nonce }, '*');
    });
  }
  async function check() {
    const [reply, target] = await Promise.all([probe(), inspect().catch(() => null)]);
    return reply && matchesBuild(reply.data, reply.nonce, target) ? target : null;
  }
  function show() {
    list.replaceChildren();
    steps.forEach((locator, i) => {
      const li = document.createElement('li'), remove = document.createElement('button');
      li.textContent = locator + ' ';
      remove.type = 'button';
      remove.className = 'k-btn sm';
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
    form.querySelector('#step-' + action).onclick = async () => {
      try {
        if (action === 'save') {
          if (pending) return status('Checking the current build. Wait for the result.');
          const first = verified;
          if (!first || !steps.length) return status('Open a matching build and capture at least one step.');
          const last = await check();
          if (verified !== first || !last || first.path !== last.path || first.head !== last.head || first.branch !== last.branch) {
            if (verified === first) reset();
            return status('Build changed or unavailable. Reopen the preview before saving.');
          }
          const text = walkthrough(last.head, frame?.width, steps, last.branch);
          if (!text) return status('Capture at least one step.');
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
    pending?.finish(null);
    verified = null;
    server.textContent = '';
    clear();
    f.buildSha.value = '';
    frame = null;
    box.replaceChildren();
    f.locator.value = '';
    status('');
  };
  f.appPort.addEventListener('input', reset);
  f.folder.addEventListener('change', reset);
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
    const opened = frame;
    // Each navigation invalidates the previous document’s proof and captured controls.
    let generation = 0;
    frame.onload = async () => {
      if (opened !== frame) return;
      const load = ++generation;
      pending?.finish(null);
      verified = null;
      f.buildSha.value = '';
      f.locator.value = '';
      clear();
      server.textContent = 'Checking ' + url;
      const match = await check();
      if (opened !== frame || load !== generation) return;
      verified = match;
      f.buildSha.value = match?.head ?? '';
      server.textContent = url + (match ? ' · Build matched ' + match.branch + ' at ' + match.head.slice(0, 12) : ' · Build unverified. Check the worktree and test app integration.');
    };
    box.append(frame);
  };
  function receive(e) {
    if (!frame || e.source !== frame.contentWindow) return;
    if (pending && e.data?.type === 'hq-build' && e.data.nonce === pending.nonce) {
      pending.finish({ data: e.data, nonce: pending.nonce });
      return;
    }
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
