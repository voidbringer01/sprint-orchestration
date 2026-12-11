import { Worker } from 'node:worker_threads';

// Starting a process blocks the calling thread (CreateProcess plus the virus scan, 20–60 ms each on Windows);
// hundreds of git calls at start froze the server for seconds. A worker thread takes that off the event loop.
const SOURCE = `
const { parentPort } = require('node:worker_threads');
const { execFile } = require('node:child_process');
parentPort.on('message', ({ id, file, args, opts, input }) => {
  let child;
  try {
    child = execFile(file, args, opts, (err, stdout, stderr) => parentPort.postMessage({ id, stdout, stderr,
      err: err ? { message: err.message, code: err.code, killed: err.killed, signal: err.signal } : null }));
  } catch (e) { parentPort.postMessage({ id, stdout: '', stderr: '', err: { message: e.message, code: e.code } }); return; }
  if (input != null) child.stdin.end(input);
});`;

let worker = null;
let seq = 0;
const waiting = new Map();

function start() {
  worker = new Worker(SOURCE, { eval: true });
  worker.unref();
  worker.on('message', m => {
    const done = waiting.get(m.id);
    waiting.delete(m.id);
    if (!waiting.size) worker?.unref();
    done?.(m);
  });
  worker.on('error', e => {
    worker = null;
    for (const done of waiting.values()) done({ stdout: '', stderr: '', err: { message: `process worker failed: ${e.message}` } });
    waiting.clear();
  });
  return worker;
}

/** execFile run from the worker thread: resolves { stdout, stderr }, rejects an Error with code, killed and stderr. */
export function execFileOff(file, args, opts = {}, input = null) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, ({ stdout, stderr, err }) => err
      ? reject(Object.assign(new Error(err.message), { code: err.code, killed: err.killed, signal: err.signal, stdout, stderr }))
      : resolve({ stdout, stderr }));
    const w = worker ?? start();
    w.ref();
    w.postMessage({ id, file, args, opts, input });
  });
}
