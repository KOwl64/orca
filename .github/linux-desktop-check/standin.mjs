#!/usr/bin/env node
// Synthetic Antigravity CLI stand-in for Linux desktop check.
// Supports:
//  1) `--version` / `-v`
//  2) `usage --output-format json` / `/usage` (multi-bucket Gemini + 3p groups)
//  3) `acp` (ACP JSON-RPC 2.0 over stdio for native chat & structured orchestration workers)
//  4) interactive terminal mode (PTY composer + real Orca antigravity-hook.sh invocation + --conversation resume)
//  5) `login` hold mode

import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'

const argv = process.argv.slice(2)
const identity={comm:fs.readFileSync("/proc/self/comm","utf8").trim(),exe:fs.readlinkSync("/proc/self/exe"),args:fs.readFileSync("/proc/self/cmdline","utf8").split("\0").slice(0,5)}

function opt(names) {
  for (const n of names) {
    const eq = argv.find((a) => a.startsWith(`${n}=`))
    if (eq !== undefined) return eq.slice(n.length + 1)
    const i = argv.indexOf(n)
    if (i >= 0 && i + 1 < argv.length) return argv[i + 1]
  }
  return undefined
}

const homeDir = process.env.HOME || ''
const geminiDir = opt(['--gemini-dir', '--gemini_dir']) || path.join(homeDir, '.gemini')
const appDataDir = opt(['--app-data-dir', '--app_data_dir']) || 'antigravity-cli'
const storeDir = path.join(geminiDir, appDataDir)

const runDir = fs.realpathSync(path.dirname(process.execPath) + '/..')
function local(file) {
  let f=path.resolve(file)
  while (!fs.existsSync(f)) f=path.dirname(f)
  const real=fs.realpathSync(f)
  if (real!==runDir && !real.startsWith(runDir+'/')) throw Error('outside fixture')
}
for(const file of [homeDir,storeDir,process.env.CHECK_AGY_LOG||runDir,process.env.CHECK_AGY_SCENARIO||runDir]) local(file)
const logPath = process.env.CHECK_AGY_LOG || path.join(runDir, 'agy-events.jsonl')
const scenarioPath = process.env.CHECK_AGY_SCENARIO || path.join(runDir, 'agy-scenario.json')
const seqPath = path.join(runDir, '.agy-seq')

