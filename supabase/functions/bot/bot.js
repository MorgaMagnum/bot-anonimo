// Logica del bot. Non salva e non registra mai chi scrive: l'identità serve solo,
// per la durata della richiesta, a controllare che la persona sia nel gruppo.
import {
  detectIntent, findCourierLink, parseRequestedCode, parseTracking, summaryText, trackingButtons,
} from './deliveries.js';

const MAX_LENGTH = 1000;
const PREVIEW_PREFIX = 'In Chat scriverò:\n\n';
const ASK_TRACKING_PREFIX = 'Incolla qui il tracking o il link del corriere. Pacco per: ';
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

const GROUP_MENU_TEXT = [
  'Qui scrive solo Babbo Bot.',
  'Usa i pulsanti: si apre la chat privata col bot e nessuno vede chi li ha premuti.',
].join('\n\n');
const groupMenuKeyboard = (username) => {
  const link = (text, start) => [{ text, url: `https://t.me/${username}?start=${start}` }];
  return { inline_keyboard: [
    link('Scrivi un messaggio anonimo', 'scrivi'),
    link('Ho spedito il pacco', 'ship'),
    link('Ho ricevuto il pacco', 'recv'),
    link('Riassunto consegne', 'riassunto'),
  ] };
};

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
    const command = /^\/(id|riassunto|menu)(?:@\w+)?$/.exec(message.text ?? '')?.[1];
    const thread = message.is_topic_message ? message.message_thread_id : undefined;
    const here = { chat_id: message.chat.id, ...(thread && { message_thread_id: thread }) };
    if (command === 'id') await send(here, `ID: ${message.chat.id}${thread ? `:${thread}` : ''}`);
    if (command === 'riassunto' && message.chat.id === group?.chat_id) {
      await send(here, summaryText(await store.list()));
    }
    // Nel gruppo scrivono solo gli amministratori, quindi solo loro possono chiederlo.
    if (command === 'menu' && message.chat.id === group?.chat_id) {
      const { username } = await telegram('getMe', {});
      const menu = await send(here, GROUP_MENU_TEXT, groupMenuKeyboard(username));
      await telegram('pinChatMessage', { chat_id: message.chat.id, message_id: menu.message_id, disable_notification: true });
    }
  }

  const askWho = async (here, kind) =>
    send(here, PICKERS[kind].title, pickerKeyboard(kind, await store.list(), 0));

  async function handlePrivateMessage(message) {
    const here = { chat_id: message.chat.id };
    if (!group || !deliveries) return send(here, 'Non sono ancora collegato al gruppo.');
    if (!(await isMember(message.from.id))) return send(here, 'Posso parlare solo con chi è nel gruppo del Secret Santa.');
    if (!message.text) return send(here, 'Posso mandare solo testo, così nessuno ti riconosce.');
    const shortcut = /^\/start (scrivi|ship|recv|riassunto)$/.exec(message.text)?.[1];
    if (shortcut === 'scrivi') return send(here, 'Scrivimi qui il messaggio: te lo mostro riscritto prima di pubblicarlo.', MENU);
    if (shortcut === 'riassunto') return send(here, summaryText(await store.list()), MENU);
    if (shortcut) return askWho(here, shortcut);
    if (/^\/(start|help)\b/.test(message.text)) return send(here, WELCOME, MENU);
    if (/^\/riassunto\b/.test(message.text)) return send(here, summaryText(await store.list()), MENU);

    // Il nome sta nella domanda a cui si risponde: il bot non deve salvare nulla.
    const question = message.reply_to_message?.text ?? '';
    const name = question.startsWith(ASK_TRACKING_PREFIX) ? question.slice(ASK_TRACKING_PREFIX.length) : null;
    const tracking =
      findCourierLink(message.text) ?? (name ? parseRequestedCode(message.text) : parseTracking(message.text));
    if (tracking) {
      const title = name ? `Pacco per ${name}` : 'Il tuo pacco';
      return send(here, `${title}\n${tracking}\n\nResta in questa chat privata: non lo pubblico.`, {
        inline_keyboard: trackingButtons(tracking),
      });
    }
    if (name) {
      await send(here, 'Non sembra un tracking: servono da 5 a 40 lettere, numeri o trattini.');
      return askTracking(here, name);
    }

    const rewritten = rewrite(message.text);
    const intent = detectIntent(rewritten);
    if (intent === 'summary') return send(here, summaryText(await store.list()), MENU);
    if (intent) {
      return askWho(here, intent === 'shipped' ? 'ship' : 'recv');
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

  const askTracking = (here, name) =>
    send(here, ASK_TRACKING_PREFIX + name, { force_reply: true, input_field_placeholder: 'Tracking o link' });

  async function confirmDelivery(kind, id, edit, here) {
    const name = await store.setStatus(id, PICKERS[kind].status);
    if (!name) return edit('Risultava già segnato: non cambia nulla.');
    if (kind === 'ship') {
      await edit(`Segnato: il pacco per ${name} è in transito.`);
      return askTracking(here, name);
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
    if (action === 'ok') return confirmDelivery(kind, Number(rawId), edit, { chat_id: message.chat.id });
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
