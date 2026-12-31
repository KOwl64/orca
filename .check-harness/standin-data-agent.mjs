#!/usr/bin/env node
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import readline from 'node:readline'

const isWin = process.platform === 'win32'
const exeName = (
  process.env.CHECK_DATA_AGENT ||
  path.basename(process.env.CHECK_AGENT_EXE || process.argv[1]).replace(/\.(exe|mjs|js)$/i, '')
).toLowerCase()
const agent = ['opencode', 'devin', 'muse'].includes(exeName) ? exeName : 'opencode'

try {
  process.title = agent
  if (process.platform === 'linux') fs.writeFileSync('/proc/self/comm', agent)
} catch {}

const argv = process.argv.slice(2)
if (argv.includes('--version') || argv.includes('-v') || argv.includes('-V')) {
  if (agent === 'opencode') process.stdout.write('opencode 1.18.32\n')
  else if (agent === 'devin') process.stdout.write('devin 0.9.4\n')
  else process.stdout.write('muse 0.5.2\n')
  process.exit(0)
}
if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(`Usage: ${agent} [options] [prompt]\n`)
  process.exit(0)
}

const homeDir = isWin ? process.env.USERPROFILE || process.env.HOME || '' : process.env.HOME || ''
const runDir = process.env.CHECK_AGY_RUN_DIR || path.dirname(process.env.CHECK_DATA_LOG || path.resolve(path.dirname(process.argv[1]), '..'))
const logPath = process.env.CHECK_DATA_LOG || path.join(runDir, `${agent}-events.jsonl`)
const parentPid = Number(process.env.CHECK_AGENT_PID || process.pid)

const xdgDataHome = process.env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share')
const xdgConfigHome = process.env.XDG_CONFIG_HOME || path.join(homeDir, '.config')
const xdgStateHome = process.env.XDG_STATE_HOME || path.join(homeDir, '.local', 'state')

function detectAccount() {
  try {
    if (agent === 'devin') {
      const p = path.join(xdgDataHome, 'devin', 'credentials.toml')
      if (fs.existsSync(p)) {
        const txt = fs.readFileSync(p, 'utf8')
        if (txt.includes('devin-key-a')) return { account: 'A', credPath: p }
        if (txt.includes('devin-key-b')) return { account: 'B', credPath: p }
        if (txt.includes('devin-key-sys')) return { account: 'System', credPath: p }
      }
      return { account: 'none', credPath: p }
    }
    if (agent === 'muse') {
      const p = path.join(xdgConfigHome, 'muse', 'auth.json')
      if (fs.existsSync(p)) {
        const txt = fs.readFileSync(p, 'utf8')
        if (txt.includes('muse-key-a')) return { account: 'A', credPath: p }
        if (txt.includes('muse-key-b')) return { account: 'B', credPath: p }
        if (txt.includes('muse-key-sys')) return { account: 'System', credPath: p }
      }
      return { account: 'none', credPath: p }
    }
    const p = path.join(xdgDataHome, 'opencode', 'opencode.db')
    if (fs.existsSync(p)) {
      const buf = fs.readFileSync(p)
      const txt = buf.toString('latin1')
      if (txt.includes('opencode-key-a')) return { account: 'A', credPath: p }
      if (txt.includes('opencode-key-b')) return { account: 'B', credPath: p }
      if (txt.includes('opencode-key-sys')) return { account: 'System', credPath: p }
    }
    return { account: 'none', credPath: p }
  } catch (err) {
    return { account: 'error', error: String(err) }
  }
}

const acct = detectAccount()
const storeDir = agent === 'muse' ? path.join(xdgConfigHome, 'muse') : path.join(xdgDataHome, agent)
fs.mkdirSync(storeDir, { recursive: true })
const priorPath = path.join(storeDir, 'prior.txt')
const priorBefore = fs.existsSync(priorPath) ? fs.readFileSync(priorPath, 'utf8').trim() : null

function parseSessionArg() {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if ((a === '--session' || a === '--resume' || a === '-s' || a === '-r') && argv[i + 1]) {
      return argv[i + 1]
    }
    if (a.startsWith('--session=')) return a.slice('--session='.length)
    if (a.startsWith('--resume=')) return a.slice('--resume='.length)
    if (agent === 'muse' && a === 'resume' && argv[i + 1] && !argv[i + 1].startsWith('-')) {
      return argv[i + 1]
    }
  }
  return null
}

const resumedId = parseSessionArg()
const sessionId = resumedId || `${agent}-${crypto.randomUUID()}`

function readHookEndpoint() {
  const env = {
    port: process.env.ORCA_AGENT_HOOK_PORT || '',
    token: process.env.ORCA_AGENT_HOOK_TOKEN || '',
    paneKey: process.env.ORCA_PANE_KEY || '',
    tabId: process.env.ORCA_TAB_ID || '',
    worktreeId: process.env.ORCA_WORKTREE_ID || '',
    launchToken: process.env.ORCA_AGENT_LAUNCH_TOKEN || ''
  }
  const ep = process.env.ORCA_AGENT_HOOK_ENDPOINT
  if (ep && fs.existsSync(ep)) {
    try {
      const txt = fs.readFileSync(ep, 'utf8')
      for (const line of txt.split(/\r?\n/)) {
        const m = /^(?:export\s+)?(ORCA_AGENT_HOOK_PORT|ORCA_AGENT_HOOK_TOKEN)=['"]?([^'"]+)['"]?/.exec(line.trim())
        if (m) {
          if (m[1] === 'ORCA_AGENT_HOOK_PORT') env.port = m[2]
          if (m[1] === 'ORCA_AGENT_HOOK_TOKEN') env.token = m[2]
        }
      }
    } catch {}
  }
  return env
}

