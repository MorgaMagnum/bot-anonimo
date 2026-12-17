import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { announcements, detectIntent, parseTracking, summarize, summaryLines } from './deliveries.js';
import { createRewriter } from './rewrite.js';

const rewrite = createRewriter(
  JSON.parse(readFileSync(new URL('./dictionary.json', import.meta.url), 'utf8')),
);
const rows = [
  { name: 'Anna Blu', status: 'received', received_hour: '2026-12-20T10:00:00Z' },
  { name: 'Bruno Re', status: 'shipped', received_hour: null },
  { name: 'Carla Neri', status: 'received', received_hour: '2026-12-19T10:00:00Z' },
  { name: 'Dino Sala', status: 'waiting', received_hour: null },
];

test('riassume le consegne', () => {
  assert.deepEqual(summaryLines(summarize(rows)), [
    'Pacchi arrivati: 2 su 4.',
    'Ricevuti: Anna Blu, Carla Neri.',
    'In viaggio: Bruno Re.',
    'Non ancora spediti: Dino Sala.',
  ]);
  assert.equal(summarize([rows[0]]).headline, 'Tutti i pacchi sono arrivati.');
});

test('annuncia solo i pacchi ricevuti, dal meno recente', () => {
  assert.deepEqual(
    announcements(rows).map((item) => item.body),
    ['Carla Neri ha ricevuto il pacco.', 'Anna Blu ha ricevuto il pacco.'],
  );
});

test('riconosce le richieste al bot e non i messaggi per il gruppo', () => {
  const intentOf = (text) => detectIntent(rewrite(text));
  assert.equal(intentOf('Ho ricevuto il pacco!!! 🎁'), 'received');
  assert.equal(intentOf('ciao raga è arrivato il regalo'), 'received');
  assert.equal(intentOf('il pacco mi è arrivato'), 'received');
  assert.equal(intentOf('ho spedito il pacco'), 'shipped');
  assert.equal(intentOf('riassunto consegne?'), 'summary');
  assert.equal(intentOf('non ho ricevuto il pacco'), null);
  assert.equal(intentOf('ho ricevuto il pacco di amazon per mia zia'), null);
});

test('controlla il numero di tracking', () => {
  assert.equal(parseTracking(' 1z 999-aa1 '), '1Z999-AA1');
  for (const wrong of ['', '123', 'abc<script>', 'a'.repeat(41)]) assert.equal(parseTracking(wrong), null);
});
