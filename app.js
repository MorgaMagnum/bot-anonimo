import { MAX_LENGTH, callApi, describeError, personalKey, signIn } from './api.js';
import { announcements, detectIntent, parseTracking, summarize, summaryLines } from './deliveries.js';
import { createRewriter } from './rewrite.js';

const POLL_INTERVAL_MS = 4000;
const PAGE_SIZE = 100;
const NEAR_BOTTOM_PX = 80;
const INTENT_HINTS = {
  received: 'Questo non va in Chat: il bot ti chiederà di confermare che hai ricevuto il pacco.',
  shipped: 'Questo non va in Chat: il bot ti chiederà destinatario e tracking.',
  summary: 'Questo non va in Chat: il bot ti risponderà qui con il riassunto.',
};

const byId = (id) => document.getElementById(id);
const views = { bot: byId('view-bot'), chat: byId('view-chat'), deliveries: byId('view-deliveries') };
const tabs = [...document.querySelectorAll('nav button')];
const dateFormat = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', hour: '2-digit' });

let rewrite = null;
let deliveries = [];
let currentView = 'bot';
let firstId = null;
let lastId = 0;
let isLoading = false;
let isSending = false;
let isStopped = false;

// --- Elementi comuni ---

function showError(error) {
  const { code, text, isFatal } = describeError(error);
  byId('status').textContent = text;
  byId('status').dataset.code = code;
  byId('status').hidden = false;
  if (!isFatal) return;
  isStopped = true;
  byId('app').hidden = true;
}

function clearError(code) {
  if (!code || byId('status').dataset.code === code) byId('status').hidden = true;
}

// Dopo un timeout l'azione potrebbe essere riuscita: il testo non deve promettere altro.
const showActionError = (error) =>
  showError(error.message === 'network' ? new Error('action_failed') : error);

function createNote(lines, sentHour) {
  const item = document.createElement('li');
  item.append(
    ...lines.map((line) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      return paragraph;
    }),
  );
  if (sentHour) {
    const time = document.createElement('time');
    time.dateTime = sentHour;
    time.textContent = `${dateFormat.format(new Date(sentHour))} circa`;
    item.append(time);
  }
  return item;
}

const scrollToEnd = (view) => {
  view.scrollTop = view.scrollHeight;
};

