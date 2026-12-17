import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const db = new PGlite();
let token;
let brunoToken;

async function asAnon(sql, params) {
  await db.exec('set role anon');
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const send = (text, as = token) => asAnon('select public.send_message($1, $2)', [as, text]);
const read = (options = {}) =>
  asAnon('select * from public.get_messages($1, $2, $3)', [
    options.as ?? token,
    options.after ?? null,
    options.before ?? null,
  ]);

before(async () => {
  // Come Supabase: i ruoli pubblici ricevono tutti i permessi per impostazione predefinita.
  await db.exec(`
    create role anon; create role authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
  `);
  await db.exec(schema);
  await db.exec(schema); // rieseguibile
});

beforeEach(async () => {
  await db.exec('truncate public.participants, public.messages, public.deliveries restart identity');
  const { rows } = await db.query(
    `select * from public.create_invites(array['Anna', 'Bruno'], 'https://example.test/chat/')`,
  );
  assert.match(rows[0].link, /^https:\/\/example\.test\/chat\/#[0-9a-f]{64}$/);
  [token, brunoToken] = rows.map((row) => row.link.split('#')[1]);
});

after(() => db.close());

test('un partecipante scrive e legge', async () => {
  await send('  Ciao.  ');
  assert.deepEqual((await read()).map((message) => message.body), ['Ciao.']);
});

test('un token errato o assente viene rifiutato', async () => {
  for (const wrong of ['', 'x', token.toUpperCase() + '0']) {
    await assert.rejects(send('Ciao.', wrong), /invalid_token/);
    await assert.rejects(read({ as: wrong }), /invalid_token/);
  }
  await assert.rejects(asAnon('select public.send_message(null, $1)', ['Ciao.']), /invalid_token/);
});

test('dal browser non si raggiungono tabelle e funzioni riservate', async () => {
  for (const sql of [
    'select * from public.participants',
    'select * from public.messages',
    'select * from public.deliveries',
    `insert into public.messages (body) values ('x')`,
    'delete from public.messages',
    `select * from public.create_invites(array['Eva'], 'https://x')`,
    `select public.participant_id('x')`,
  ]) {
    await assert.rejects(asAnon(sql), /permission denied/, sql);
  }
});

test('nulla collega il messaggio a chi lo ha scritto', async () => {
  const snapshot = async () =>
    (await db.query('select xmin::text, ctid::text, * from public.participants order by id')).rows;
  const participantsBefore = await snapshot();
  await send('Ciao.');
  assert.deepEqual(await snapshot(), participantsBefore);

  const { rows } = await db.query(
    `select *, sent_hour = date_trunc('hour', sent_hour) as is_rounded from public.messages`,
  );
  assert.deepEqual(Object.keys(rows[0]), ['id', 'body', 'sent_hour', 'is_rounded']);
  assert.equal(rows[0].is_rounded, true);
});

test('rispetta i limiti di lunghezza', async () => {
  for (const text of ['', '   ', null, 'a'.repeat(1001)]) {
    await assert.rejects(send(text), /invalid_length/);
  }
  await send('a'.repeat(1000));
});

test('limita gli invii della stanza a 200 ogni ora', async () => {
  await db.exec(`insert into public.messages (body) select 'm' from generate_series(1, 199)`);
  await send('Ultimo.');
  await assert.rejects(send('Di troppo.'), /rate_limited/);
  await db.exec(`update public.messages set sent_hour = sent_hour - interval '1 hour'`);
  await send('Nuova ora.');
});

test('pagina in avanti e indietro in ordine crescente', async () => {
  await db.exec(`insert into public.messages (body) select n::text from generate_series(1, 250) n`);
  const range = (rows) => [rows.length, rows[0].body, rows.at(-1).body];
  assert.deepEqual(range(await read()), [100, '151', '250']);
  assert.deepEqual(range(await read({ before: 151 })), [100, '51', '150']);
  assert.deepEqual(range(await read({ before: 51 })), [50, '1', '50']);
  assert.deepEqual(range(await read({ after: 240 })), [10, '241', '250']);
  assert.deepEqual(await read({ after: 250 }), []);
});

test('eliminare il partecipante revoca il link', async () => {
  await db.exec(`delete from public.participants where name = 'Anna'`);
  await assert.rejects(read(), /invalid_token/);
});

const deliveries = (as = token) => asAnon('select * from public.get_deliveries($1)', [as]);
const ship = (recipientId, as = token) =>
  asAnon('select public.register_shipment($1, $2)', [as, recipientId]);
const confirm = (as) => asAnon('select public.confirm_received($1)', [as]);

test('il pacco passa da in attesa a spedito a ricevuto', async () => {
  const statusOfBruno = async () => (await deliveries()).find((row) => row.name === 'Bruno').status;
  const bruno = (await deliveries(brunoToken)).find((row) => row.is_me);
  assert.equal(bruno.name, 'Bruno');
  assert.equal(await statusOfBruno(), 'waiting');
  await ship(bruno.id);
  assert.equal(await statusOfBruno(), 'shipped');
  await confirm(brunoToken);
  await ship(bruno.id); // una spedizione ripetuta non annulla la consegna
  await confirm(brunoToken);
  assert.equal(await statusOfBruno(), 'received');
  assert.equal((await deliveries()).find((row) => row.name === 'Anna').status, 'waiting');
});

test('la consegna non registra chi ha spedito', async () => {
  const sender = () =>
    db.query(`select xmin::text, xmax::text, * from public.participants where name = 'Anna'`);
  const senderBefore = (await sender()).rows;
  const bruno = (await deliveries(brunoToken)).find((row) => row.is_me);
  await ship(bruno.id);
  assert.deepEqual((await sender()).rows, senderBefore);
  const { rows } = await db.query('select * from public.deliveries');
  assert.deepEqual(rows, [{ recipient_id: bruno.id, received_hour: null }]);
});

test('le consegne rifiutano token e destinatari inesistenti', async () => {
  await assert.rejects(ship(999), /invalid_recipient/);
  await assert.rejects(ship(null), /invalid_recipient/);
  for (const call of [() => ship(1, 'x'), () => confirm('x'), () => deliveries('x')]) {
    await assert.rejects(call, /invalid_token/);
  }
});