function nextSeq(prefix) {
  let n = 1
  try {
    const fd = fs.openSync(seqPath, 'a+')
    try {
      const raw = fs.readFileSync(fd, 'utf8').trim()
      const lines = raw ? raw.split('\n').length : 0
      n = lines + 1
      fs.writeSync(fd, '1\n')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    n = Math.floor(Math.random() * 1e6)
  }
  return `${prefix}-${n}`
}

const procId = nextSeq('agy')
let startupAccount = null

function readAccountFromDisk() {
  try {
    const tokenPath=path.join(storeDir,'antigravity-oauth-token')
    local(tokenPath)
    const p=fs.existsSync(tokenPath)?tokenPath:null
    if (!p) return { tag: 'none', accessToken: null, email: null }
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'))
    const at = parsed?.token?.access_token || ''
    let tag = 'unknown'
    if (at.includes('acct-a') || at === 'at-a') tag = 'A'
    else if (at.includes('acct-b') || at === 'at-b') tag = 'B'
    else if (at.includes('acct-c') || at === 'at-c') tag = 'C'
    return { tag, accessToken: at, email: parsed?.email || null }
  } catch {
    return { tag: 'error', accessToken: null, email: null }
  }
}

function readAccount() {
  if (!startupAccount) startupAccount = readAccountFromDisk()
  return startupAccount
}

function readScenario() {
  try {
    if (fs.existsSync(scenarioPath)) {
      return JSON.parse(fs.readFileSync(scenarioPath, 'utf8'))
    }
  } catch {}
  return {}
}

function logEvent(event, extra = {}) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true })
    const acct = readAccount()
    const entry = {
      t: Date.now(),
      id: procId,
      pid: process.pid,
      account: acct.tag, slot:path.relative(runDir,storeDir), exact:acct.accessToken==='at-acct-'+acct.tag.toLowerCase(),
      event,
      ...extra
    }
    fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`)
  } catch {}
}

const MODEL_GEM = { modelId: 'gemini-3-pro-m', name: 'Gemini 3 Pro M' }
const MODEL_3P = { modelId: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }

function modelQuotaGroup(modelId) {
  const m = String(modelId || '').trim()
  if (/^(?:anthropic\/|openai\/)?(?:claude-|gpt-|o[134](?:-|$))/i.test(m)) return '3p'
  return 'gemini'
}

function defaultAccountConfig() {
  return {
    models: [MODEL_GEM, MODEL_3P],
    currentModelId: MODEL_GEM.modelId
  }
}

function accountConfig(tag) {
  const sc = readScenario()
  const cfg = sc.accounts?.[tag]
  return { ...defaultAccountConfig(), ...(cfg || {}) }
}

function formatResetSpec(cfg) {
  if (typeof cfg.limitResetTargetMs === 'number' && Number.isFinite(cfg.limitResetTargetMs)) {
    const secs = Math.max(2, Math.floor((cfg.limitResetTargetMs - Date.now()) / 1000))
    return `${secs}s`
  }
  return cfg.limitResetText || '96h0m0s'
}

function shouldHitLimit(cfg, promptText, modelId) {
  const grp = modelQuotaGroup(modelId)
  if (Array.isArray(cfg.limitGroups) && !cfg.limitGroups.includes(grp)) {
    return false
  }
  if (cfg.limitAlways) return true
  if (typeof cfg.limitOnToken === 'string' && promptText.includes(cfg.limitOnToken)) return true
  if (Array.isArray(cfg.limitOnToken) && cfg.limitOnToken.some((tok) => promptText.includes(tok))) {
    return true
  }
  if (cfg.limitOnTrigger && promptText.includes('TRIGGER_LIMIT')) return true
  if (
    cfg.limitOnContinue &&
    (promptText.includes('Continue where you left off') || /^continue\b/i.test(promptText.trim()))
  ) {
    return true
  }
  return false
}

function quotaNoticeText(modelId, resetSpec) {
  if (modelQuotaGroup(modelId) === '3p') {
    return `⚠ Third-party quota reached. Please upgrade your subscription to increase your limits. Resets in ${resetSpec}.`
  }
  return `⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in ${resetSpec}.`
}

function readTranscriptTokens(sessionId) {
  try {
    const p = path.join(storeDir, 'brain', sessionId, '.system_generated', 'logs', 'transcript_full.jsonl')
    if (!fs.existsSync(p)) return { found: false, tokens: [], path: p }
    const raw = fs.readFileSync(p, 'utf8')
    const tokens = []
    for (const tok of ['CONTEXT_TOKEN_ALPHA_771', 'CONTEXT_TOKEN_BETA_882', 'CONTEXT_TOKEN_TERM_553', 'CONTEXT_TOKEN_WORKER_664']) {
      if (raw.includes(tok)) tokens.push(tok)
    }
    return { found: true, tokens, bytes: Buffer.byteLength(raw), path: p }
  } catch {
    return { found: false, tokens: [] }
  }
}

function transcriptFilePath(sessionId) {
  return path.join(storeDir, 'brain', sessionId, '.system_generated', 'logs', 'transcript_full.jsonl')
}

function appendTranscriptUserInput(sessionId, cwd, userText, stepIndex) {
  try {
    const logsDir = path.join(storeDir, 'brain', sessionId, '.system_generated', 'logs')
    fs.mkdirSync(logsDir, { recursive: true })
    const userRow = JSON.stringify({
      step_index: stepIndex,
      source: 'USER_EXPLICIT',
      type: 'USER_INPUT',
      created_at: new Date().toISOString(),
      content: `<USER_REQUEST>\n${userText}\n</USER_REQUEST>`
    })
    const chunk = `${userRow}\n`
    fs.appendFileSync(path.join(logsDir, 'transcript_full.jsonl'), chunk)
    fs.appendFileSync(path.join(logsDir, 'transcript.jsonl'), chunk)
    const histRow = JSON.stringify({
      conversationId: sessionId,
      workspace: cwd,
      display: userText.slice(0, 200),
      timestamp: Date.now()
    })
    fs.appendFileSync(path.join(storeDir, 'history.jsonl'), `${histRow}\n`)
  } catch (err) {
    logEvent('transcript_write_error', { sessionId, error: String(err) })
  }
}

function appendTranscriptAssistant(sessionId, assistantText, stepIndex) {
  try {
    const logsDir = path.join(storeDir, 'brain', sessionId, '.system_generated', 'logs')
    fs.mkdirSync(logsDir, { recursive: true })
    const modelRow = JSON.stringify({
      step_index: stepIndex,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      created_at: new Date().toISOString(),
      content: assistantText
    })
    const chunk = `${modelRow}\n`
    fs.appendFileSync(path.join(logsDir, 'transcript_full.jsonl'), chunk)
    fs.appendFileSync(path.join(logsDir, 'transcript.jsonl'), chunk)
  } catch (err) {
    logEvent('transcript_write_error', { sessionId, error: String(err) })
  }
}

function writeTranscriptTurn(sessionId, cwd, userText, assistantText, stepStart) {
  appendTranscriptUserInput(sessionId, cwd, userText, stepStart)
  appendTranscriptAssistant(sessionId, assistantText, stepStart + 1)
}

function waitForGateFile(filePath, callback) {
  if (!filePath || fs.existsSync(filePath)) {
    callback()
    return
  }
  const timer = setInterval(() => {
    if (fs.existsSync(filePath)) {
      clearInterval(timer)
      callback()
    }
  }, 50)
  timer.unref()
}

// 1. Login hold mode

logEvent('spawn')
const tag=readAccount().tag
if (['B','C'].includes(tag)) {
 const f=path.join(storeDir,'antigravity-oauth-token')
 const login=JSON.parse(fs.readFileSync(f))
 const mark=path.join(runDir,'renewed-'+tag)
 if(fs.existsSync(mark) && login.token.refresh_token!=='new-'+tag){
    logEvent('rejected'); process.exit(1)
 }
 if(Date.parse(login.token.expiry)<Date.now() && argv.includes('usage')){
    logEvent('renew-request')
    login.token.refresh_token='new-'+tag
    login.token.access_token+='-renewed'
    login.token.expiry='2030-01-01T00:00:00Z'
    fs.writeFileSync(f,JSON.stringify(login))
    fs.writeFileSync(mark,'1')
    logEvent('renewed')
 }
}
if(argv.includes('usage')){
 logEvent('quota-request')
 if(tag==='B'&&runDir.includes('menu')&&!fs.existsSync(runDir+'/menu-open')) {
   for(let i=0;i<300&&!fs.existsSync(runDir+'/menu-open');i++) await new Promise(r=>setTimeout(r,20))
   await new Promise(r=>setTimeout(r,350))
 }
 if(accountConfig(tag).stall) await new Promise(r=>setTimeout(r,12500))
}
if (argv.includes('login')) {
  logEvent('login_hold', { argv })
  process.stdout.write('Open this URL to sign in: https://accounts.google.com/o/oauth2/v2/auth?state=check-hold\n')
  const keep = setInterval(() => {}, 60_000)
  process.stdin.resume()
  process.on('SIGTERM', () => {
    clearInterval(keep)
    logEvent('login_hold_sigterm')
    process.exit(0)
  })
  await new Promise(() => {})
}

// 2. Version probe
if (argv.includes('--version') || argv.includes('-v')) {
  logEvent('version', { argv })
  process.stdout.write('1.6.2\n')
  process.exit(0)
}

// 3. Usage probe: `agy usage --output-format json`
if (argv.includes('usage') || argv.includes('/usage')) {
  const acct = readAccount()
  const sc = readScenario()
  const acctCfg = sc.accounts?.[acct.tag] || {}

  if (acctCfg.usageError) {
    logEvent('usage', { argv, error: true })
    process.stderr.write('Failed to fetch usage (simulated error)\n')
    process.exit(1)
  }

  const spent = Boolean(acctCfg.usageSpent)
  const tpSpent = Boolean(acctCfg.tpUsageSpent)
  const defaultRem =
    typeof acctCfg.usageRemainingFraction === 'number'
      ? acctCfg.usageRemainingFraction
      : spent
        ? 0.0
        : 0.85

  const g5h =
    typeof acctCfg.gemini5hRemaining === 'number' ? acctCfg.gemini5hRemaining : defaultRem
  const gWk =
    typeof acctCfg.geminiWeeklyRemaining === 'number'
      ? acctCfg.geminiWeeklyRemaining
      : spent
        ? 0.0
        : typeof acctCfg.usageRemainingFraction === 'number'
          ? acctCfg.usageRemainingFraction
          : 0.36

  const tp5h =
    typeof acctCfg.tp5hRemaining === 'number' ? acctCfg.tp5hRemaining : tpSpent ? 0.0 : 0.85
  const tpWk =
    typeof acctCfg.tpWeeklyRemaining === 'number' ? acctCfg.tpWeeklyRemaining : tpSpent ? 0.0 : 0.85

  const g5hResetIso =
    acctCfg.gemini5hResetIso || new Date(Date.now() + 5 * 3600 * 1000).toISOString()
  const gWkResetIso =
    acctCfg.geminiWeeklyResetIso ||
    (typeof acctCfg.limitResetTargetMs === 'number'
      ? new Date(acctCfg.limitResetTargetMs).toISOString()
      : new Date(Date.now() + 96 * 3600 * 1000).toISOString())
  const tp5hResetIso =
    acctCfg.tp5hResetIso || new Date(Date.now() + 5 * 3600 * 1000).toISOString()
  const tpWkResetIso =
    acctCfg.tpWeeklyResetIso || new Date(Date.now() + 96 * 3600 * 1000).toISOString()

  const payload = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              {
                id: 'gemini-5h',
                name: '5-hour',
                window: '5h',
                remaining_fraction: g5h,
                reset_time: g5hResetIso
              },
              {
                id: 'gemini-weekly',
                name: 'Weekly',
                window: 'weekly',
                remaining_fraction: gWk,
                reset_time: gWkResetIso
              }
            ]
          },
          {
            name: 'Third-party',
            buckets: [
              {
                id: '3p-5h',
                name: '5-hour',
                window: '5h',
                remaining_fraction: tp5h,
                reset_time: tp5hResetIso
              },
              {
                id: '3p-weekly',
                name: 'Weekly',
                window: 'weekly',
                remaining_fraction: tpWk,
                reset_time: tpWkResetIso
              }
            ]
          }
        ]
      }
    }
  }
  logEvent('usage', { argv, g5h, gWk, tp5h, tpWk, gWkResetIso })
  process.stdout.write(`${JSON.stringify(payload)}\n`)
  process.exit(0)
}

// 4. Interactive terminal mode (when NOT `acp`)
if (!argv.includes('acp')) {
  const acct = readAccount()
  const resumedArg = opt(['--conversation', '--resume'])
  let conversationId = resumedArg || crypto.randomUUID()
  const cfgInit = accountConfig(acct.tag)
  let currentModel = opt(['--model', '-m']) || cfgInit.currentModelId || MODEL_GEM.modelId
  const initialPrompt = opt(['--prompt-interactive', '-p', '--prompt'])
  const cwd = process.cwd()
  let stepIndex = resumedArg ? 2 : 0
  let turnCount = 0

  logEvent('terminal/start', {
    argv,
    conversationId,
    model: currentModel,
    resumed: Boolean(resumedArg),
    paneKey: process.env.ORCA_PANE_KEY || null
  })

  function drawIdleComposer() {
    process.stdout.write(
      `\nAntigravity CLI 1.6.2 (Account ${acct.tag}, ${currentModel})\n` +
        `────────────────────────────────────────\n` +
        `> \n` +
        `────────────────────────────────────────\n` +
        `? for shortcuts\n`
    )
  }

  function invokeOrcaHook(eventName, payload) {
    const hookScript = path.join(homeDir, '.orca', 'agent-hooks', 'antigravity-hook.sh')
    if (!fs.existsSync(hookScript)) {
      logEvent('terminal/hook_missing', { eventName, hookScript })
      return
    }
    try {
      execFileSync('/bin/sh', [hookScript], {
        input: JSON.stringify(payload),
        env: { ...process.env, ORCA_ANTIGRAVITY_EVENT: eventName },
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 5000
      })
      logEvent('terminal/hook', {
        eventName,
        conversationId,
        model: currentModel,
        terminationReason: payload.terminationReason || null
      })
    } catch (err) {
      logEvent('terminal/hook_error', { eventName, error: String(err) })
    }
  }

  function cleanTerminalInput(raw) {
    return raw
      .replace(/\x1b\[200~/g, '')
      .replace(/\x1b\[201~/g, '')
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      .replace(/\r/g, '')
      .trim()
  }

  function runTerminalTurn(rawText) {
    const promptText = cleanTerminalInput(rawText)
    if (!promptText) return
    if (promptText === '/exit' || promptText === '/quit') {
      logEvent('terminal/exit_cmd', { conversationId })
      process.exit(0)
    }

    const cfg = accountConfig(acct.tag)
    turnCount += 1
    const hitLimit = shouldHitLimit(cfg, promptText, currentModel)
    const tPath = transcriptFilePath(conversationId)
    const prior = readTranscriptTokens(conversationId)
    const contextTokens = [
      ...new Set([
        ...prior.tokens,
        ...(promptText.includes('CONTEXT_TOKEN_TERM_553') ? ['CONTEXT_TOKEN_TERM_553'] : [])
      ])
    ]

    appendTranscriptUserInput(conversationId, cwd, promptText, stepIndex)
    stepIndex += 1

    logEvent('terminal/prompt', {
      conversationId,
      model: currentModel,
      turnCount,
      resumed: Boolean(resumedArg),
      promptPreview: promptText.slice(0, 260),
      priorTranscriptFound: prior.found,
      contextTokens,
      action: hitLimit ? 'quota_limit' : 'reply'
    })

    invokeOrcaHook('PreInvocation', {
      conversationId,
      model: currentModel,
      transcriptPath: tPath,
      lastUserInput: promptText
    })

    setTimeout(() => {
      if (hitLimit) {
        const resetSpec = formatResetSpec(cfg)
        const notice = quotaNoticeText(currentModel, resetSpec)
        logEvent('refusal',{conversationId})
        process.stdout.write(`\n${notice}\n`)
        invokeOrcaHook('Stop', {
          conversationId,
          model: currentModel,
          transcriptPath: tPath,
          fullyIdle: true,
          terminationReason: 'ERROR',
          error: notice
        })
        drawIdleComposer()
        return
      }

      const tokenNote = promptText.includes('SEED_TERM')
        ? 'Remember code CONTEXT_TOKEN_TERM_553.'
        : ''
      const sawContext = contextTokens.length > 0 && !tokenNote
      const replyText = `Terminal completed on Account ${acct.tag} using ${currentModel}. ${tokenNote}${sawContext ? ` Earlier context verified (${contextTokens.join(', ')}).` : ''}`.trim()
      appendTranscriptAssistant(conversationId, replyText, stepIndex)
      stepIndex += 1
      process.stdout.write(`\n${replyText}\n`)
      invokeOrcaHook('Stop', {
        conversationId,
        model: currentModel,
        transcriptPath: tPath,
        fullyIdle: true,
        terminationReason: 'COMPLETED'
      })
      drawIdleComposer()
    }, 180)
  }

  drawIdleComposer()
  logEvent('terminal/ready', {conversationId,identity})

  if (initialPrompt) {
    setTimeout(() => runTerminalTurn(initialPrompt), 400)
  }

  // Bracketed-paste-aware stdin reader so multi-line pastes (like orchestration worker briefs)
  // are processed as a single prompt instead of one turn per line.
  let buf = ''
  let inPaste = false
  let pasteBuf = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (chunk) => {
    logEvent('terminal/input', {conversationId,bytes:chunk.length,enter:/[\r\n]/.test(chunk)})
    buf += chunk
    while (buf.length > 0) {
      if (inPaste) {
        const endIdx = buf.indexOf('\x1b[201~')
        if (endIdx < 0) {
          pasteBuf += buf
          buf = ''
          break
        }
        pasteBuf += buf.slice(0, endIdx)
        buf = buf.slice(endIdx + 6)
        inPaste = false
        continue
      }
      const startIdx = buf.indexOf('\x1b[200~')
      const nlIdx = buf.search(/[\r\n]/)
      if (startIdx >= 0 && (nlIdx < 0 || startIdx < nlIdx)) {
        pasteBuf += buf.slice(0, startIdx)
        buf = buf.slice(startIdx + 6)
        inPaste = true
        continue
      }
      if (nlIdx < 0) break
      const line = pasteBuf + buf.slice(0, nlIdx)
      pasteBuf = ''
      buf = buf.slice(nlIdx + 1)
      if (line.trim()) runTerminalTurn(line)
    }
  })
  process.stdin.on('end', () => {
    logEvent('terminal/stdin_close', { conversationId })
    process.exit(0)
  })
  process.stdin.resume()
  process.on('SIGINT', () => {
    logEvent('terminal/sigint', { conversationId })
    process.exit(0)
  })
  process.on('SIGTERM', () => {
    logEvent('terminal/sigterm', { conversationId })
    process.exit(0)
  })
  process.on('SIGHUP', () => {
    logEvent('terminal/sighup', { conversationId })
    process.exit(0)
  })
  await new Promise(() => {})
}

// 5. ACP mode over stdio
const sessions = new Map() // sessionId -> { cwd, currentModelId, mode, turnCount, stepIndex }

function buildModeConfigOption(modeValue = 'default') {
  const known = new Set(['default', 'plan', 'bypassPermissions', 'ask', 'auto', modeValue])
  return {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: modeValue,
    options: [...known].map((v) => ({ value: v, name: v }))
  }
}

function send(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function fail(id, code, message, data) {
  send({
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) }
  })
}

function notify(method, params) {
  send({ jsonrpc: '2.0', method, params })
}

const initResult = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    promptCapabilities: {},
    sessionCapabilities: { resume: {}, close: {}, load: {}, list: {}, fork: {} },
    mcpCapabilities: { http: true },
    _meta: { antigravity: { systemPrompt: { append: true } } }
  },
  agentInfo: { name: 'Antigravity ACP Server', version: '1.6.2' },
  authMethods: []
}

logEvent('start', { argv })

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch {
    return
  }
  if (msg.id === undefined) return

  const acct = readAccount()
  const cfg = accountConfig(acct.tag)
  const method = msg.method
  logEvent('rpc-request',{method})
  const params = msg.params || {}

  if (method === 'initialize') {
    const doInit = () => {
      logEvent('initialize', { protocolVersion: params.protocolVersion ?? 1 })
      reply(msg.id, initResult)
    }
    if (cfg.initGateFile) {
      logEvent('initialize_waiting_gate', { gateFile: cfg.initGateFile })
      waitForGateFile(cfg.initGateFile, doInit)
      return
    }
    doInit()
    return
  }

  if (method === 'session/list') {
    if (acct.tag === 'none') {
      logEvent('session/list', { signedIn: false })
      fail(msg.id, -32000, 'Authentication required')
      return
    }
    const list = []
    for (const [sid, s] of sessions.entries()) {
      list.push({ sessionId: sid, cwd: s.cwd })
    }
    logEvent('session/list', { count: list.length })
    reply(msg.id, { sessions: list })
    return
  }

  if (method === 'session/new') {
    const doNew = () => {
      const sid = crypto.randomUUID()
      const models = cfg.models
      const currentModelId = cfg.currentModelId
      sessions.set(sid, {
        cwd: params.cwd || process.cwd(),
        currentModelId,
        mode: 'default',
        turnCount: 0,
        stepIndex: 0
      })
      logEvent('session/new', {
        sessionId: sid,
        cwd: params.cwd || process.cwd(),
        availableModels: models.map((m) => m.modelId),
        currentModelId
      })
      reply(msg.id, {
        sessionId: sid,
        configOptions: [buildModeConfigOption('default')],
        models: {
          availableModels: models,
          currentModelId
        }
      })
    }
    if (cfg.newGateFile) {
      logEvent('session/new_waiting_gate', { gateFile: cfg.newGateFile })
      waitForGateFile(cfg.newGateFile, doNew)
      return
    }
    doNew()
    return
  }

  if (method === 'session/load' || method === 'session/resume') {
    const sid = params.sessionId
    const doLoad = () => {
      if (cfg.loadNotFound) {
        logEvent(method, { sessionId: sid, action: 'not_found' })
        fail(msg.id, -32002, `Session not found: ${sid}`)
        return
      }
      const models = cfg.models
      const currentModelId = cfg.currentModelId
      const existing = sessions.get(sid)
      const transcriptInfo = readTranscriptTokens(sid)
      sessions.set(sid, {
        cwd: params.cwd || existing?.cwd || process.cwd(),
        currentModelId,
        mode: existing?.mode || 'default',
        turnCount: existing?.turnCount ?? 1,
        stepIndex: existing?.stepIndex ?? 2,
        priorTranscriptFound: transcriptInfo.found,
        priorTranscriptTokens: transcriptInfo.tokens
      })
      logEvent(method, {
        sessionId: sid,
        cwd: params.cwd || process.cwd(),
        availableModels: models.map((m) => m.modelId),
        currentModelId,
        priorTranscriptFound: transcriptInfo.found,
        priorTranscriptTokens: transcriptInfo.tokens
      })
      reply(msg.id, {
        configOptions: [buildModeConfigOption(existing?.mode || 'default')],
        models: {
          availableModels: models,
          currentModelId
        }
      })
    }
    if (cfg.loadGateFile) {
      logEvent(`${method}_waiting_gate`, { sessionId: sid, gateFile: cfg.loadGateFile })
      waitForGateFile(cfg.loadGateFile, doLoad)
      return
    }
    doLoad()
    return
  }

  if (method === 'session/set_model') {
    const sid = params.sessionId
    const modelId = params.modelId
    logEvent('session/set_model', { sessionId: sid, modelId })
    const s = sessions.get(sid)
    if (s) s.currentModelId = modelId
    reply(msg.id, {})
    return
  }

  if (method === 'session/set_config_option') {
    const sid = params.sessionId
    const configId = params.configId
    const value = params.value
    const s = sessions.get(sid)
    logEvent('session/set_config_option', { sessionId: sid, configId, value })
    if (s) {
      if (configId === 'mode') s.mode = value
      if (configId === 'model') s.currentModelId = value
    }
    reply(msg.id, { configOptions: [buildModeConfigOption(s?.mode || value || 'default')] })
    return
  }

  if (method === 'session/prompt') {
    const sid = params.sessionId
    const s = sessions.get(sid) || {
      cwd: process.cwd(),
      currentModelId: cfg.currentModelId,
      turnCount: 0,
      stepIndex: 0
    }
    sessions.set(sid, s)
    const promptBlocks = Array.isArray(params.prompt) ? params.prompt : []
    const promptText = promptBlocks
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
    s.turnCount += 1

    const hitLimit = shouldHitLimit(cfg, promptText, s.currentModelId)
    const transcriptNow = readTranscriptTokens(sid)
    const contextTokens = [
      ...new Set([
        ...(s.priorTranscriptTokens || []),
        ...transcriptNow.tokens,
        ...(promptText.includes('CONTEXT_TOKEN_ALPHA_771') ? ['CONTEXT_TOKEN_ALPHA_771'] : []),
        ...(promptText.includes('CONTEXT_TOKEN_BETA_882') ? ['CONTEXT_TOKEN_BETA_882'] : []),
        ...(promptText.includes('CONTEXT_TOKEN_WORKER_664') ? ['CONTEXT_TOKEN_WORKER_664'] : [])
      ])
    ]

    logEvent('session/prompt', {
      sessionId: sid,
      model: s.currentModelId,
      group: modelQuotaGroup(s.currentModelId),
      turnCount: s.turnCount,
      promptLen: promptText.length,
      promptPreview: promptText.slice(0, 260),
      priorTranscriptFound: Boolean(s.priorTranscriptFound || transcriptNow.found),
      contextTokens,
      action: hitLimit ? 'quota_limit' : 'reply'
    })

    notify('session/update', {
      sessionId: sid,
      update: { sessionUpdate: 'usage_update', used: 10, size: 1048576 }
    })
    notify('session/update', {
      sessionId: sid,
      update: {
        sessionUpdate: 'user_message_chunk',
        content: { type: 'text', text: promptText }
      }
    })

    if (hitLimit) {
      const resetSpec = formatResetSpec(cfg)
      const notice = quotaNoticeText(s.currentModelId, resetSpec)
      logEvent('refusal',{sessionId:sid})
      notify('session/update', {
        sessionId: sid,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text: `\n${notice}\n`
          }
        }
      })
      reply(msg.id, { stopReason: 'end_turn' })
      return
    }

    const tokenNote = promptText.includes('SEED_ALPHA')
      ? 'Remember code CONTEXT_TOKEN_ALPHA_771.'
      : promptText.includes('SEED_BETA')
        ? 'Remember code CONTEXT_TOKEN_BETA_882.'
        : promptText.includes('SEED_WORKER')
          ? 'Remember code CONTEXT_TOKEN_WORKER_664.'
          : ''
    const sawContext = contextTokens.length > 0 && !tokenNote
    const replyText = `Completed on Account ${acct.tag} using ${s.currentModelId}. ${tokenNote}${sawContext ? ` Earlier context verified (${contextTokens.join(', ')}).` : ''}`.trim()

    writeTranscriptTurn(sid, s.cwd, promptText, replyText, s.stepIndex)
    s.stepIndex += 2

    notify('session/update', {
      sessionId: sid,
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: replyText }
      }
    })
    notify('session/update', {
      sessionId: sid,
      update: { sessionUpdate: 'usage_update', used: 25, size: 1048576 }
    })
    reply(msg.id, {
      stopReason: 'end_turn',
      usage: {
        inputTokens: 20,
        outputTokens: 12,
        cachedReadTokens: 0,
        cachedWriteTokens: 0,
        thoughtTokens: 0,
        totalTokens: 32
      }
    })
    return
  }

  if (method === 'session/cancel' || method === 'session/close') {
    logEvent(method, { sessionId: params.sessionId })
    reply(msg.id, {})
    return
  }

  logEvent('unknown_method', { method })
  reply(msg.id, {})
})

rl.on('close', () => {
  logEvent('stdin_close')
  process.exit(0)
})

process.on('SIGTERM', () => {
  logEvent('sigterm')
  process.exit(0)
})
