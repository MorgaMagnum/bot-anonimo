import { SUPABASE_KEY, SUPABASE_URL } from './config.js';

const TOKEN_KEY = 'babbo-bot-token';
const REQUEST_TIMEOUT_MS = 15000;
export const MAX_LENGTH = 1000;

const ERROR_TEXTS = {
  not_configured: 'La chat non è ancora configurata: mancano i dati di Supabase in config.js.',
  missing_token: 'Per entrare apri il link personale che ti ha mandato chi organizza.',
  invalid_token: 'Questo link non è valido o è stato disattivato. Chiedine uno nuovo a chi organizza.',
  invalid_length: `Il messaggio deve avere tra 1 e ${MAX_LENGTH} caratteri.`,
  invalid_recipient: 'Questa persona non è più tra i partecipanti. Ricarica la pagina.',
  rate_limited: 'La stanza ha raggiunto il limite di messaggi per quest’ora. Riprova più tardi.',
  network: 'Connessione assente o server non raggiungibile. Riprovo da solo.',
  action_failed: 'Operazione non confermata dal server. Controlla se risulta già fatta, poi riprova.',
};
const FATAL_CODES = new Set(['not_configured', 'missing_token', 'invalid_token']);

let token = null;

export function signIn() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('not_configured');
  const fromLink = location.hash.slice(1);
  if (/^[0-9a-f]{64}$/.test(fromLink)) {
    localStorage.setItem(TOKEN_KEY, fromLink);
    // Il link personale non deve restare visibile nella barra degli indirizzi.
    history.replaceState(null, '', location.pathname);
  }
  token = localStorage.getItem(TOKEN_KEY);
  if (!token) throw new Error('missing_token');
}

/** Chiave locale distinta per ogni link, se più persone usano lo stesso dispositivo. */
export const personalKey = (name) => `babbo-bot-${name}-${token.slice(0, 12)}`;

export async function callApi(name, params = {}) {
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token, ...params }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error('network');
  }
  if (response.ok) return response.status === 204 ? null : response.json();
  const details = await response.json().catch(() => ({}));
  if (Object.hasOwn(ERROR_TEXTS, details.message)) throw new Error(details.message);
  console.error('Risposta inattesa da Supabase', response.status, details);
  throw new Error('network');
}

export function describeError(error) {
  const isKnown = Object.hasOwn(ERROR_TEXTS, error.message);
  if (!isKnown) console.error(error);
  const code = isKnown ? error.message : 'network';
  return { code, text: ERROR_TEXTS[code], isFatal: FATAL_CODES.has(code) };
}