function showView(name) {
  currentView = name;
  for (const [key, view] of Object.entries(views)) view.hidden = key !== name;
  for (const tab of tabs) {
    if (tab.dataset.view === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  byId('composer').hidden = name !== 'bot';
  if (name !== 'deliveries') scrollToEnd(views[name]);
  refresh();
}

// --- Conversazione privata col bot (solo in memoria) ---

function say(lines, author = 'bot') {
  const note = createNote([lines].flat());
  note.classList.add(`from-${author}`);
  byId('bot-log').append(note);
  scrollToEnd(views.bot);
  return note;
}

// --- Canale Chat ---

async function loadNewMessages() {
  let page;
  do {
    const isFirstLoad = firstId === null;
    page = await callApi('get_messages', isFirstLoad ? {} : { p_after: lastId });
    if (page.length > 0) {
      const view = views.chat;
      const isNearBottom = view.scrollHeight - view.scrollTop - view.clientHeight < NEAR_BOTTOM_PX;
      byId('messages').append(...page.map((row) => createNote([row.body], row.sent_hour)));
      firstId ??= page[0].id;
      lastId = page.at(-1).id;
      if (isFirstLoad) byId('older').hidden = page.length < PAGE_SIZE;
      if (isFirstLoad || isNearBottom) scrollToEnd(view);
    }
    byId('empty').hidden = firstId !== null;
    if (isFirstLoad) return;
  } while (page.length === PAGE_SIZE);
}

async function loadOlderMessages() {
  byId('older').disabled = true;
  try {
    const page = await callApi('get_messages', { p_before: firstId });
    const view = views.chat;
    const distanceFromEnd = view.scrollHeight - view.scrollTop;
    byId('messages').prepend(...page.map((row) => createNote([row.body], row.sent_hour)));
    firstId = page[0]?.id ?? firstId;
    byId('older').hidden = page.length < PAGE_SIZE;
    view.scrollTop = view.scrollHeight - distanceFromEnd;
  } catch (error) {
    showError(error);
  } finally {
    byId('older').disabled = false;
  }
}

// --- Canale Consegne ---

async function loadDeliveries() {
  const latest = await callApi('get_deliveries');
  const isUnchanged = JSON.stringify(latest) === JSON.stringify(deliveries);
  deliveries = latest;
  if (isUnchanged) return;

  const { headline, groups } = summarize(deliveries);
  byId('headline').textContent = headline;
  byId('groups').replaceChildren(
    ...groups.flatMap(([label, names]) => {
      const term = document.createElement('dt');
      const details = document.createElement('dd');
      term.textContent = label;
      details.textContent = names.join(', ');
      return [term, details];
    }),
  );
  const received = announcements(deliveries);
  byId('announcements').replaceChildren(
    ...received.map(({ body, sentHour }) => createNote([body], sentHour)),
  );
  byId('no-announcements').hidden = received.length > 0;
}

async function tellSummary() {
  try {
    await loadDeliveries();
    say(summaryLines(summarize(deliveries)));
  } catch (error) {
    showError(error);
  }
}

async function openShipDialog() {
  try {
    await loadDeliveries();
  } catch (error) {
    showError(error);
    return;
  }
  const placeholder = new Option('Scegli nome e cognome', '');
  const others = deliveries.filter((row) => !row.is_me);
  byId('recipient').replaceChildren(placeholder, ...others.map((row) => new Option(row.name, row.id)));
  byId('tracking').setCustomValidity('');
  byId('ship-form').reset();
  byId('ship-dialog').showModal();
}

async function registerShipment(event) {
  event.preventDefault();
  const tracking = parseTracking(byId('tracking').value);
  if (!tracking) {
    byId('tracking').setCustomValidity('Usa da 6 a 40 lettere, numeri o trattini.');
    byId('tracking').reportValidity();
    return;
  }
  const recipient = deliveries.find((row) => String(row.id) === byId('recipient').value);
  byId('ship-dialog').close();
  try {
    await callApi('register_shipment', { p_recipient_id: recipient.id });
    localStorage.setItem(personalKey('shipment'), JSON.stringify({ name: recipient.name, tracking }));
    byId('my-tracking').hidden = false;
    say([
      `Segnato: un pacco è in viaggio per ${recipient.name}.`,
      'Nessuno vedrà che lo hai spedito tu. Il tracking resta solo su questo dispositivo.',
    ]);
    clearError();
    await loadDeliveries();
  } catch (error) {
    showActionError(error);
  }
}

function tellMyTracking() {
  const { name, tracking } = JSON.parse(localStorage.getItem(personalKey('shipment')));
  const status = deliveries.find((row) => row.name === name)?.status;
  const note = say([
    `Il tuo pacco per ${name}: ${status === 'received' ? 'ricevuto' : 'in viaggio'}.`,
    `Tracking ${tracking}`,
  ]);
  const link = document.createElement('a');
  link.href = `https://t.17track.net/it#nums=${encodeURIComponent(tracking)}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'Segui su 17TRACK';
  note.append(link);
  scrollToEnd(views.bot);
}

async function openReceivedDialog() {
  try {
    await loadDeliveries();
  } catch (error) {
    showError(error);
    return;
  }
  const me = deliveries.find((row) => row.is_me);
  if (me.status === 'received') {
    say('Il tuo pacco risulta già ricevuto. L’annuncio è nel canale Consegne.');
    return;
  }
  byId('received-text').textContent = `Nel canale Consegne scriverò: «${me.name} ha ricevuto il pacco.»`;
  byId('received-dialog').showModal();
}

async function confirmReceived(event) {
  event.preventDefault();
  byId('received-dialog').close();
  try {
    await callApi('confirm_received');
    say('Evviva! L’ho annunciato nel canale Consegne.');
    clearError();
    await loadDeliveries();
  } catch (error) {
    showActionError(error);
  }
}

// --- Composizione ---

const INTENT_ACTIONS = { received: openReceivedDialog, shipped: openShipDialog, summary: tellSummary };

function updatePreview() {
  const original = byId('draft').value;
  const rewritten = rewrite(original);
  const intent = detectIntent(rewritten);
  const isTooLong = rewritten.length > MAX_LENGTH;
  let hint = null;
  if (isTooLong) hint = `Troppo lungo: ${rewritten.length} caratteri su ${MAX_LENGTH}.`;
  else if (intent) hint = INTENT_HINTS[intent];
  else if (!rewritten && original.trim()) hint = 'Qui non resta nulla da inviare: aggiungi qualche parola.';
  else if (!rewritten) hint = 'Scrivi qui sotto: vedrai il testo come lo leggeranno gli altri.';
  byId('preview').textContent = hint ?? rewritten;
  byId('preview').classList.toggle('is-hint', hint !== null);
  byId('send').disabled = isSending || !rewritten || isTooLong;
}

async function submitDraft(event) {
  event.preventDefault();
  const original = byId('draft').value;
  const rewritten = rewrite(original);
  if (isSending || !rewritten || rewritten.length > MAX_LENGTH) return;
  const intent = detectIntent(rewritten);
  isSending = true;
  updatePreview();
  try {
    if (!intent) await callApi('send_message', { p_text: rewritten });
    say(original.trim(), 'me');
    // Se nel frattempo si è continuato a scrivere, il nuovo testo resta.
    if (byId('draft').value === original) byId('draft').value = '';
    clearError();
    if (intent) await INTENT_ACTIONS[intent]();
    else say(`Scritto in Chat: «${rewritten}»`);
  } catch (error) {
    showActionError(error);
  } finally {
    isSending = false;
    updatePreview();
  }
}

// --- Avvio e aggiornamento ---

async function refresh() {
  if (isLoading || isStopped) return;
  isLoading = true;
  try {
    if (currentView === 'deliveries') await loadDeliveries();
    else if (currentView === 'chat') await loadNewMessages();
    clearError('network');
  } catch (error) {
    showError(error);
  } finally {
    isLoading = false;
  }
}

async function poll() {
  if (!document.hidden) await refresh();
  if (!isStopped) setTimeout(poll, POLL_INTERVAL_MS);
}

function bindEvents() {
  for (const tab of tabs) tab.addEventListener('click', () => showView(tab.dataset.view));
  byId('older').addEventListener('click', loadOlderMessages);
  byId('do-ship').addEventListener('click', openShipDialog);
  byId('do-received').addEventListener('click', openReceivedDialog);
  byId('do-summary').addEventListener('click', tellSummary);
  byId('my-tracking').addEventListener('click', tellMyTracking);
  byId('tracking').addEventListener('input', () => byId('tracking').setCustomValidity(''));
  byId('ship-form').addEventListener('submit', registerShipment);
  byId('received-form').addEventListener('submit', confirmReceived);
  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => button.closest('dialog').close());
  }
  byId('draft').addEventListener('input', updatePreview);
  byId('draft').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) byId('composer').requestSubmit();
  });
  byId('composer').addEventListener('submit', submitDraft);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });
}

async function start() {
  signIn();
  const response = await fetch('./dictionary.json');
  if (!response.ok) throw new Error('network');
  rewrite = createRewriter(await response.json());
  await loadDeliveries();

  byId('app').hidden = false;
  byId('my-tracking').hidden = localStorage.getItem(personalKey('shipment')) === null;
  bindEvents();
  updatePreview();
  say([
    `Ciao ${deliveries.find((row) => row.is_me).name}, qui parli solo con me.`,
    'Scrivimi un messaggio e lo porto in Chat con parole mie, senza dire chi lo manda. Posso anche segnare un pacco spedito o annunciare che il tuo è arrivato.',
  ]);
  await poll();
}

// Un secondo link aperto nella stessa scheda cambia solo l'hash: serve ripartire.
addEventListener('hashchange', () => location.reload());
start().catch(showError);
