import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveDraft } from '../lib/reply.mjs';
import { replyText } from '../public/ws/sprint/reply.js';

const refused = (fn, status, message) => assert.throws(fn, e => e.status === status && message.test(e.message));
const ticket = {
  key: 'DEMO-123', title: 'Export only yesterday\'s shipments',
  measure: { checkin: { question: 'Do you still filter the shipment export by hand?', owner: 'Ada', due: '2027-01-20' } },
};
const source = 'https://tracker.example.com/browse/DEMO-123';
const release = 'sprint-57/DEMO-123-release.md';

test('tell the requester how to export only yesterday\'s shipments: one draft for that person, tied to the release and the source', () => {
  const first = replyText(ticket, 'Mira', source);
  assert.match(first, /^Hi Mira,\n\nyou asked for this in https:\/\/tracker\.example\.com\/browse\/DEMO-123\. It is released now: Export only yesterday's shipments \(DEMO-123\)\./);
  assert.match(first, /I will check back on 2027-01-20 to ask: Do you still filter the shipment export by hand\?/);
  assert.doesNotMatch(replyText({ ...ticket, measure: undefined }, 'Mira', source), /check back/);
  assert.doesNotMatch(replyText({ ...ticket, measure: { checkin: { ...ticket.measure.checkin, answer: { result: 'solved' } } } }, 'Mira', source), /check back/);

  const text = first.replace('How to use it:', 'How to use it: open Shipments, set the date filter to Yesterday and choose Export. Only yesterday\'s shipments are in the file.');
  assert.match(text, /How to use it: open Shipments/);
  const saved = saveDraft(null, 'DEMO-123', { requester: ' Mira ', source, text: `${text}\r\n` }, release, '2026-12-21');
  assert.deepEqual(saved, { key: 'DEMO-123', drafts: [{ requester: 'Mira', source, release, text, saved: '2026-12-21' }] });

  const edited = saveDraft(saved, 'DEMO-123', { requester: 'mira', source, text: 'Hi Mira, it is released.' }, release, '2026-12-22');
  assert.deepEqual(edited.drafts.map(d => [d.requester, d.text, d.saved]), [['mira', 'Hi Mira, it is released.', '2026-12-22']], 'the same person keeps one draft');
});

test('customer details are never combined: one requester per draft, and a reply that names another requester is refused', () => {
  const mira = saveDraft(null, 'DEMO-123', { requester: 'Mira', source, text: 'Hi Mira, it is released.' }, release, '2026-12-21');
  for (const requester of ['Mira, Jon', 'Mira and Jon', 'Mira & Jon', 'Mira; Jon', 'Mira / Jon']) {
    refused(() => saveDraft(mira, 'DEMO-123', { requester, source, text: 'Hi both' }, release, '2026-12-21'), 400, /One requester per draft/);
  }
  refused(() => saveDraft(mira, 'DEMO-123', { requester: 'Jon', source, text: 'Hi Jon, Mira asked for this too.' }, release, '2026-12-21'), 409, /names Mira, who has a reply of their own/);
  const both = saveDraft(mira, 'DEMO-123', { requester: 'Jon', source: 'a message in the support chat', text: 'Hi Jon, the admiral export is released.' }, release, '2026-12-21');
  assert.deepEqual(both.drafts.map(d => d.requester), ['Mira', 'Jon'], 'a name inside another word is not a mention');

  refused(() => saveDraft(null, 'DEMO-123', { requester: '', source, text: 'Hi' }, release, '2026-12-21'), 400, /who asked/);
  refused(() => saveDraft(null, 'DEMO-123', { requester: 'Mira', source: ' ', text: 'Hi' }, release, '2026-12-21'), 400, /where the request came from/);
  refused(() => saveDraft(null, 'DEMO-123', { requester: 'Mira', source, text: '\n' }, release, '2026-12-21'), 400, /Enter the reply/);
});
