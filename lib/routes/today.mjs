export default app => {
  const { httpError, updateInbox } = app;
  const word = b => (b.done ? 'Dismissed' : Number(b.snoozeMinutes) ? 'Snoozed' : 'Restored');
  return [
    { method: 'GET', path: '/api/calendar', scope: 'none', handler: () => app.calendar.today() },
    { method: 'POST', path: '/api/today/waiting', scope: 'none', audit: ({ b }) => `${word(b)} on Today: ${String(b.title ?? b.id).slice(0, 160)}`, handler: async ({ b }) => {
      const id = String(b.id ?? '').trim();
      if (!id) throw httpError(400, 'Need a waiting item id.');
      if (b.port != null) {
        const { port, ...item } = b;
        return app.projects.dismiss(port, item);
      }
      const patch = { id };
      if ('done' in b) patch.done = !!b.done;
      if (b.since != null) {
        if (Number.isNaN(Date.parse(b.since))) throw httpError(400, 'since is not a date.');
        patch.since = String(b.since);
      }
      if ('snoozeMinutes' in b) {
        const minutes = Number(b.snoozeMinutes);
        if (!Number.isFinite(minutes) || minutes < 0 || minutes > 60 * 24 * 30) throw httpError(400, 'snoozeMinutes must be between 0 and 43200.');
        patch.snoozeUntil = minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
      }
      updateInbox(patch);
      return { ok: true };
    } },
  ];
};
