// Funzioni pure sulle consegne. Riga: { id, name, is_me, status, received_hour }.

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

export function summarize(deliveries) {
  const namesWith = (status) => deliveries.filter((row) => row.status === status).map((row) => row.name);
  const groups = [
    ['Ricevuti', namesWith('received')],
    ['In viaggio', namesWith('shipped')],
    ['Non ancora spediti', namesWith('waiting')],
  ];
  const received = groups[0][1].length;
  const headline =
    received === deliveries.length && received > 0
      ? 'Tutti i pacchi sono arrivati.'
      : `Pacchi arrivati: ${received} su ${deliveries.length}.`;
  return { headline, groups: groups.filter(([, names]) => names.length > 0) };
}

export const summaryLines = ({ headline, groups }) => [
  headline,
  ...groups.map(([label, names]) => `${label}: ${names.join(', ')}.`),
];

export const announcements = (deliveries) =>
  deliveries
    .filter((row) => row.status === 'received')
    .sort((a, b) => new Date(a.received_hour) - new Date(b.received_hour))
    .map((row) => ({ body: `${row.name} ha ricevuto il pacco.`, sentHour: row.received_hour }));

/** Restituisce il tracking ripulito, oppure null se non è plausibile. */
export function parseTracking(text) {
  const tracking = text.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z0-9-]{6,40}$/.test(tracking) ? tracking : null;
}
