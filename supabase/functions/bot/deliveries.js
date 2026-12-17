// Funzioni pure sulle consegne. Riga: { id, name, status }.

const INTENT_PATTERNS = {
  received: /^(?:(?:ho ricevuto|mi è arrivato|è arrivato|ricevuto) (?:il |un )?(?:mio )?(?:pacco|regalo)|(?:il (?:mio )?)?(?:pacco|regalo) (?:mi )?è arrivato)\.$/i,
  shipped: /^ho (?:spedito|inviato|mandato) (?:il |un )?(?:mio )?(?:pacco|regalo)\.$/i,
  summary: /^(?:riassunto|riepilogo)(?: (?:delle )?consegne)?[.?]$/i,
};

/** Riconosce una richiesta al bot nel testo già riscritto; null se è un messaggio per il gruppo. */
export function detectIntent(rewritten) {
  const command = rewritten.replace(/^Ciao[.,]? /, '');
  return Object.keys(INTENT_PATTERNS).find((intent) => INTENT_PATTERNS[intent].test(command)) ?? null;
}

export function summaryText(deliveries) {
  const namesWith = (status) => deliveries.filter((row) => row.status === status).map((row) => row.name);
  const groups = [
    ['Ricevuti', namesWith('received')],
    ['In transito', namesWith('shipped')],
    ['Non ancora spediti', namesWith('waiting')],
  ];
  const received = groups[0][1].length;
  const headline =
    received === deliveries.length && received > 0
      ? 'Tutti i pacchi sono arrivati.'
      : `Pacchi arrivati: ${received} su ${deliveries.length}.`;
  return [
    headline,
    ...groups.filter(([, names]) => names.length > 0).map(([label, names]) => `${label}: ${names.join(', ')}.`),
  ].join('\n');
}

const COURIER_LINK =
  /(?<![\w.-])(?:https?:\/\/)?(?:[\w-]+\.)*(?:gls-italy\.com|gls-group\.(?:com|eu)|poste\.it|sda\.it|brt\.it|inpost\.it|dhl\.(?:com|it|de)|ups\.com|fedex\.com|17track\.net)(?![\w.-])(?:[/?#]\S*)?/i;

/** Primo link di un corriere nel testo, oppure null. */
export function findCourierLink(text) {
  const link = COURIER_LINK.exec(text)?.[0];
  return link ? `https://${link.replace(/^https?:\/\//i, '')}` : null;
}

export function trackingButtons(codeOrLink) {
  if (codeOrLink.startsWith('https://')) return [[{ text: 'Segui il pacco', url: codeOrLink }]];
  const code = encodeURIComponent(codeOrLink);
  return [
    [{ text: 'Segui su GLS', url: `https://gls-group.com/IT/it/servizi-online/ricerca-spedizioni?match=${code}` }],
    [{ text: 'Altri corrieri (17TRACK)', url: `https://t.17track.net/it#nums=${code}` }],
  ];
}

/** Codice scritto in risposta alla richiesta di tracking: lì basta che sia plausibile. */
export function parseRequestedCode(text) {
  const code = text.replace(/\s+/g, '').toUpperCase();
  return /^(?=.*\d)[A-Z0-9-]{5,40}$/.test(code) ? code : null;
}

/** Restituisce il tracking se il messaggio è solo un codice (almeno 5 cifre), altrimenti null. */
export function parseTracking(text) {
  const tracking = text.replace(/\s+/g, '').toUpperCase();
  const isCode = /^[A-Z0-9-]{8,40}$/.test(tracking) && (tracking.match(/\d/g) ?? []).length >= 5;
  const hasWords = /\p{L}{4,}/u.test(text);
  return isCode && !hasWords ? tracking : null;
}
