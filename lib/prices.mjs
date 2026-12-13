// Claude API list prices, to estimate what a session's tokens cost.
export const PRICES_AS_OF = '2026-11';

// $ per million tokens: [match, input, output, cacheRead]; cache writes are 1.25 × input, 1-hour cache writes 2 × input.
export const PRICES = [
  ['claude-fable-5-2', 8, 40, 0.2],
  ['claude-mythos-5-2', 8, 40, 0.2],
  ['claude-fable-5-1', 10, 50, 0.25],
  ['claude-mythos-5-1', 10, 50, 0.25],
  ['claude-fable-5', 10, 50, 1],
  ['claude-mythos-5', 10, 50, 1],
  ['claude-opus-5-5', 4, 20, 0.2],
  ['claude-opus-5', 5, 25, 0.5],
  ['claude-opus-4-8', 5, 25, 0.5],
  ['claude-opus-4-7', 5, 25, 0.5],
  ['claude-opus-4-6', 5, 25, 0.5],
  ['claude-sonnet-5-5', 2, 10, 0.1],
  ['claude-sonnet-5', 2, 10, 0.2],
  ['claude-sonnet-4-6', 3, 15, 0.3],
  // shortcut: prompts over 100K tokens cost $0.50 / $2.50 on Haiku 5.5, price per message size if Haiku runs get long.
  ['claude-haiku-5-5', 0.1, 0.5, 0.01],
  ['claude-haiku-4-5', 1, 5, 0.1],
].sort((a, b) => b[0].length - a[0].length);

// shortcut: guess for a model newer than the table, update PRICES when one ships.
const FALLBACK = PRICES.find(p => p[0] === 'claude-opus-5-5');

/** ≈ $ for one message's tokens; no model (fixtures, `<synthetic>`) costs nothing. */
export function usdOf(model, { input = 0, output = 0, cacheWrite = 0, cacheWrite1h = 0, cacheRead = 0 }) {
  if (!model || model.startsWith('<')) return 0;
  const [, inUsd, outUsd, readUsd] = PRICES.find(p => model.includes(p[0])) ?? FALLBACK;
  const writeUsd = (cacheWrite - cacheWrite1h) * inUsd * 1.25 + cacheWrite1h * inUsd * 2;
  return (input * inUsd + writeUsd + output * outUsd + cacheRead * readUsd) / 1e6;
}
