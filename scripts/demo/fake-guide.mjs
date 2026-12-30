import { readdirSync } from 'node:fs';

/** What the fake agents answer to HQ's repo guide prompt (lib/prompts.mjs), about the folders they stand in, else null. */
export function guideAnswer(prompt, how = 'ok') {
  const [, check, name] = /^(?:(Check)|Write) the guide of the repository ([\w.-]+)/.exec(prompt) ?? [];
  if (!name) return null;
  if (how === 'prose') return 'The guide looks fine to me, but I did not follow the format.';
  if (how === 'right') return 'STILL RIGHT';
  const parts = readdirSync('.').filter(f => !f.startsWith('.')).map(f => `- \`${f}\`: sample wording for ${f}.`).join('\n');
  return `${check ? 'What was wrong: a main part was missing\n\n' : ''}## Purpose\n\n${name} is a made-up service of a sample shop.\n\n## Main parts\n\n${parts}\n\n## How they connect\n\nThe sample repo has no real code to follow.\n\n## Contributing\n\nSee \`README.md\`.`;
}