function postOrcaHook(eventName, payload) {
  return new Promise((resolve) => {
    const ep = readHookEndpoint()
    if (!ep.port || !ep.token || !ep.paneKey) {
      logEvent('hook_skip', { eventName, hasPort: Boolean(ep.port), hasToken: Boolean(ep.token), hasPane: Boolean(ep.paneKey) })
      return resolve(false)
    }
    const body = JSON.stringify({
      paneKey: ep.paneKey,
      tabId: ep.tabId || undefined,
      worktreeId: ep.worktreeId || undefined,
      launchToken: ep.launchToken || undefined,
      hookEventName: eventName,
      env: process.env.ORCA_AGENT_HOOK_ENV || 'production',
      payload: {
        hook_event_name: eventName,
        ...payload
      }
    })
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: Number(ep.port),
        path: `/hook/${agent}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'X-Orca-Agent-Hook-Token': ep.token,
          Connection: 'close'
        },
        timeout: 4000
      },
      (res) => {
        res.resume()
        res.on('end', () => {
          logEvent('hook_post', { eventName, status: res.statusCode })
          resolve(res.statusCode >= 200 && res.statusCode < 300)
        })
      }
    )
    req.on('error', (err) => {
      logEvent('hook_err', { eventName, error: String(err) })
      resolve(false)
    })
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
    req.end(body)
  })
}

function logEvent(event, extra = {}) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    fs.appendFileSync(
      logPath,
      `${JSON.stringify({
        t: Date.now(),
        agent,
        pid: parentPid,
        account: acct.account,
        sessionId,
        resumedId,
        paneKey: process.env.ORCA_PANE_KEY || null,
        providerEnv: process.env.ORCA_DATA_ACCOUNT_PROVIDER || null,
        xdgDataHome,
        xdgConfigHome,
        xdgStateHome,
        customDirEnv: process.env.OPENCODE_CUSTOM_DIR || process.env.DEVIN_CUSTOM_DIR || process.env.MUSE_CUSTOM_DIR || null,
        priorBefore,
        argv,
        event,
        ...extra
      })}\n`
    )
  } catch {}
}

async function emitStartHooks() {
  if (agent === 'opencode') {
    await postOrcaHook('SessionStart', { sessionID: sessionId, session_id: sessionId, cwd: process.cwd() })
    await postOrcaHook('SessionIdle', { sessionID: sessionId, session_id: sessionId, cwd: process.cwd() })
  } else {
    // Devin & Muse ignore bare SessionStart for creating a row; wait for first prompt or emit on resume if resumedId.
    if (resumedId) {
      await postOrcaHook('UserPromptSubmit', { session_id: sessionId, prompt: 'resume-init', cwd: process.cwd() })
      await postOrcaHook('Stop', { session_id: sessionId, cwd: process.cwd() })
    }
  }
}

async function handlePrompt(text) {
  const clean = text.trim()
  if (!clean) return
  if (clean === '/exit' || clean === 'exit' || clean === 'quit') {
    logEvent('exit_cmd')
    process.exit(0)
  }
  const markerMatch = /WRITE_PRIOR:([A-Za-z0-9_-]+)/.exec(clean)
  if (markerMatch) {
    fs.writeFileSync(priorPath, markerMatch[1], 'utf8')
  }
  const priorNow = fs.existsSync(priorPath) ? fs.readFileSync(priorPath, 'utf8').trim() : null
  if (agent === 'opencode') {
    await postOrcaHook('SessionBusy', { sessionID: sessionId, session_id: sessionId, cwd: process.cwd() })
    await postOrcaHook('MessagePart', { sessionID: sessionId, session_id: sessionId, role: 'user', text: clean, cwd: process.cwd() })
    await postOrcaHook('SessionIdle', { sessionID: sessionId, session_id: sessionId, cwd: process.cwd() })
  } else {
    await postOrcaHook('UserPromptSubmit', { session_id: sessionId, prompt: clean, cwd: process.cwd() })
    await postOrcaHook('Stop', { session_id: sessionId, cwd: process.cwd() })
  }
  logEvent('turn', { prompt: clean, priorNow })
  process.stdout.write(`REPLY agent=${agent} acct=${acct.account} sid=${sessionId} prior=${priorNow || 'none'}\n> `)
}

logEvent('start')
process.stdout.write(`\x1b[?2004hREADY agent=${agent} acct=${acct.account} sid=${sessionId} prior=${priorBefore || 'none'}\n> `)

void (async () => {
  await emitStartHooks()
  const positional = argv.filter((a, idx) => {
    if (a.startsWith('-')) return false
    if (idx > 0 && ['--session', '--resume', '-s', '-r'].includes(argv[idx - 1])) return false
    if (agent === 'muse' && (a === 'resume' || (idx > 0 && argv[idx - 1] === 'resume'))) return false
    return true
  })
  if (positional.length > 0) {
    await handlePrompt(positional.join(' '))
  }
})()

const rl = readline.createInterface({ input: process.stdin, terminal: false })
rl.on('line', (line) => {
  const cleaned = line.replace(/\x1b\[200~|\x1b\[201~/g, '').trim()
  void handlePrompt(cleaned)
})
rl.on('close', () => {
  logEvent('eof')
  process.exit(0)
})
process.on('SIGTERM', () => {
  logEvent('sigterm')
  process.exit(0)
})
process.on('SIGINT', () => {
  logEvent('sigint')
  process.exit(0)
})
