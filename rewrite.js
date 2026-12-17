// Porta messaggi scritti in stili diversi verso un'unica forma comune.
// Funziona tutto nel browser: il testo originale non viene mai inviato.

const WORD = '\\p{L}\\p{N}';
const URL_PATTERN =
  /(?:https?:\/\/|www\.)\S+|(?<![\p{L}\p{N}@.-])(?:[a-z0-9-]+\.)+(?:it|com|org|net|eu)(?![\p{L}\p{N}])(?:\/\S*)?/giu;
const EMOTICON_PATTERN = /(?<!\p{N})(?:[:;=]['-]?[()[\]DPpOo3/\\|*]+|[xX]D+|<3+|\^_*\^)(?![\p{L}\p{N}])/gu;
const EMOJI_PATTERN = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{FE0F}\u{20E3}]/gu;
const LAUGH_PATTERN = new RegExp(
  `(?<![${WORD}])(?:(?:h+[aeio]+){2,}h*|(?:[aeio]+h+){2,}[aeio]*|lol|lmao|rotfl)(?![${WORD}])`,
  'gu',
);
const REPEATED_WORD_PATTERN = new RegExp(`(?<![${WORD}])(\\p{L}+)(?:\\s+\\1)+(?![${WORD}])`, 'gu');

// Caratteri privati Unicode usati come segnaposto; vengono tolti dall'input.
const LINK_START = '\uE000';
const LINK_END = '\uE001';
const DECIMAL_COMMA = '\uE002';

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function extractLinks(text) {
  const links = [];
  const withoutLinks = text.replace(URL_PATTERN, (match) => {
    const trailing = match.match(/[.,;:!?)"'\]]*$/)[0];
    links.push(match.slice(0, match.length - trailing.length));
    return ` ${LINK_START}${links.length - 1}${LINK_END}${trailing} `;
  });
  return { withoutLinks, links };
}

function normalizeCharacters(text) {
  return text
    .replace(/[’‘`´]/g, "'")
    .normalize('NFKC')
    .replace(EMOJI_PATTERN, ' ')
    .replace(EMOTICON_PATTERN, ' ')
    .toLowerCase()
    .replace(/["“”„«»*_~#]/g, ' ')
    .replace(/(\p{L})\1{2,}/gu, '$1')
    .replace(/[^\S\n]+/g, ' ');
}

function normalizeMoney(text) {
  return text
    .replace(/€\s*(\d+(?:[.,]\d+)?)/g, '$1 euro')
    .replace(/(\d)\s*(?:€|(?:euro|euri|eur)(?![\p{L}\p{N}]))/gu, '$1 euro');
}

function normalizePunctuation(text) {
  return text
    .replace(/(\d),(?=\d)/g, `$1${DECIMAL_COMMA}`)
    .replace(/\s*\n\s*/g, '. ')
    .replace(/[;()[\]{}]|\s[-–—]+\s|—/g, ', ')
    .replace(/\s*[.!?](?:[\s,]*[.!?])*/g, (marks) => (marks.includes('?') ? '?' : '.'))
    .replace(/([.?])(?=[\p{L}\uE000])/gu, '$1 ')
    .replace(/\s*,[\s,]*/g, ', ')
    .replace(/,\s*(?=[.?:])/g, '')
    .replace(/([.?:])\s*,\s*/g, '$1 ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,:?]+/, '')
    .replace(/[\s,:]+$/, '')
    .replaceAll(DECIMAL_COMMA, ',');
}

function finishSentences(text) {
  const closed = /[.?]$/.test(text) ? text : `${text}.`;
  return closed.replace(/(^|[.?]\s+)(\p{Ll})/gu, (_, before, letter) => before + letter.toUpperCase());
}

/** dictionary: { "forma comune": ["variante", ...] }. La forma "" elimina la variante. */
export function createRewriter(dictionary) {
  const canonicalByVariant = new Map(
    Object.entries(dictionary).flatMap(([canonical, variants]) =>
      variants.map((variant) => [variant, canonical]),
    ),
  );
  // Le voci più lunghe vincono: "grazie mille" prima di "grazie".
  const alternatives = [...canonicalByVariant.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const variantPattern = new RegExp(`(?<![${WORD}])(?:${alternatives})(?![${WORD}])`, 'gu');

  return function rewrite(original) {
    const cleaned = original.replace(/[\p{Cf}\p{Co}]/gu, '');
    const { withoutLinks, links } = extractLinks(cleaned);
    const words = normalizeMoney(normalizeCharacters(withoutLinks))
      .replace(LAUGH_PATTERN, 'ahah')
      .replace(REPEATED_WORD_PATTERN, '$1')
      .replace(variantPattern, (variant) => canonicalByVariant.get(variant))
      .replace(REPEATED_WORD_PATTERN, '$1');
    const text = normalizePunctuation(words);
    if (!/[\p{L}\p{N}]/u.test(text)) return '';
    return finishSentences(text).replace(/\uE000(\d+)\uE001/g, (_, index) => links[Number(index)]);
  };
}
