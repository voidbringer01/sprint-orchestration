import { agentsOn } from '../shell/features.js';
import { esc, field } from './kit.js';

const hint = html => `<p class="hint muted">${html}</p>`;

export function localWorkForm(settings, repos, first, { title = '', description = '', criteria, selected = [] } = {}) {
  const agents = agentsOn(settings);
  return `${hint(first ? 'This will use Kanban for this workspace. No sprint dates or tracker needed.' : 'Saved locally on the selected board. Nothing is posted to a tracker.')}
      ${field('Title', `<input value="${esc(title)}" name="title" required maxlength="160" autofocus placeholder="Add dark mode">`)}
      ${field('What do you want to build?', `<textarea name="description" required maxlength="20000" rows="6" placeholder="Describe the goal, constraints and how you’ll know it works.">${esc(description)}</textarea>`)}
      ${criteria == null ? '' : field('Acceptance criteria', `<textarea name="criteria" rows="3" maxlength="20000">${esc(criteria)}</textarea>`)}
      ${repos.length ? `<fieldset><legend>Repositories (optional)</legend><div style="max-height:140px;overflow:auto">${repos.map(r =>
        `<label class="drow"><input type="checkbox" name="repos" ${selected.includes(r.label) || selected.includes(r.folder) ? 'checked' : ''} value="${esc(r.path)}"> ${esc(r.label || r.folder)} <small class="muted">${esc(r.path)}</small></label>`).join('')}</div></fieldset>` : ''}
      ${agents ? field('Next step', '<select name="task"><option value="local-plan">Plan first</option><option value="implement">Start implementation</option><option value="">Save for later</option></select>') +
        hint('Review the prompt and choose your agent before starting a session.') : hint('Enable an agent in Settings to start a session later.')}`;
}

export async function localWorkFields(ctx, form, sprint) {
  const title = form.get('title').trim(), description = form.get('description').trim();
  if (!title || !description) throw new Error('Enter a title and description.');
  if (!sprint) await ctx.saveSettings({ instance: { method: 'kanban' } });
  return { sprint: sprint || 1, title, description, repos: form.getAll('repos') };
}
