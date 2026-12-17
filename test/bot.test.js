import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createBot, parseTarget } from '../supabase/functions/bot/bot.js';
import { createRewriter } from '../supabase/functions/bot/rewrite.js';

const dictionary = JSON.parse(
  readFileSync(new URL('../supabase/functions/bot/dictionary.json', import.meta.url), 'utf8'),
);
const USER = 987654;

function setup({ member = { status: 'member' }, failOn } = {}) {
  const calls = [];
  const people = [
    { id: 1, name: 'Anna', status: 'waiting' },
    { id: 2, name: 'Bruno', status: 'waiting' },
    { id: 3, name: 'Carla', status: 'shipped' },
  ];
  const texts = new Map();
  const telegram = async (method, params) => {
    if (failOn?.(method, params)) throw new Error('guasto');
    if (method === 'getChatMember') return member;
    if (method === 'editMessageText') {
      if (texts.get(params.message_id) === params.text) throw new Error('message is not modified');
      texts.set(params.message_id, params.text);
    }
    if (method === 'getMe') return { username: 'prova_bot' };
    calls.push({ method, ...params });
    return { message_id: 42 };
  };
  const store = {
    list: async () => people,
    setStatus: async (id, status) => {
      const person = people.find((item) => item.id === id);
      if (!person || person.status === 'received' || person.status === status) return null;
      person.status = status;
      return person.name;
    },
  };
  const handle = createBot({
    telegram, store, rewrite: createRewriter(dictionary),
    group: parseTarget('-100'), deliveries: parseTarget('-100:7'),
  });
  const chat = { id: USER, type: 'private' };
  return {
    calls,
    write: (text, question) =>
      handle({ message: {
        chat, from: { id: USER, first_name: 'Segreto' }, text,
        ...(question && { reply_to_message: { text: question } }),
      } }),
    press: (data, text = 'x') =>
      handle({ callback_query: { id: 'c', from: { id: USER }, data, message: { chat, message_id: 5, text } } }),
    handle,
    toGroup: () => calls.filter((call) => call.chat_id === -100),
  };
}

test('mostra l\'anteprima e pubblica una volta sola, senza tracce di chi scrive', async () => {
  const bot = setup();
  await bot.write('ciaooo raga!!! cmq il cadeau è figo');
  const preview = bot.calls.at(-1).text;
  assert.equal(preview, 'In Chat scriverò:\n\nCiao. Comunque il regalo è bello.');
  assert.deepEqual(bot.toGroup(), []);
  await bot.press('publish', preview);
  await bot.press('publish', preview);
  assert.deepEqual(bot.toGroup(), [
    { method: 'sendMessage', chat_id: -100, text: 'Ciao. Comunque il regalo è bello.' },
  ]);
});

test('se la pubblicazione fallisce l\'anteprima torna disponibile', async () => {
  const bot = setup({ failOn: (method, params) => method === 'sendMessage' && params.chat_id === -100 });
  const preview = 'In Chat scriverò:\n\nCiao.';
  await bot.press('publish', preview);
  const edits = bot.calls.filter((call) => call.method === 'editMessageText');
  assert.equal(edits.at(-1).text, preview);
  assert.ok(edits.at(-1).reply_markup);
});

test('chi non è nel gruppo non può scrivere né premere pulsanti', async () => {
  for (const member of [{ status: 'left' }, { status: 'kicked' }, { status: 'restricted', is_member: false }, null]) {
    const bot = setup({ member });
    await bot.write('ciao');
    await bot.press('publish', 'In Chat scriverò:\n\nCiao.');
    await bot.press('recv:ok:1');
    assert.deepEqual(bot.toGroup(), []);
    assert.match(bot.calls[0].text, /solo con chi è nel gruppo/);
  }
});

