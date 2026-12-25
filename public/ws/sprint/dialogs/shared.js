import { icon, chip, toast, STALE } from '../core.js';

export const fld = (label, control) => `<label class="k-field"><span>${label}</span>${control}</label>`;
export const hint = html => `<p class="hint muted">${html}</p>`;
export const copyBtn = id => `<button type="button" class="k-btn sm" id="${id}">${icon('copy', 'sm')}<span>Copy prompt</span></button>`;
export const fail = e => { if (e !== STALE) toast(e.message, 'error'); };
export const budgetNote = (key, u, then = 'The session starts anyway.') => (!u?.level ? '' : `<p class="drow">${chip(u.level === 'over'
  ? `${key} is over its $${u.budgetUsd} budget: about $${u.usd.toFixed(2)}`
  : `${key} has used about $${u.usd.toFixed(2)} of its $${u.budgetUsd} budget`, u.level === 'over' ? 'danger' : 'attn', 'warn')} <span class="muted">${then}</span></p>`);
