/**
 * Compile and test firestore.rules WITHOUT deploying them.
 *
 *   npm run test:rules
 *
 * Why this exists: the rules are the only thing standing between a public form
 * and the province's data, and a rules expression that throws denies the write.
 * A mistake here does not show up as a red build — it shows up as seventy
 * parishes unable to file, on a Sunday, with nobody able to fix it until
 * somebody notices. The Firestore emulator would be the usual answer but it
 * needs a JDK; this needs nothing but a login.
 *
 * It calls firebaserules.googleapis.com projects:test, which compiles the
 * source inline and runs test cases against it. Nothing is written, and no
 * ruleset is released — publishing is still a deliberate act in the console or
 * `firebase deploy --only firestore:rules`.
 *
 * Credentials, in order of preference:
 *   1. RULES_TOKEN            an access token you already have
 *   2. gcloud ADC             gcloud auth application-default login
 *   3. service-account.json   needs roles/firebaserules.firebaseRulesAdmin
 */
import { readFile } from 'node:fs/promises'
import { createSign } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = await readFile(join(ROOT, 'firestore.rules'), 'utf8')

// ---------------------------------------------------------------- credentials

async function accessToken() {
  if (process.env.RULES_TOKEN) return { token: process.env.RULES_TOKEN, how: 'RULES_TOKEN' }

  try {
    // shell: true because gcloud ships as gcloud.cmd on Windows, and
    // execFileSync cannot launch a .cmd directly — without it this throws
    // ENOENT and silently falls through to a service account that, on this
    // project, is not allowed to test rules.
    const token = execFileSync('gcloud auth application-default print-access-token', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: true,
    }).trim()
    if (token) return { token, how: 'gcloud application-default credentials' }
  } catch {
    /* fall through to the service account */
  }

  const sa = JSON.parse(await readFile(join(ROOT, 'service-account.json'), 'utf8'))
  const b64 = (v) =>
    Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  )}`
  const signer = createSign('RSA-SHA256')
  signer.update(unsigned)
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${b64(signer.sign(sa.private_key))}`,
    }),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(`token request failed: ${JSON.stringify(body)}`)
  return { token: body.access_token, how: `service account ${sa.client_email}` }
}

