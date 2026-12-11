const SCOPES = ['none', 'sprint', 'ticket'];
const METHODS = ['GET', 'POST'];

const compile = path => {
  const keys = [];
  const source = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  return { re: new RegExp(`^${source}$`), keys };
};

export function createRouter(routes = []) {
  const table = [];

  function add(list) {
    for (const r of list) {
      if (!METHODS.includes(r.method)) throw new Error(`Route ${r.path}: method must be one of ${METHODS.join(', ')}.`);
      if (typeof r.path !== 'string' || !r.path.startsWith('/')) throw new Error(`Route path must start with /: ${r.path}`);
      if (typeof r.handler !== 'function') throw new Error(`Route ${r.method} ${r.path} has no handler.`);
      const scope = r.scope ?? 'none';
      if (!SCOPES.includes(scope)) throw new Error(`Route ${r.method} ${r.path}: scope must be one of ${SCOPES.join(', ')}.`);
      if (table.some(x => x.method === r.method && x.path === r.path)) throw new Error(`Duplicate route ${r.method} ${r.path}.`);
      table.push({ ...r, scope, ...compile(r.path) });
    }
  }

  function match(method, path) {
    for (const r of table) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (m) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
    }
    return null;
  }

  add(routes);
  return { add, match, list: () => table.map(({ method, path, scope }) => ({ method, path, scope })) };
}
