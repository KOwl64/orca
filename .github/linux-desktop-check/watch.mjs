import fs from 'node:fs'
import path from 'node:path'

const runDir = process.argv[2]
const testCase = process.argv[3]
const inspectPort = Number(process.argv[4])
const worktree = process.argv[5]
const isHeld = testCase.startsWith('heldworker')

const log = (...args) =>
  fs.appendFileSync(path.join(runDir, 'logpoints'), `${Date.now()} ${args.join(' ')}\n`)

let target
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
    if (list?.[0]?.webSocketDebuggerUrl) {
      target = list[0]
      break
    }
  } catch {}
  await new Promise((r) => setTimeout(r, 200))
}
if (!target) {
  throw new Error(`No inspector target on 127.0.0.1:${inspectPort}`)
}

const ws = new WebSocket(target.webSocketDebuggerUrl)
const pending = new Map()
let nextId = 0

function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

ws.onmessage = ({ data }) => {
  const { method, params, id, result, error } = JSON.parse(data)
  if (method === 'Runtime.consoleAPICalled' && params.args?.[0]?.value === 'CHECK_DIAG') {
    log(...params.args.map((x) => (x.value !== undefined ? x.value : x.description ?? '')))
  }
  if (method === 'Debugger.breakpointResolved') {
    log('resolved', params.breakpointId)
  }
  if (method === 'Debugger.paused') {
    call('Debugger.resume').catch(() => {})
  }
  if (id) {
    const p = pending.get(id)
    pending.delete(id)
    if (error) p.reject(new Error(error.message))
    else p.resolve(result)
  }
}

await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = reject
})
await call('Runtime.enable')
await call('Debugger.enable')

function listJsFiles(dir) {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith('.js'))
    .map((n) => path.join(dir, n))
}

const candidates = [
  ...listJsFiles(path.join(worktree, 'out/main')),
  ...listJsFiles(path.join(worktree, 'out/main/chunks'))
]

async function setLogpoint(filePath, source, pos, expr, label) {
  if (pos < 0) return null
  const lines = source.slice(0, pos).split('\n')
  const lineNumber = lines.length - 1
  const columnNumber = lines.at(-1).length
  const res = await call('Debugger.setBreakpointByUrl', {
    url: `file://${filePath}`,
    lineNumber,
    columnNumber,
    condition: expr
  })
  log('armed', label, path.basename(filePath), lineNumber, columnNumber, res.locations.length)
  return res
}

let foundHoldAnchor = false
let foundReason = false

for (const filePath of candidates) {
  const s = fs.readFileSync(filePath, 'utf8')

  const recheckMatch = s.match(
    /readOtherAccounts\((["'`])antigravity\1[\s\S]{0,260}?([\w.$]+)\.serializeAutomaticSwitch\(/
  )
  if (recheckMatch) {
    foundHoldAnchor = true
    const svcVar = recheckMatch[2]
    const pos = recheckMatch.index
    if (isHeld) {
      const expr =
        `!globalThis.__checkHeld && (` +
        `globalThis.__checkHeld = true, ` +
        `console.log("CHECK_DIAG", "check-start"), ` +
        `((svc) => { ` +
        `const orig = svc.runPromptFreeUsageOp; ` +
        `svc.runPromptFreeUsageOp = function(op) { ` +
        `svc.runPromptFreeUsageOp = orig; ` +
        `return orig.call(this, async (ctx) => { ` +
        `console.log("CHECK_DIAG", "login-held"); ` +
        `await new Promise((res) => setTimeout(res, 17000)); ` +
        `console.log("CHECK_DIAG", "login-released"); ` +
        `return op(ctx); ` +
        `}); }; })(${svcVar}), ` +
        `false)`
      await setLogpoint(filePath, s, pos, expr, `login-probe:${svcVar}`)
    } else {
      await setLogpoint(
        filePath,
        s,
        pos,
        '(console.log("CHECK_DIAG","check-start"),false)',
        'check-start'
      )
    }
  }

  const reasonIdx = s.indexOf('accounts.automaticSwitchReason.allCoolingDown')
  if (reasonIdx >= 0) {
    foundReason = true
    const retIdx = s.lastIndexOf('return ', reasonIdx)
    if (retIdx >= 0) {
      await setLogpoint(
        filePath,
        s,
        retIdx + 7,
        '(console.log("CHECK_DIAG","reason","all-cooling-down"),false)',
        'reason'
      )
    }
  }

  const contIdx = s.indexOf('automatic_account_switch_continued')
  if (contIdx >= 0) {
    const semiIdx = s.lastIndexOf(';', contIdx)
    if (semiIdx >= 0) {
      await setLogpoint(
        filePath,
        s,
        semiIdx + 1,
        '(console.log("CHECK_DIAG","continued"),false)',
        'continued'
      )
    }
  }

  const endMatch = s.match(/end\((\w+),\w+,\w+,(\w+)\)\{if\(\w+\|\|!(\w+)\)return .{0,45}reread:/)
  if (endMatch) {
    await setLogpoint(
      filePath,
      s,
      endMatch.index + endMatch[0].indexOf('if('),
      `(console.log("CHECK_DIAG","end",${endMatch[3]}??"none",${endMatch[2]}??"none"),false)`,
      'end'
    )
  }

  const deferMatch = s.match(/defer\(\w+,\w+,(\w+),\w+=\[\]\)\{\w+\.busyUntil=/)
  if (deferMatch) {
    await setLogpoint(
      filePath,
      s,
      deferMatch.index + deferMatch[0].indexOf('{') + 1,
      `(console.log("CHECK_DIAG","busy",${deferMatch[1]}),false)`,
      'busy'
    )
  }
}

if (!foundHoldAnchor) {
  throw new Error('Could not find Antigravity backup recheck anchor in out/main')
}
log('watch-ready', `holdAnchor=${foundHoldAnchor}`, `reason=${foundReason}`)

ws.onclose = () => process.exit(0)
