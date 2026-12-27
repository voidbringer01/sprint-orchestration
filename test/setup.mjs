// Tests never see the HQ settings of the person who runs them: HQ_WORKSPACE would have them write to a real workspace.
for (const name of Object.keys(process.env)) if (name.startsWith('HQ_') && name !== 'HQ_DOCKER_REPLAY') delete process.env[name];
process.env.HQ_PROJECT_KEY = 'DEMO';
// Tests never read the transcripts of the person who runs them.
for (const name of ['CODEX_SESSIONS', 'COPILOT_SESSIONS']) process.env[name] ??= 'hq-test-no-sessions';
