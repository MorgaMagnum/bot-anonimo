import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { detectIntent, parseTracking, summaryText } from '../supabase/functions/bot/deliveries.js';
import { createRewriter } from '../supabase/functions/bot/rewrite.js';

const rewrite = createRewriter(
  JSON.parse(readFileSync(new URL('../supabase/functions/bot/dictionary.json', import.meta.url), 'utf8')),
);
const rows = [
  { name: 'Anna Blu', status: 'received' },
  { name: 'Bruno Re', status: 'shipped' },
  { name: 'Carla Neri', status: 'received' },
  { name: 'Dino Sala', status: 'waiting' },
];

test('riassume le consegne', () => {
  assert.equal(
    summaryText(rows),
    'Pacchi arrivati: 2 su 4.\nRicevuti: Anna Blu, Carla Neri.\nIn transito: Bruno Re.\nNon ancora spediti: Dino Sala.',
  );
  assert.match(summaryText([rows[0]]), /^Tutti i pacchi sono arrivati\./);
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

test('distingue un tracking da un messaggio', () => {
  assert.equal(parseTracking(' 1z 999-aa1 01'), '1Z999-AA101');
  for (const text of ['', '123', 'max 20 euro', 'ci vediamo il 24122026', 'a'.repeat(41)]) {
    assert.equal(parseTracking(text), null, text);
  }
});