async function projectId() {
  if (process.env.GCLOUD_PROJECT) return process.env.GCLOUD_PROJECT
  try {
    const sa = JSON.parse(await readFile(join(ROOT, 'service-account.json'), 'utf8'))
    if (sa.project_id) return sa.project_id
  } catch {
    /* not present in every checkout */
  }
  const env = await readFile(join(ROOT, '.env'), 'utf8')
  const match = env.match(/^\s*VITE_FIREBASE_PROJECT_ID\s*=\s*(.+)$/m)
  if (!match) throw new Error('cannot determine the project id')
  return match[1].trim().replace(/^["']|["']$/g, '')
}

// ----------------------------------------------------------------- test cases

const DB = '/databases/(default)/documents'
const PARISH = 'P1'
/** A Sunday inside the tracking window; the request clock is set to it. */
const SUNDAY = '2026-09-13'
const WEEKDAY = '2026-09-15'
const ON_RECORD = 'Olayiwola David'
const ADMIN_UID = 'admin-uid'

/**
 * Firestore rules read the world through get() and exists(), so a test case has
 * to supply the documents the rule will look at. Timestamps go in as plain
 * RFC3339 strings — anything else silently fails `createdAt == request.time`.
 */
function world({
  pastorName = ON_RECORD,
  exception = false,
  openForAll = false,
  admin = false,
  superAdmin = true,
} = {}) {
  return [
    {
      function: 'get',
      args: [{ exactValue: `${DB}/parishes/${PARISH}` }],
      result: { value: { data: { name: 'KINGS PAVILION', status: 'active', pastorName } } },
    },
    { function: 'exists', args: [{ exactValue: `${DB}/parishes/${PARISH}` }], result: { value: true } },
    { function: 'exists', args: [{ exactValue: `${DB}/settings/submission` }], result: { value: false } },
    {
      function: 'exists',
      args: [{ exactValue: `${DB}/submissionExceptions/${PARISH}_${SUNDAY}` }],
      result: { value: exception },
    },
    {
      function: 'exists',
      args: [{ exactValue: `${DB}/submissionExceptions/${PARISH}_${WEEKDAY}` }],
      result: { value: exception },
    },
    { function: 'exists', args: [{ exactValue: `${DB}/openSundays/${SUNDAY}` }], result: { value: openForAll } },
    { function: 'exists', args: [{ exactValue: `${DB}/openSundays/${WEEKDAY}` }], result: { value: openForAll } },
    { function: 'exists', args: [{ exactValue: `${DB}/admins/${ADMIN_UID}` }], result: { value: admin } },
    {
      function: 'get',
      args: [{ exactValue: `${DB}/admins/${ADMIN_UID}` }],
      result: { value: { data: { role: superAdmin ? 'super' : 'admin' } } },
    },
  ]
}

function attendance({ pastorName, date = SUNDAY, filedAt }) {
  return {
    parishId: PARISH,
    parishName: 'KINGS PAVILION',
    pastorName,
    date,
    attendance: 52,
    note: '',
    source: 'parish-form',
    createdAt: filedAt,
    updatedAt: filedAt,
  }
}

/** `filedOn` is the day the request is made; by default the Sunday itself. */
function submitCase(label, expectation, submitted, opts = {}) {
  const date = opts.date ?? SUNDAY
  const filedAt = `${opts.filedOn ?? date}T12:00:00Z`
  return {
    label,
    expectation,
    request: {
      auth: opts.auth ?? null,
      method: 'create',
      path: `${DB}/attendance/${PARISH}_${date}`,
      time: filedAt,
      resource: { data: attendance({ pastorName: submitted, date, filedAt }) },
    },
    functionMocks: world(opts),
  }
}

/** A super admin opening `date` for every parish, done on the Tuesday after. */
function openSundayCase(label, expectation, opts = {}) {
  const date = opts.date ?? SUNDAY
  const filedAt = `${WEEKDAY}T12:00:00Z`
  return {
    label,
    expectation,
    request: {
      auth: opts.auth === undefined ? { uid: ADMIN_UID, token: { email: 'admin@example.com' } } : opts.auth,
      method: 'create',
      path: `${DB}/openSundays/${opts.id ?? date}`,
      time: filedAt,
      resource: { data: { date, reason: '', openedBy: 'admin@example.com', createdAt: filedAt } },
    },
    functionMocks: world({ admin: true, ...opts }),
  }
}

function contactCase(label, expectation, pastorName, opts = {}) {
  return {
    label,
    expectation,
    request: {
      auth: null,
      method: 'create',
      path: `${DB}/parishContacts/${PARISH}`,
      time: `${SUNDAY}T12:00:00Z`,
      resource: { data: { phone: '07024444000', pastorName, lastSeenOn: SUNDAY } },
    },
    functionMocks: world(opts),
  }
}

const cases = [
  // --- the name lock ---------------------------------------------------------
  submitCase('return under the pastor of record is accepted', 'ALLOW', ON_RECORD),
  submitCase('a different capitalisation is accepted', 'ALLOW', 'olayiwola DAVID'),
  submitCase('stray outer spacing is accepted', 'ALLOW', `  ${ON_RECORD} `),
  submitCase('a different pastor is refused', 'DENY', 'Adedayo Gabriel'),
  submitCase('a near-miss name is refused', 'DENY', 'Olayiwola Davids'),
  submitCase('an empty name is refused', 'DENY', ''),
  submitCase('an unconfirmed parish cannot file at all', 'DENY', 'Anybody At All', {
    pastorName: '',
  }),

  // --- Sundays only ----------------------------------------------------------
  // 2026-09-13 is a Sunday and 2026-09-15 a Tuesday; the request clock moves
  // with the date, which is exactly the case the old rules let through.
  submitCase('filing on a weekday is refused', 'DENY', ON_RECORD, { date: WEEKDAY }),
  submitCase('a granted exception still opens a weekday', 'ALLOW', ON_RECORD, {
    date: WEEKDAY,
    exception: true,
  }),

  // --- a Sunday re-opened for every parish -----------------------------------
  submitCase('a missed Sunday stays closed during the week', 'DENY', ON_RECORD, {
    filedOn: WEEKDAY,
  }),
  submitCase('a Sunday opened for every parish can be filed during the week', 'ALLOW', ON_RECORD, {
    filedOn: WEEKDAY,
    openForAll: true,
  }),
  submitCase('an open Sunday still requires the pastor of record', 'DENY', 'Adedayo Gabriel', {
    filedOn: WEEKDAY,
    openForAll: true,
  }),
  openSundayCase('a super admin may open a Sunday for every parish', 'ALLOW'),
  openSundayCase('a plain admin may not open a Sunday for every parish', 'DENY', {
    superAdmin: false,
  }),
  openSundayCase('the public may not open a Sunday', 'DENY', { auth: null, admin: false }),
  openSundayCase('an open Sunday must be filed under its own date', 'DENY', { id: '2026-09-20' }),
  openSundayCase('only a tracked Sunday can be opened', 'DENY', { date: '2026-08-30' }),

  // --- everything the name lock must not have broken -------------------------
  submitCase('a super admin may back-fill a weekday under any name', 'ALLOW', 'Provincial Office', {
    date: WEEKDAY,
    auth: { uid: ADMIN_UID, token: { email: 'admin@example.com' } },
    admin: true,
  }),
  submitCase('a plain admin may back-fill too', 'ALLOW', 'Provincial Office', {
    date: WEEKDAY,
    auth: { uid: ADMIN_UID, token: { email: 'admin@example.com' } },
    admin: true,
    superAdmin: false,
  }),

  // --- the contact card, which feeds the Pastors page ------------------------
  contactCase('contact card under the pastor of record is accepted', 'ALLOW', ON_RECORD),
  contactCase('contact card under a different name is refused', 'DENY', 'Somebody Else'),
  contactCase('contact card on an unconfirmed parish is accepted', 'ALLOW', 'New Pastor', {
    pastorName: '',
  }),
]

// --------------------------------------------------------------------- run it

const { token, how } = await accessToken()
const project = await projectId()
console.log(`project ${project} — authenticated via ${how}\n`)

const res = await fetch(`https://firebaserules.googleapis.com/v1/projects/${project}:test`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    source: { files: [{ name: 'firestore.rules', content: source }] },
    testSuite: {
      testCases: cases.map(({ label: _l, ...c }) => ({ ...c, expressionReportLevel: 'NONE' })),
    },
  }),
})

