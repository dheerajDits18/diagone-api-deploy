/**
 * AI3: takes the order's identifying details out of any text before it is sent, and says whether one
 * may still be there. It knows only what is on the order, plus anything shaped like an email address,
 * phone number, full date or long number. A name that is not on the order cannot be recognised.
 */
export interface Identifiers {
  /** The patient, and everyone on staff who is named on the order. */
  people: string[];
  /** The company, the clinic and their locations. */
  places: string[];
  /** Record and order numbers, and ids. */
  numbers: string[];
  /** `YYYY-MM-DD`. */
  birthDate: string;
}

export const REMOVED = '[removed]';

/** Parts of a name that identify nobody. Taking them out would only damage the findings. */
const NOT_A_NAME = new Set(
  (
    'dr mr mrs ms miss prof md do phd aud jr sr ii iii iv np pa rn patient guardian technician doctor ' +
    'specialist system operations office front desk staff intake portal clinic clinics center centre ' +
    'centers medical medicine health healthcare hospital group associates partners institute practice ' +
    'physicians care services lab labs laboratory diagnostics diagnostic the of and for at in on ' +
    'ent ear ears nose throat sinus head neck hearing balance vestibular dizziness vertigo audiology ' +
    'neurology otolaryngology main north south east west central upper lower left right bilateral ' +
    'normal abnormal no not test tests'
  ).split(' '),
);
const MONTHS =
  'january february march april may june july august september october november december'.split(
    ' ',
  );
const monthPattern = (name: string) =>
  `${name.slice(0, 3)}(?:${name.slice(3)}|t)?\\.?`;
const ANY_MONTH = `(?:${MONTHS.map(monthPattern).join('|')})`;

/** Hidden characters out, and full-width letters and digits as plain ones. */
export const tidy = (text: string) =>
  text.normalize('NFKC').replace(/\p{Cf}/gu, '');

/** Lower case without accents, one character for each character, so positions stay the same. */
const fold = (text: string) =>
  Array.from({ length: text.length }, (_, i) => {
    const plain = text[i].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    return plain.length === 1 ? plain : text[i];
  }).join('');

const partsOf = (text: string) =>
  fold(tidy(text)).match(/[\p{L}\p{N}]+/gu) ?? [];
const compact = (text: string) => partsOf(text).join('');
/** The parts in order, whatever stands between them: "O'Brien", "O Brien", "OBrien". */
const inOrder = (parts: string[]) => parts.join('[^\\p{L}\\p{N}]*');
const asWord = (pattern: string) =>
  new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, 'gu');
const asNumber = (pattern: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'gu');

/** The words of a name that are worth finding on their own. */
const nameWords = (name: string): string[][] =>
  tidy(name)
    .split(/\s+/)
    .flatMap((word) => {
      const parts = partsOf(word);
      return [parts, ...(parts.length > 1 ? parts.map((p) => [p]) : [])];
    })
    .filter((parts) => {
      const word = parts.join('');
      return word.length > 1 && !NOT_A_NAME.has(word);
    });

function birthDatePatterns(iso: string): RegExp[] {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return [];
  const year = `(?:${y}|${String(y).slice(2)})`;
  const month = `0?${m}`;
  const day = `0?${d}`;
  const sep = '[\\s./-]+';
  const named = monthPattern(MONTHS[m - 1]);
  const dayNamed = `${day}(?:st|nd|rd|th)?`;
  return [
    [year, month, day].join(sep),
    [month, day, year].join(sep),
    [day, month, year].join(sep),
    `${named}[\\s.-]*${dayNamed}(?:[\\s,.-]+${year})?`,
    `${dayNamed}[\\s.-]*(?:of\\s+)?${named}(?:[\\s,.-]+${year})?`,
  ].map(asNumber);
}

