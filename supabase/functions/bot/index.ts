// Ingresso su Supabase Edge Functions: riceve gli aggiornamenti di Telegram.
import { createBot, parseTarget } from './bot.js';
import dictionary from './dictionary.json' with { type: 'json' };
import { createRewriter } from './rewrite.js';

const env = (name: string) => Deno.env.get(name) ?? '';
const BOT_TOKEN = env('BOT_TOKEN').trim();
const DB_KEY = env('SUPABASE_SERVICE_ROLE_KEY');

// Firma che Telegram allega a ogni richiesta, ricavata dal token.
const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`webhook:${BOT_TOKEN}`));
const WEBHOOK_SECRET = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

async function telegram(method: string, params: unknown) {
  // L'errore di rete può contenere l'URL, quindi il token: non va mai propagato.
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new Error(`${method}: Telegram non raggiungibile`);
  });
  const result = await response.json();
  if (!result.ok) throw new Error(`${method}: ${result.description}`);
  return result.result;
}

async function database(query: string, init: RequestInit = {}) {
  const response = await fetch(`${env('SUPABASE_URL')}/rest/v1/deliveries?${query}`, {
    ...init,
    headers: {
      apikey: DB_KEY,
      Authorization: `Bearer ${DB_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`database: ${response.status}`);
  return response.json();
}

const store = {
  list: () => database('select=id,name,status&order=id'),
  // Il filtro sullo stato rende il passaggio unico: due conferme, un solo annuncio.
  async setStatus(id: number, status: 'shipped' | 'received') {
    const from = status === 'shipped' ? 'status=eq.waiting' : 'status=neq.received';
    const rows = await database(`id=eq.${id}&${from}`, { method: 'PATCH', body: JSON.stringify({ status }) });
    return rows[0]?.name ?? null;
  },
};

const handleUpdate = createBot({
  telegram,
  store,
  rewrite: createRewriter(dictionary),
  group: parseTarget(env('GROUP_CHAT')),
  deliveries: parseTarget(env('DELIVERIES_CHAT')),
});

Deno.serve(async (request) => {
  if (!BOT_TOKEN) return new Response('Manca BOT_TOKEN nei segreti.', { status: 503 });

  // Aprire l'indirizzo nel browser collega Telegram: ripeterlo non cambia nulla.
  if (request.method === 'GET') {
    try {
      await telegram('setWebhook', {
        url: `${env('SUPABASE_URL')}/functions/v1/bot`,
        secret_token: WEBHOOK_SECRET,
        allowed_updates: ['message', 'callback_query'],
      });
      await telegram('setMyCommands', {
        commands: [
          { command: 'start', description: 'Come funziona' },
          { command: 'riassunto', description: 'Pacchi ricevuti e in transito' },
        ],
      });
      return new Response('Bot collegato a Telegram.');
    } catch (error) {
      return new Response(`Collegamento non riuscito. ${(error as Error).message}`, { status: 502 });
    }
  }

  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== WEBHOOK_SECRET) {
    return new Response('Non autorizzato', { status: 401 });
  }
  await handleUpdate(await request.json());
  return new Response('ok');
});
