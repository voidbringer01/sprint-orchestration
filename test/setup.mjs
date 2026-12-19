process.env.HQ_PROJECT_KEY ??= 'DEMO';
// Tests never read the transcripts of the person who runs them.
for (const name of ['CODEX_SESSIONS', 'COPILOT_SESSIONS']) process.env[name] ??= 'hq-test-no-sessions';