test('segna la ricezione con i pulsanti e annuncia una volta col riassunto', async () => {
  const bot = setup();
  await bot.write('Ho ricevuto il pacco');
  assert.equal(bot.calls.at(-1).text, 'Il pacco è stato ricevuto da:');
  await bot.press('recv:ok:0');
  assert.equal(bot.calls.at(-1).text, 'Scegli prima un nome.');
  await bot.press('recv:pick:2');
  assert.deepEqual(bot.calls.at(-1).reply_markup.inline_keyboard.flat().map((item) => item.text),
    ['○ Anna', '◉ Bruno', '○ Carla', 'Conferma', 'Annulla']);
  await bot.press('recv:ok:2');
  await bot.press('recv:ok:2');
  assert.deepEqual(bot.toGroup(), [{
    method: 'sendMessage', chat_id: -100, message_thread_id: 7,
    text: 'Bruno ha ricevuto il pacco.\n\nPacchi arrivati: 1 su 3.\nRicevuti: Bruno.\nIn transito: Carla.\nNon ancora spediti: Anna.',
  }]);
});

test('la spedizione non viene annunciata e il tracking resta privato', async () => {
  const bot = setup();
  await bot.write('ho spedito il pacco');
  assert.equal(bot.calls.at(-1).text, 'Il pacco è stato spedito a:');
  await bot.press('ship:ok:1');
  assert.match(bot.calls.at(-2).text, /Anna è in transito/);
  const question = bot.calls.at(-1);
  assert.match(question.text, /Pacco per: Anna$/);
  assert.equal(question.reply_markup.force_reply, true);

  await bot.write('non ce l\'ho', question.text);
  assert.equal(bot.calls.at(-1).text, question.text);
  await bot.write('m1 123456789', question.text);
  assert.match(bot.calls.at(-1).text, /^Pacco per Anna\nM1123456789\n/);
  assert.match(bot.calls.at(-1).reply_markup.inline_keyboard[0][0].url, /gls-group\.com\/.*match=M1123456789$/);

  await bot.write('1z 999 aa1 01');
  assert.match(bot.calls.at(-1).text, /^Il tuo pacco\n1Z999AA101\n/);
  await bot.write('eccolo www.gls-italy.com/it/cerca?n=M1123');
  assert.deepEqual(bot.calls.at(-1).reply_markup.inline_keyboard,
    [[{ text: 'Segui il pacco', url: 'https://www.gls-italy.com/it/cerca?n=M1123' }]]);
  assert.deepEqual(bot.toGroup(), []);
});

test('nel gruppo risponde solo ai comandi', async () => {
  const bot = setup();
  const chat = { id: -100, type: 'supergroup' };
  await bot.handle({ message: { chat, text: 'ciao' } });
  assert.deepEqual(bot.calls, []);
  await bot.handle({ message: { chat, text: '/id@x_bot', is_topic_message: true, message_thread_id: 7 } });
  assert.equal(bot.calls[0].text, 'ID: -100:7');
  await bot.handle({ message: { chat, text: '/riassunto' } });
  assert.match(bot.calls[1].text, /In transito: Carla/);
});

test('il menu del gruppo viene fissato e apre il bot sulla scelta giusta', async () => {
  const bot = setup();
  await bot.handle({ message: { chat: { id: -100, type: 'supergroup' }, text: '/menu' } });
  const links = bot.calls[0].reply_markup.inline_keyboard.flat().map((item) => item.url);
  assert.equal(links[1], 'https://t.me/prova_bot?start=ship');
  assert.deepEqual([bot.calls[1].method, bot.calls[1].message_id], ['pinChatMessage', 42]);

  const answers = { scrivi: /Scrivimi qui/, ship: /spedito a:$/, recv: /ricevuto da:$/, riassunto: /^Pacchi arrivati/ };
  for (const link of links) {
    const start = link.split('start=')[1];
    await bot.write(`/start ${start}`);
    assert.match(bot.calls.at(-1).text, answers[start]);
  }
  await bot.handle({ message: { chat: { id: -999, type: 'supergroup' }, text: '/menu' } });
  assert.equal(bot.calls.length, 6);
});
