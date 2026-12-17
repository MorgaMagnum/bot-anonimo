// Logica del bot. Non salva e non registra mai chi scrive: l'identità serve solo,
// per la durata della richiesta, a controllare che la persona sia nel gruppo.
import { detectIntent, parseTracking, summaryText } from './deliveries.js';

const MAX_LENGTH = 1000;
const PREVIEW_PREFIX = 'In Chat scriverò:\n\n';
const PICKERS = {
  ship: { title: 'Il pacco è stato spedito a:', status: 'shipped' },
  recv: { title: 'Il pacco è stato ricevuto da:', status: 'received' },
};
const MENU = {
  keyboard: [[{ text: 'Ho spedito il pacco' }, { text: 'Ho ricevuto il pacco' }], [{ text: 'Riassunto consegne' }]],
  resize_keyboard: true,
  is_persistent: true,
};
const WELCOME = [
  'Ciao, qui parli solo con me.',
  'Scrivimi un messaggio: lo riscrivo, te lo mostro e, se confermi, lo pubblico nel gruppo senza dire chi lo manda.',
  'Con i pulsanti segni un pacco spedito o ricevuto e vedi il riassunto.',
  'Posso mandare solo testo: foto, vocali e adesivi ti farebbero riconoscere.',
].join('\n\n');

/** "-100123" oppure "-100123:45" per un argomento del gruppo. */
export function parseTarget(value) {
  const match = /^(-\d+)(?::(\d+))?$/.exec(value?.trim() ?? '');
  if (!match) return null;
  return { chat_id: Number(match[1]), ...(match[2] && { message_thread_id: Number(match[2]) }) };
}

const button = (text, data) => ({ text, callback_data: data });

function pickerKeyboard(kind, people, selectedId) {
  const names = people.map(({ id, name }) =>
    button(`${id === selectedId ? '◉' : '○'} ${name}`, `${kind}:pick:${id}`),
  );
  const rows = names.flatMap((_, index) => (index % 2 ? [] : [names.slice(index, index + 2)]));
  return { inline_keyboard: [...rows, [button('Conferma', `${kind}:ok:${selectedId}`), button('Annulla', 'cancel')]] };
}

const previewKeyboard = { inline_keyboard: [[button('Pubblica', 'publish'), button('Annulla', 'cancel')]] };

