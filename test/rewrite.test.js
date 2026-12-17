import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createRewriter } from '../supabase/functions/bot/rewrite.js';

const dictionary = JSON.parse(readFileSync(new URL('../supabase/functions/bot/dictionary.json', import.meta.url), 'utf8'));
const rewrite = createRewriter(dictionary);

test('stili diversi convergono sullo stesso testo', () => {
  const styles = [
    'ciaooo raga!!! cmq il cadeau nn mi piace xké è piccolo 😂😂',
    'Ciao a tutti. Comunque il regalo non mi piace perché è piccolo.',
    'HEY! in ogni caso il DONO non mi piace perche e\' piccolo... :)',
  ];
  assert.deepEqual(
    [...new Set(styles.map(rewrite))],
    ['Ciao. Comunque il regalo non mi piace perché è piccolo.'],
  );
});

test('normalizza risate, punteggiatura e righe', () => {
  assert.equal(rewrite('hahahaha ma davvero???!!'), 'Ahah ma davvero?');
  assert.equal(rewrite('prima riga\n\nseconda riga!!!'), 'Prima riga. Seconda riga.');
  assert.equal(rewrite('bello (ma caro) ; ok'), 'Bello, ma caro, va bene.');
});

test('normalizza le cifre in euro e conserva i decimali', () => {
  for (const price of ['max 20€', 'max €20', 'max 20 euri', 'Max 20 EUR!']) {
    assert.equal(rewrite(price), 'Max 20 euro.');
  }
  assert.equal(rewrite('costa 20,50€'), 'Costa 20,50 euro.');
  assert.equal(rewrite('ci vediamo alle 10:30'), 'Ci vediamo alle 10:30.');
});

test('non tocca le parole che contengono una variante', () => {
  assert.equal(rewrite('il pacchetto di Kevin extra'), 'Il pacchetto di kevin extra.');
  assert.equal(rewrite('poker e taxi'), 'Poker e taxi.');
  assert.equal(rewrite("un po' di cose dai nonni"), "Un po' di cose dai nonni.");
});

test('conserva i link, maiuscole comprese', () => {
  assert.equal(
    rewrite('guarda https://Example.com/Cmq?x=1!!! figo'),
    'Guarda https://Example.com/Cmq?x=1. Bello.',
  );
  assert.equal(rewrite('su amazon.it costa meno'), 'Su amazon.it costa meno.');
});

test('rimuove i caratteri invisibili che potrebbero marcare il testo', () => {
  assert.equal(rewrite('ci\u200Bao\uE000 \u202Emondo'), 'Ciao mondo.');
});

test('attenua il genere di chi scrive nelle frasi comuni', () => {
  assert.equal(rewrite('sono contenta che ti piaccia'), rewrite('Sono contento che ti piaccia!'));
});

test('un messaggio senza parole diventa vuoto', () => {
  for (const text of ['', '   ', '😂😂', '!!!', '???', ':)']) assert.equal(rewrite(text), '');
});

test('il dizionario è coerente: nessun doppione e forme comuni stabili', () => {
  const variants = Object.values(dictionary).flat();
  assert.deepEqual(variants.filter((variant, index) => variants.indexOf(variant) !== index), []);
  for (const [canonical, forms] of Object.entries(dictionary)) {
    assert.ok(!canonical || rewrite(canonical) === rewrite(rewrite(canonical)), canonical);
    for (const form of forms) assert.equal(rewrite(form), rewrite(canonical), `${form} -> ${canonical}`);
  }
});
