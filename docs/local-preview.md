# Reproduce clipped controls

In a disposable test app, give the control a stable non-sensitive ID such as `export`. For optional selection add this script to the test build only, replacing the example parent origin with the exact HQ origin.

```js
// Inject the clean 40-character Git revision at build time. Never take it from the request.
const builtFrom = document.querySelector('meta[name="build-revision"]')?.content;
window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== 'http://127.0.0.1:3100' || event.data?.type !== 'hq-probe') return;
  parent.postMessage({ type: 'hq-build', nonce: event.data.nonce, sha: builtFrom }, event.origin);
});

document.addEventListener('click', event => {
  if (!event.altKey || window.parent === window) return;
  const node = event.target.closest('[id]');
  if (!node || node.closest('input, textarea, [contenteditable], [data-private]')) return;
  event.preventDefault();
  window.parent.postMessage({ type: 'hq-selection', locator: '#' + node.id }, 'http://127.0.0.1:3100');
}, true);
```

1. Serve a test page on 127.0.0.1 with a 420px toolbar inside an overflow-hidden container. Align Export to the right.
2. In Start session enter the app port, expand Preview, choose 768 and open. Confirm Export fits. Alt-click it to see the locator.
3. Switch to 360 and open again. Confirm clipping and enter the locator manually if inaccessible. Add the observation to the editable prompt and cancel to discard.
4. Remove the test script before deploying. The frame allows scripts and may make its own network requests. Use synthetic data and a server without redirects. HQ trusts no returned HTML or instructions.

Select the clean ticket worktree under Start in. Wait for the branch and build match before recording #filter, a synthetic #private locator and #export. Redact #private before saving. HQ compares a fresh answer from the frame to the local branch and HEAD at load and save. Try changing HEAD or leaving uncommitted edits before saving and check that saving stops. The nonce prevents stale responses. A trusted test app must embed the correct build metadata, which is not a signed attestation. A frame reload or failed build comparison clears the pending steps. Reopen the preview and capture fresh steps to try again.

Open the same ticket again and show the saved steps. Check the SHA, width and both remaining locators. Delete and reopen to verify removal. Each ticket has one browser-local text record. Playback never clicks controls or replays requests.

## Compare two orders endpoints without live traffic

Use a local Linux Docker engine. Pull the test runtime once with `docker pull node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f`. The runner never pulls images. Use only reviewed self-contained CommonJS bundles built from trusted code. Each must export one function and write no console output.

Run `node scripts/export-replay.mjs old-api.cjs new-api.cjs old-ui.cjs new-ui.cjs`. The first two functions receive identical synthetic paid-order queries for `/orders/export` including a page size and four rows. Return an object with an `ids` array and the response fields your clients consume. Each client function receives one such object and must return a boolean. Supply only supported versions. See `test/export-replay.test.mjs` for working examples.

Each invocation starts six disposable containers with networking off, no host mounts and a read-only root. A runner error stops the comparison. The two captures identify service bundles by content hash. Client rows list the old and new service results in that order. Check the missing or added IDs even when both clients accept the payload. Only synthetic data belongs in these adapters. No deployments are started.
