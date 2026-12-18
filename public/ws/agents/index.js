import { isOn } from '../../shell/features.js';
import { state, kn, tHref, needsYou } from '../sprint/core.js';
import { agentsPage } from '../sprint/agents.js';
import { usagePage } from '../sprint/pages.js';
import { sessionsPage } from '../sprint/sessions.js';

let sessions = [];
const TONE = { working: 'ok', waiting: 'attn', approval: 'attn', open: 'info', opening: 'info', failed: 'danger' };
const activeSessions = list => list.filter(s => !['idle', 'closed'].includes(s.state));

function context() {
  const active = activeSessions(sessions);
  return `${active.filter(s => s.state === 'working').length} working · ${active.filter(needsYou).length} waiting`;
}

export default {
  id: 'agents',
  title: 'Agents',
  icon: 'claude',
  context,
  badge: ctx => ctx.today?.waiting?.some(w => w.kind === 'session'),
  async menu(ctx) {
    const list = await ctx.api(`/api/attention?sprint=${state.n ?? ''}`).catch(() => null);
    if (Array.isArray(list)) sessions = list;
    const active = activeSessions(sessions);
    return [
      { label: 'Monitor', items: [
        { label: 'Live agents', href: '#/agents', icon: 'live', count: active.length || null, warn: active.some(needsYou) },
        { label: 'All sessions', href: '#/agents/sessions', icon: 'history' },
      ] },
      ...isOn(ctx.settings, 'claude') ? [{ label: 'Insights', items: [{ label: 'Claude usage', href: '#/agents/usage', icon: 'usage' }] }] : [],
      ...active.length ? [{ label: 'Active sessions', items: active.map(s => ({
        label: `${kn(s.key)} ${s.title.startsWith(s.key) ? s.title.slice(s.key.length).replace(/^[\s:·–-]+/, '') : s.title}`, href: tHref(s.key, 'sessions'), dot: TONE[s.state] ?? '', hint: s.state,
      })) }] : [],
    ];
  },
  pages: { agents: agentsPage, sessions: sessionsPage, usage: usagePage },
  pageTitles: { agents: 'Live agents', sessions: 'All sessions', usage: 'Claude usage' },
};
