import { describe, expect, it } from 'vitest';
import { mayIdentify, removeIdentifiers, type Identifiers } from './deidentify';

const ids: Identifiers = {
  people: [
    'Daniel',
    'Reyes',
    'Daniel Reyes',
    'Dr. Maya Patel',
    "Sam O'Brien",
    'Ana Torres-Vega',
    'Wei Li',
  ],
  places: ['Lakeside ENT', 'Lakeside ENT - South Austin', 'Diagone'],
  numbers: ['LKE-100482', 'DG-24201', '(512) 555-2231'],
  birthDate: '1971-04-09',
};
const clean = (text: string) => removeIdentifiers(text, ids);

describe('AI3: what is taken out before sending', () => {
  it.each([
    ['Daniel has a weak left response.', '[removed] has a weak left response.'],
    ["REYES's left side", "[removed]'s left side"],
    ['Mr. Réyes was dizzy', 'Mr. [removed] was dizzy'],
    ['Seen with Dr. Patel', 'Seen with Dr. [removed]'],
    ['OBrien and O’Brien ran it', '[removed] and [removed] ran it'],
    ['Torres-Vega, then Vega', '[removed], then [removed]'],
    ['Asked Li to repeat', 'Asked [removed] to repeat'],
    ['Referred by Lakeside ENT', 'Referred by [removed]'],
    ['Sent from lakeside', 'Sent from [removed]'],
    ['MRN LKE-100482', 'MRN [removed]'],
    ['MRN lke 100482', 'MRN [removed]'],
    ['Record 100482', 'Record [removed]'],
    ['Order DG24201', 'Order [removed]'],
    ['Born 04/09/1971', 'Born [removed]'],
    ['Born 4-9-71', 'Born [removed]'],
    ['Born 1971-04-09', 'Born [removed]'],
    ['Born April 9th, 1971', 'Born [removed]'],
    ['Born 9 Apr 1971', 'Born [removed]'],
    ['DanielReyes is dizzy', '[removed] is dizzy'],
    ['Dan\u200biel is dizzy', '[removed] is dizzy'],
  ])('%s', (given, expected) => {
    expect(clean(given)).toBe(expected);
    expect(mayIdentify(clean(given), ids)).toBe(false);
  });

  it('leaves the findings alone', () => {
    const text =
      'Left ear 25 deg/s, right ear 10.5 deg/s. Head impulse normal; balance testing of the south canal. A line and an li.';
    expect(clean(text)).toBe(text);
    expect(mayIdentify(text, ids)).toBe(false);
  });
});

describe('AI3: what stops the request', () => {
  it.each([
    'R e y e s is dizzy',
    'mreyesd told us',
    'MRN LKE10 04 82',
    'Call 512.555.9999',
    'Write to someone@mail.example',
    'Seen 12/01/2025',
    'Seen on 3 May 2024',
    'Seen June 12, 2024',
    'Policy 88213349',
    'Born 1971 0409',
    'Id 01890a5d-ac96-774b-bcce-b302099a8057',
  ])('%s', (text) => {
    expect(mayIdentify(clean(text), ids)).toBe(true);
  });

  it.each([
    'Latency 13.2 ms, amplitude 120 uV, ratio 0.45',
    'May 5 times faster, may 10 slower',
    'Responses at 500, 1000 and 2000 Hz',
  ])('not: %s', (text) => {
    expect(mayIdentify(clean(text), ids)).toBe(false);
  });
});