export function createBot({ telegram, store, rewrite, group, deliveries }) {
  const send = (target, text, reply_markup) =>
    telegram('sendMessage', { ...target, text, ...(reply_markup && { reply_markup }) });

  async function isMember(userId) {
    const member = await telegram('getChatMember', { chat_id: group.chat_id, user_id: userId }).catch(() => null);
    return ['creator', 'administrator', 'member'].includes(member?.status) || member?.is_member === true;
  }

  async function handleGroupMessage(message) {
    const command = /^\/(id|riassunto)(?:@\w+)?$/.exec(message.text ?? '')?.[1];
    const thread = message.is_topic_message ? message.message_thread_id : undefined;
    const here = { chat_id: message.chat.id, ...(thread && { message_thread_id: thread }) };
    if (command === 'id') await send(here, `ID: ${message.chat.id}${thread ? `:${thread}` : ''}`);
    if (command === 'riassunto' && message.chat.id === group?.chat_id) {
      await send(here, summaryText(await store.list()));
    }
  }

  async function handlePrivateMessage(message) {
    const here = { chat_id: message.chat.id };
    if (!group || !deliveries) return send(here, 'Non sono ancora collegato al gruppo.');
    if (!(await isMember(message.from.id))) return send(here, 'Posso parlare solo con chi è nel gruppo del Secret Santa.');
    if (!message.text) return send(here, 'Posso mandare solo testo, così nessuno ti riconosce.');
    if (/^\/(start|help)\b/.test(message.text)) return send(here, WELCOME, MENU);
    if (/^\/riassunto\b/.test(message.text)) return send(here, summaryText(await store.list()), MENU);

    const tracking = parseTracking(message.text);
    if (tracking) {
      return send(here, `Tracking ${tracking}: resta in questa chat privata, non lo pubblico.`, {
        inline_keyboard: [[{ text: 'Segui su 17TRACK', url: `https://t.17track.net/it#nums=${tracking}` }]],
      });
    }

    const rewritten = rewrite(message.text);
    const intent = detectIntent(rewritten);
    if (intent === 'summary') return send(here, summaryText(await store.list()), MENU);
    if (intent) {
      const kind = intent === 'shipped' ? 'ship' : 'recv';
      return send(here, PICKERS[kind].title, pickerKeyboard(kind, await store.list(), 0));
    }
    if (!rewritten) return send(here, 'Non resta nulla da pubblicare: aggiungi qualche parola.');
    if (rewritten.length > MAX_LENGTH) return send(here, `Troppo lungo: massimo ${MAX_LENGTH} caratteri.`);
    return send(here, PREVIEW_PREFIX + rewritten, previewKeyboard);
  }

  // Modificare prima il messaggio fa da blocco: al secondo tocco Telegram risponde
  // "message is not modified" e non si pubblica due volte.
  async function publish(text, edit) {
    if (!text.startsWith(PREVIEW_PREFIX)) return;
    const body = text.slice(PREVIEW_PREFIX.length);
    try {
      await edit(`Pubblicato in Chat:\n\n${body}`);
    } catch (error) {
      if (/not modified/.test(error.message)) return;
      throw error;
    }
    try {
      await send(group, body);
    } catch {
      await edit(text, previewKeyboard);
      throw new Error('publish_failed');
    }
  }

  async function confirmDelivery(kind, id, edit) {
    const name = await store.setStatus(id, PICKERS[kind].status);
    if (!name) return edit('Risultava già segnato: non cambia nulla.');
    if (kind === 'ship') {
      return edit(`Segnato: il pacco per ${name} è in transito. Se vuoi, mandami qui il numero di tracking per seguirlo: non lo pubblico.`);
    }
    await edit(`Segnato: ${name} ha ricevuto il pacco.`);
    return send(deliveries, `${name} ha ricevuto il pacco.\n\n${summaryText(await store.list())}`);
  }

  async function handleCallback({ id: callback_query_id, from, message, data }) {
    const answer = (text) => telegram('answerCallbackQuery', { callback_query_id, ...(text && { text }) });
    if (message?.chat?.type !== 'private' || !message.text) return answer('Messaggio troppo vecchio: riscrivimi.');
    if (!group || !deliveries || !(await isMember(from.id))) return answer('Non sei nel gruppo.');
    const edit = (text, reply_markup) =>
      telegram('editMessageText', { chat_id: message.chat.id, message_id: message.message_id, text, ...(reply_markup && { reply_markup }) });

    const [, kind, action, rawId] = /^(ship|recv):(pick|ok):(\d+)$/.exec(data) ?? [];
    if (action === 'ok' && rawId === '0') return answer('Scegli prima un nome.');
    await answer();
    if (data === 'cancel') return edit('Annullato.');
    if (data === 'publish') return publish(message.text, edit);
    if (action === 'ok') return confirmDelivery(kind, Number(rawId), edit);
    if (action === 'pick') {
      const keyboard = pickerKeyboard(kind, await store.list(), Number(rawId));
      return edit(PICKERS[kind].title, keyboard).catch((error) => {
        if (!/not modified/.test(error.message)) throw error;
      });
    }
  }

  return async function handleUpdate(update) {
    const { message, callback_query: callback } = update;
    const privateChat = [message, callback?.message].find((item) => item?.chat?.type === 'private')?.chat;
    try {
      if (callback) await handleCallback(callback);
      else if (message?.chat.type === 'private') await handlePrivateMessage(message);
      else if (message) await handleGroupMessage(message);
    } catch (error) {
      // Solo il motivo: mai il contenuto o l'identità di chi scrive.
      console.error('Aggiornamento non riuscito:', error.message);
      if (privateChat) {
        await send({ chat_id: privateChat.id }, 'Qualcosa non ha funzionato. Controlla nel gruppo e, se serve, riprova.').catch(() => {});
      }
    }
  };
}
