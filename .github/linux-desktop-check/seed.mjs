import fs from 'node:fs'
import path from 'node:path'

const runDir = process.argv[2]
const testCase = process.argv[3]
const isHeld = testCase.startsWith('heldworker')

function b64u(obj) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url')
}

function makeAgyToken(tag, sub) {
  const idToken = `${b64u({ alg: 'RS256', typ: 'JWT' })}.${b64u({
    iss: 'https://accounts.google.com',
    sub,
    aud: 'synthetic-client-id',
    exp: 4102444800
  })}.synthetic_sig`
  return JSON.stringify({
    auth_method: 'consumer',
    unified: false,
    token: {
      access_token: `at-acct-${tag}`,
      refresh_token: `rt-acct-${tag}`,
      expiry: tag === 'a' ? '2030-01-01T00:00:00Z' : '2020-01-01T00:00:00Z',
      token_type: 'Bearer'
    },
    id_token: idToken
  })
}

function writeToken(tag, sub) {
  const dir = path.join(runDir, 'home', '.gemini', 'antigravity-cli')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'antigravity-oauth-token'), makeAgyToken(tag, sub), { mode: 0o600 })
  const instPath = path.join(dir, 'installation_id')
  if (!fs.existsSync(instPath)) {
    fs.writeFileSync(instPath, '00000000-0000-4000-8000-000000000001\n', { mode: 0o600 })
  }
}

writeToken('a', '1001')
const now = Date.now()
const vaultDir = path.join(runDir, 'userData', 'antigravity-accounts')
fs.mkdirSync(vaultDir, { recursive: true })

const accounts = ['a', 'b', 'c'].map((id, i) => ({
  id,
  authMethod: 'consumer',
  createdAt: now - 3600000,
  updatedAt: now - 3600000,
  email: `${id}@example.invalid`,
  displayName: `Account ${id.toUpperCase()}`,
  subject: String(1001 + i),
  credentials: makeAgyToken(id, String(1001 + i))
}))
fs.writeFileSync(
  path.join(vaultDir, 'vault'),
  JSON.stringify({ accounts, selectedAccountId: 'a', accountOrder: ['a', 'b', 'c'] }),
  { mode: 0o600 }
)

const marks = Object.fromEntries(
  ['b', 'c'].map((id) => [`v1:m:${id}:a.gemini`, now + 4 * 3600000])
)
const scenario = {
  accounts: {
    A: { limitOnToken: 'TRIGGER_A', limitResetTargetMs: now + 4 * 3600000 },
    B: { usageSpent: isHeld },
    C: { usageSpent: isHeld }
  }
}
fs.writeFileSync(path.join(runDir, 'agy-scenario.json'), JSON.stringify(scenario, null, 2))

for (const file of ['orca-data.json', 'settings.json']) {
  const p = path.join(runDir, 'userData', file)
  const obj = JSON.parse(fs.readFileSync(p, 'utf8'))
  Object.assign(obj.settings, {
    accountCooldowns: { antigravity: marks },
    accountFallbackCooldowns: { antigravity: marks }
  })
  fs.writeFileSync(p, JSON.stringify(obj, null, 2))
}
