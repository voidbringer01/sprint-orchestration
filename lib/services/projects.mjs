// Several projects in one HQ: each has its own workspace folder and its own server process and port. The main server keeps
// the list in its .config/projects.json and starts the others; every server reads that list, so each shows the same Today.
import { fork } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { readJson, writeJson } from '../json-file.mjs';
import { insideRoot } from '../repos.mjs';
import { loadSettings } from '../settings.mjs';
import { byUrgency } from '../ws/today/routes.mjs';

// Paths and keys of one workspace: another project must not get them from the server that starts it.
const OWN_ENV = ['HQ_DIR', 'HQ_SETTINGS', 'HQ_SECRETS', 'HQ_REPOS_ROOT', 'HQ_WORKTREES', 'HQ_NOTES_DATA', 'HQ_VAULT', 'HQ_PROJECT_KEY', 'HQ_MOCK_PORT'];
const ANSWER_MS = 4000, START_MS = 20_000;

const free = port => new Promise(ok => {
  const s = createServer().once('error', () => ok(false)).listen(port, '127.0.0.1', () => s.close(() => ok(true)));
});
const overlap = (a, b) => insideRoot(join(a, 'x'), b) || insideRoot(join(b, 'x'), a);
/** The project key; the folder name before setup, or when that project's settings are damaged: it must not break Today in the others. */
function nameOf(dir) {
  try { return loadSettings(join(dir, '.config', 'settings.json')).instance.projectKey || basename(dir); } catch { return basename(dir); }
}
const urlOf = port => `http://127.0.0.1:${port}/`;

export function createProjects({ hq, app, port, httpError, main = { dir: process.env.HQ_MAIN_DIR ?? hq, port: Number(process.env.HQ_MAIN_PORT ?? port) } }) {
  const file = join(main.dir, '.config', 'projects.json');
  const children = new Map(); // port -> process
  const isMain = main.port === port;

  let askedAt = 0;

  const others = () => readJson(file, { projects: [] }).projects;
  const save = projects => writeJson(file, { projects });
  const list = () => [main, ...others()].map(p => ({ dir: p.dir, port: p.port, url: urlOf(p.port), current: p.port === port, main: p.port === main.port, name: nameOf(p.dir) }));

  function start(p) {
    const env = { ...process.env, HQ_WORKSPACE: p.dir, PORT: String(p.port), HQ_MAIN_DIR: main.dir, HQ_MAIN_PORT: String(main.port), HQ_LEGACY_ENV: 'off' };
    for (const name of OWN_ENV) delete env[name];
    const child = fork(join(app, 'server.mjs'), [], { cwd: app, env });
    children.set(p.port, child);
    child.on('error', e => console.warn(`[projects] ${p.dir}: ${e.message}`));
    child.on('exit', code => {
      if (children.get(p.port) !== child) return;
      children.delete(p.port);
      console.warn(`[projects] ${p.dir} stopped (exit code ${code}). Restart Sprint HQ to start it again.`);
    });
  }

  /** The server shuts itself down when its channel closes, also when this process was killed. */
  function stop(p) {
    const child = children.get(p.port);
    children.delete(p.port);
    if (child?.connected) child.disconnect();
  }

  async function ask(p, path, options) {
    const r = await fetch(urlOf(p.port) + path, { signal: AbortSignal.timeout(ANSWER_MS), ...options });
    const body = await r.json();
    if (!r.ok) throw httpError(r.status, body.error);
    return body;
  }

  async function answers(p) {
    for (const end = Date.now() + START_MS; Date.now() < end && children.has(p.port);) {
      try { return (await ask(p, 'api/settings')).workspace === p.dir; } catch { await new Promise(ok => setTimeout(ok, 200)); }
    }
    return false;
  }

  return {
    isMain,
    view: () => ({ isMain, mainUrl: urlOf(main.port), projects: list() }),

    startAll() {
      if (!isMain) return;
      try { for (const p of others()) start(p); } catch (e) { console.warn(`[projects] ${e.message}`); }
    },

    async add(input) {
      if (!isMain) throw httpError(409, 'Add projects in the first project.');
      const text = String(input ?? '').trim();
      if (!isAbsolute(text)) throw httpError(400, 'The workspace folder must be an absolute path.');
      const dir = resolve(text), known = list();
      if (existsSync(dir) && !statSync(dir).isDirectory()) throw httpError(400, 'This is a file, not a folder.');
      // Agents read the CLAUDE.md of parent folders and sessions are matched by folder, so one workspace never holds another.
      if ([app, ...known.map(p => p.dir)].some(d => overlap(d, dir))) throw httpError(400, 'Choose a folder outside the app and the other projects, and not above them.');
      let next = main.port + 1;
      while (known.some(p => p.port === next) || !await free(next)) if (++next > main.port + 200) throw httpError(500, 'No free port for the project.');
      const project = { dir, port: next };
      start(project);
      if (!await answers(project)) { stop(project); throw httpError(500, 'The project did not start. The Sprint HQ window shows why.'); }
      save([...others(), project]);
      return list().find(p => p.port === next);
    },

    remove(id) {
      if (!isMain) throw httpError(409, 'Remove projects in the first project.');
      const project = others().find(p => p.port === id);
      if (!project) throw httpError(404, 'No such project.');
      save(others().filter(p => p !== project && p.port !== id));
      stop(project);
      return project;
    },

    /** Another project's open page showed this one's Today lately, so the automatic checks must keep it current. */
    asked: () => Date.now() - askedAt < 150_000,

    /** Today of this project with what waits in the others; one that does not answer is named, never left out. */
    async today(own, asked) {
      if (asked) { askedAt = Date.now(); return own; }
      const all = list();
      if (all.length < 2) return own;
      const days = await Promise.all(all.map(p => (p.current ? own : ask(p, 'api/today?own=1').catch(() => null))));
      const tagged = field => days.flatMap((d, i) => (d?.[field] ?? []).map(w => {
        const p = all[i], there = link => (!p.current && link?.startsWith('#') ? p.url + link : link);
        return { ...w, project: p.name, port: p.current ? null : p.port, link: there(w.link), href: there(w.href) };
      }));
      // Its summary failed or was too slow, so what waits is unknown. Not Notes: that one always fails without a notes folder.
      const unknown = (d, current) => !d || (!current && !(d.workspaces.sprint ?? d.workspaces.product)?.ok);
      return { ...await own, waiting: tagged('waiting').sort(byUrgency), hidden: tagged('hidden'),
        projects: all.map(({ name, url, current }, i) => ({ name, url, current, waiting: unknown(days[i], current) ? null : days[i].waiting.length })) };
    },

    dismiss(id, body) {
      const project = list().find(p => p.port === id && !p.current);
      if (!project) throw httpError(404, 'No such project.');
      return ask(project, 'api/today/waiting', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body) })
        .catch(e => { throw e.status ? e : httpError(502, `${project.name} is not answering. Nothing was changed.`); });
    },
  };
}
