/**
 * Lets the activity search find the plain words the web app shows for an entry, as well as the saved
 * ones. The saved record never changes. The web app's `lib/activity-text.ts` holds the wording: a
 * change there must be made here too.
 */

/** Fixed words or a PostgreSQL regular expression, and what the web app shows in its place. */
type Rule = [find: string, shown: string];

const ACTORS: Record<string, string> = {
  Auth: 'Sign-in system',
  'Hold sweeper': 'Automatic booking check',
  'Delivery worker': 'Report delivery',
};

const ACTIONS: Record<string, string> = {
  'Refresh token reuse': 'Signed out for safety: an old sign-in was used again',
  'Impersonation started': 'Signed in on behalf of another user',
  'Hold released': 'Reserved time released',
};

/** Lists of changed field names: "firstName, practiceId" is shown as "first name, clinic". */
const FIELD_NAMES: Rule[] = [
  ['practiceId', 'clinic'],
  ['officeExt', 'office extension'],
  ['licenceExpiresOn', 'licence expiry date'],
  ['\\mdob\\M', 'date of birth'],
  ['\\mcpt\\M', 'CPT code'],
  ['taxId', 'tax ID'],
  ['transactionId', 'transaction ID'],
  ['([a-z])Ids\\M', '\\1s'],
  ['([a-z])Id\\M', '\\1'],
  ['([a-z0-9])([A-Z])', '\\1 \\2'],
];

const ROLE_KEY: Rule = [' \\([a-z0-9_-]+\\)([,:.])', '\\1'];

const refused = (method: string, verb: string): Rule => [
  `^(.*) was refused ${method} /(?:api/v[0-9]+/)?(?:admin/)?([^/: ]*)[^ ]*: it (?:needs|is for) [^(]*`,
  `\\1 tried to ${verb} something their role doesn't allow (\\2). `,
];

const DETAILS: Record<string, Rule[]> = {
  'Refresh token reuse': [['^Token family revoked for user', 'User:']],
  'Impersonation started': [['^Acting as user .* \\(([^()]*)\\)', 'Role: \\1']],
  'Access refused': [
    refused('GET', 'open'),
    refused('[A-Z]+', 'do'),
    ['\\(audit\\)', '(activity log)'],
    ['\\(([a-z]+)-([a-z]+)\\)', '(\\1 \\2)'],
    ['outside their scope', 'not one of their orders'],
  ],
  'Signing refused': [[' \\([A-Z][A-Z0-9_]*\\):', ':']],
  'Hold released': [['The window was freed', 'The time is free again']],
  'Report e-signed': [
    [
      '^Attestation recorded as the (.*) signature \\([^)]*\\)',
      'Signature recorded as the \\1',
    ],
  ],
  'Testing information signed': [
    [
      'Document v([0-9]+) locked',
      'Version \\1 signed and can no longer be changed',
    ],
  ],
  'User updated': FIELD_NAMES,
  'Patient details updated': FIELD_NAMES,
  'Practice updated': FIELD_NAMES,
  'Company letterhead updated': FIELD_NAMES,
  'Test updated': [['^[^ ]+: ', 'Changed: '], ...FIELD_NAMES],
  'Test published': FIELD_NAMES,
  'Role created': [
    ROLE_KEY,
    ['scope practice', 'sees their own clinic only'],
    ['scope assigned', 'sees only the orders assigned to them'],
    ['scope location', 'sees only their own locations'],
    ['scope all', 'sees the whole company'],
  ],
  'Role updated': [ROLE_KEY],
  'Role deleted': [ROLE_KEY],
};

const SKILLS = 'Technician skills updated';
const ID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';

/** A condition on the audit event `e`: its saved words or its shown words contain `text`. */
export function activityMatches(text: string): {
  sql: string;
  params: Record<string, string>;
} {
  const params: Record<string, string> = { q: `%${text}%` };
  // Every word goes in as a parameter, so nothing in it is read as SQL.
  const param = (value: string) => {
    const name = `aw${Object.keys(params).length}`;
    params[name] = value;
    return `CAST(:${name} AS text)`;
  };
  // Fixed words use the plain function: it is much faster than an expression.
  const replaced = (from: string, [find, shown]: Rule) =>
    /^[\w ]+$/.test(find)
      ? `replace(${from}, ${param(find)}, ${param(shown)})`
      : `regexp_replace(${from}, ${param(find)}, ${param(shown)}, 'g')`;
  const byValue = (column: string, words: Record<string, string>) =>
    `CASE ${column} ${Object.entries(words)
      .map(([saved, shown]) => `WHEN ${param(saved)} THEN ${param(shown)}`)
      .join(' ')} END`;

  const details = Object.entries(DETAILS).map(
    ([action, rules]) =>
      `WHEN ${param(action)} THEN ${rules.reduce(replaced, 'e.detail')}`,
  );
  // The skills are saved as IDs and shown as a count.
  details.push(
    `WHEN ${param(SKILLS)} THEN regexp_replace(e.detail, ${param(`${ID}(?:, ${ID})*`)}, regexp_count(e.detail, ${param(ID)}) || ' tests')`,
  );
  const plain = `CASE e.action ${details.join(' ')} ELSE e.detail END`;
  const onBehalf: Rule = [
    '\\(impersonated by [^()]*\\)',
    '(done by someone else on their behalf)',
  ];
  // Only entries that show different words are worked out: the log can be long.
  const detail = `CASE WHEN e.detail LIKE ${param('%(impersonated by %')} THEN ${replaced(plain, onBehalf)} WHEN e.action IN (${[...Object.keys(DETAILS), SKILLS].map(param).join(', ')}) THEN ${plain} END`;
  const shownActor = `CASE WHEN e.actorRole = 'System' THEN ${byValue('e.actorName', ACTORS)} END`;
  const columns = [
    'e.action',
    'e.detail',
    'e.actorName',
    byValue('e.action', ACTIONS),
    shownActor,
    detail,
  ];
  return {
    sql: `(${columns.map((c) => `${c} ILIKE :q`).join(' OR ')})`,
    params,
  };
}