const body = await res.json()
if (!res.ok) {
  if (res.status === 403) {
    console.error(
      `Denied: ${how} cannot test rules on ${project}.\n` +
        'Sign in as yourself with `gcloud auth application-default login`, or grant the\n' +
        'service account roles/firebaserules.firebaseRulesAdmin.',
    )
  } else {
    console.error('Rules API error:', JSON.stringify(body, null, 2))
  }
  process.exit(1)
}

const issues = body.issues ?? []
for (const i of issues) {
  console.log(`  [${i.severity}] line ${i.sourcePosition?.line} — ${i.description}`)
}
const compileErrors = issues.filter((i) => i.severity === 'ERROR')
console.log(`compile: ${compileErrors.length === 0 ? 'OK' : `${compileErrors.length} error(s)`}`)
if (compileErrors.length > 0) process.exit(1)

const results = body.testResults ?? []
let failed = 0
console.log(`\n${results.length} test cases`)
results.forEach((r, i) => {
  const ok = r.state === 'SUCCESS'
  if (!ok) failed++
  console.log(`  ${ok ? 'pass' : 'FAIL'}  ${cases[i].label}`)
  if (!ok && r.debugMessages) for (const m of r.debugMessages) console.log(`        ${m}`)
})

console.log(`\n${results.length - failed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)
