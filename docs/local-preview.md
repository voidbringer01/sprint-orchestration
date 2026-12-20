# Reproduce clipped controls

In a disposable test app, give the control a stable non-sensitive ID such as `export`. For optional selection add this script to the test build only, replacing the example parent origin with the exact HQ origin.

```js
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

For a local walkthrough, record #filter, a synthetic #private field and #export. Redact #private before saving and enter the tested build SHA. Open the same ticket again and show the saved steps. Check the SHA, width and both remaining locators. Delete and reopen to verify removal. Each ticket has one browser-local text record. The SHA is self-reported. Playback never clicks controls or replays requests.