function patternsOf(ids: Identifiers): RegExp[] {
  const words = [...ids.people, ...ids.places].flatMap(nameWords);
  return [
    ...[...ids.people, ...ids.places]
      .map(partsOf)
      .filter((parts) => parts.length > 1 && parts.join('').length > 4)
      .map((parts) => asWord(inOrder(parts))),
    ...words
      .filter((parts) => parts.join('').length > 2)
      .map((parts) => asWord(inOrder(parts))),
    ...ids.numbers.flatMap((n) => {
      const parts = partsOf(n);
      // "LKE-100482" is also known by its digits alone.
      const digits = parts.filter((p) => /^\d{5,}$/.test(p));
      return parts.length
        ? [parts, ...digits.map((p) => [p])].map((p) => asNumber(inOrder(p)))
        : [];
    }),
    ...birthDatePatterns(ids.birthDate),
  ];
}

/** Two-letter names ("Li") only with a capital: "an" and "do" are ordinary words. */
const shortNames = (ids: Identifiers) =>
  ids.people
    .flatMap(nameWords)
    .map((parts) => parts.join(''))
    .filter((w) => w.length === 2);

/** The text with every identifying detail of the order replaced by "[removed]". */
export function removeIdentifiers(text: string, ids: Identifiers): string {
  const clean = tidy(text);
  const folded = fold(clean);
  const taken = new Uint8Array(clean.length);
  const take = (from: number, length: number) =>
    taken.fill(1, from, from + length);
  for (const pattern of patternsOf(ids))
    for (const hit of folded.matchAll(pattern)) take(hit.index, hit[0].length);
  for (const name of shortNames(ids))
    for (const hit of folded.matchAll(asWord(name)))
      if (/\p{Lu}/u.test(clean[hit.index])) take(hit.index, hit[0].length);
  let out = '';
  for (let i = 0; i < clean.length; i++)
    if (!taken[i]) out += clean[i];
    else if (!taken[i - 1]) out += REMOVED;
  return out;
}

const SHAPES = [
  /[^\s@]+@[^\s@]+/,
  /\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/,
  /\d{7,}/,
  /(?<!\d)\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}(?!\d)/,
  new RegExp(
    `(?<!\\p{L})${ANY_MONTH}[\\s.-]*\\d{1,2}(?:st|nd|rd|th)?[\\s,.-]+\\d{2,4}`,
    'u',
  ),
  new RegExp(
    `\\d{1,2}(?:st|nd|rd|th)?[\\s.-]*(?:of\\s+)?${ANY_MONTH}[\\s,.-]+\\d{2,4}`,
    'u',
  ),
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/,
];

/** True when a looser look still finds something identifying. The text must then not be sent. */
export function mayIdentify(text: string, ids: Identifiers): boolean {
  const folded = fold(tidy(text));
  if (SHAPES.some((shape) => shape.test(folded))) return true;
  if (patternsOf(ids).some((pattern) => folded.search(pattern) >= 0))
    return true;

  // Letters run together or spaced out: "DanielReyes", "R e y e s", "LKE 100 482".
  const run = compact(folded);
  const names = [...ids.people, ...ids.places].flatMap((name) => {
    const parts = partsOf(name);
    return [parts.join(''), [...parts].reverse().join('')];
  });
  if (
    [
      ...names.filter((n) => n.length > 6),
      ...ids.numbers.map(compact).filter((n) => n.length > 4),
    ].some((known) => run.includes(known))
  )
    return true;
  const spelled =
    folded.match(/(?<!\p{L})\p{L}(?:[\s._-]+\p{L}(?!\p{L})){2,}/gu) ?? [];
  const words = [...(folded.match(/\p{L}+/gu) ?? []), ...spelled.map(compact)];
  const long = ids.people
    .flatMap(nameWords)
    .map((parts) => parts.join(''))
    .filter((n) => n.length > 4);
  if (long.some((n) => words.some((w) => w.includes(n)))) return true;

  const [y, m, d] = ids.birthDate.split('-');
  const digits = folded.replace(/\D/g, '');
  return (
    !!d &&
    [y + m + d, m + d + y, d + m + y].some((form) => digits.includes(form))
  );
}
