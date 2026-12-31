#!/usr/bin/env node
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(path.join(process.env.CHECK_WORKTREE, 'node_modules/playwright-core'))

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k.startsWith('--')) {
      const name = k.slice(2)
      const val = argv[i + 1]
      if (val === undefined || val.startsWith('--')) out[name] = true
      else {
        out[name] = val
        i++
      }
    }
  }
  return out
}

const args = parseArgs(process.argv.slice(2))
const testCase = String(args.case)
const runDir = String(args['run-dir'])
const cdpPort = Number(args['cdp-port'])
const isHeldWorker = testCase.startsWith('heldworker')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const MODEL_GEM = { modelId: 'gemini-3-pro-m', name: 'Gemini 3 Pro M' }
const eventsPath = path.join(runDir, 'agy-events.jsonl')
const repoPath = path.join(runDir, 'sample-project')

function readLogpoints() {
  try {
    return fs.readFileSync(path.join(runDir, 'logpoints'), 'utf8')
  } catch {
    return ''
  }
}

function readEvents() {
  if (!fs.existsSync(eventsPath)) return []
  return fs
    .readFileSync(eventsPath, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l)
      } catch {
        return { raw: l }
      }
    })
}

function findLiveTerminalHosts() {
  const found = []
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const comm = fs.readFileSync(`/proc/${entry}/comm`, 'utf8').trim()
      if (comm !== 'orca-terminal-h' && comm !== 'orca-terminal-host') continue
      const exe = fs.readlinkSync(`/proc/${entry}/exe`)
      const sha256 = crypto.createHash('sha256').update(fs.readFileSync(`/proc/${entry}/exe`)).digest('hex')
      found.push({ pid: Number(entry), comm, exe, sha256 })
    } catch {}
  }
  return found
}

async function evalRetry(page, fn, arg) {
  for (let i = 0; i < 6; i++) {
    try {
      return await page.evaluate(fn, arg)
    } catch (e) {
      if (i < 5 && /Execution context was destroyed|Cannot find context/i.test(String(e?.message || e))) {
        await page.waitForFunction(() => Boolean(window.api?.runtime?.call), { timeout: 20_000 })
        await sleep(500)
        continue
      }
      throw e
    }
  }
}

async function rpc(page, method, params = {}, withOrch = false) {
  const payload = {
    method,
    params,
    ...(withOrch ? { orchestration: { contractVersion: 1, requestId: crypto.randomUUID() } } : {})
  }
  const res = await evalRetry(page, (p) => window.api.runtime.call(p), payload)
  if (!res || res.ok === false) {
    throw new Error(`RPC ${method} failed: ${JSON.stringify(res)}`)
  }
  return res.result ?? res.data ?? res
}

async function waitForIdle(page, sessionId, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  let lastState = null
  while (Date.now() < deadline) {
    const show = await rpc(page, 'agent.show', { id: sessionId }).catch(() => null)
    lastState = show?.places?.[0]?.state ?? null
    if (lastState && lastState !== 'working' && lastState !== 'running') {
      return { state: lastState, show }
    }
    await sleep(350)
  }
  return { state: lastState, timedOut: true }
}

async function waitForEvent(pred, timeoutMs = 45_000, desc = 'event') {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const evs = readEvents()
    const hit = evs.find(pred)
    if (hit) return { hit, events: evs }
    await sleep(150)
  }
  throw new Error(`Timed out waiting for ${desc}; events=${readEvents().length}`)
}

async function getAccountSnapshot(page, ids) {
  const list = await rpc(page, 'accounts.antigravityList', { runtime: 'host' })
  const settings = await evalRetry(page, () => window.api.settings.get())
  const cooldowns = settings?.accountCooldowns?.antigravity || {}
  const fallbackCooldowns = settings?.accountFallbackCooldowns?.antigravity || {}
  const activeTag =
    list.activeAccountId === ids.a
      ? 'A'
      : list.activeAccountId === ids.b
        ? 'B'
        : list.activeAccountId === ids.c
          ? 'C'
          : list.activeAccountId
  return {
    activeAccountId: list.activeAccountId,
    activeTag,
    cooldowns,
    fallbackCooldowns,
    automaticAccountSwitching: settings?.automaticAccountSwitching
  }
}

async function openChatAndDismissPopups(page) {
  for (let round = 0; round < 3; round++) {
    for (const label of ['Not now', 'Got it', 'Keep Minimal', 'Use Chat UI', 'Skip', 'Dismiss', 'Close']) {
      try {
        const btns = page.getByRole('button', { name: label, exact: true })
        const count = await btns.count().catch(() => 0)
        for (let i = 0; i < count; i++) {
          const b = btns.nth(i)
          if (await b.isVisible().catch(() => false)) {
            await b.click({ force: true, timeout: 600 }).catch(() => {})
            await sleep(120)
          }
        }
      } catch {}
    }
    await sleep(200)
  }
  try {
    const card = page.locator('[data-worktree-card-hover-trigger]').first()
    if (await card.isVisible({ timeout: 2000 }).catch(() => false)) {
      await card.click({ force: true, timeout: 600 })
      await sleep(800)
    } else {
      const mainBtn = page.getByText('main', { exact: true }).first()
      if (await mainBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
        await mainBtn.click({ force: true, timeout: 600 })
        await sleep(800)
      }
    }
  } catch {}
}

async function findLiveAgentTerminalHandle(page, excludeHandles = []) {
  const res = await rpc(page, 'terminal.list', { worktree: `path:${repoPath}` })
  const list = res?.terminals || []
  const excl = new Set(excludeHandles.filter(Boolean))
  const agy = list.find(
    (t) =>
      !excl.has(t.handle) &&
      (t.agent === 'antigravity' ||
        t.agentType === 'antigravity' ||
        /agy|antigravity/i.test(String(t.title || t.command || '')))
  )
  if (agy?.handle) return agy.handle
  const any = list.find((t) => !excl.has(t.handle))
  return any?.handle || list[0]?.handle || null
}

async function launchChat(page, modelId, promptText) {
  const launched = await rpc(page, 'agent.launch', {
    agent: 'antigravity',
    target: { kind: 'existing', worktree: `path:${repoPath}` },
    surface: 'chat',
    sessionOptions: { model: modelId },
    prompt: { text: promptText, delivery: 'submit' },
    presentation: 'focused'
  })
  const sessionId = launched?.outcome?.sessionId || launched?.sessionId
  if (!sessionId) throw new Error(`No sessionId: ${JSON.stringify(launched)}`)
  return sessionId
}

function parseDiagTime(logText, marker) {
  const line = logText.split('\n').find((l) => l.includes(`CHECK_DIAG ${marker}`))
  if (!line) return null
  const ts = Number(line.split(' ')[0])
  return Number.isFinite(ts) ? ts : null
}

async function main() {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`)
  try {
    const context = browser.contexts()[0]
    let page = context.pages()[0]
    for (let i = 0; i < 40 && !page; i++) {
      await sleep(300)
      page = context.pages()[0]
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForFunction(() => Boolean(window.api?.runtime?.call && window.api?.repos && window.api?.settings), {
      timeout: 30_000
    })
    await sleep(1800)

    let lastSel = ''
    const vaultToken = path.join(runDir, 'home', '.gemini', 'antigravity-cli', 'antigravity-oauth-token')
    const selWatch = fs.watch(path.dirname(vaultToken), () => {
      try {
        const selected = JSON.parse(fs.readFileSync(vaultToken, 'utf8')).token.access_token.slice(8, 9).toLowerCase()
        if (selected !== lastSel) {
          lastSel = selected
          fs.appendFileSync(path.join(runDir, 'selection.log'), `${Date.now()} ${selected}\n`)
        }
      } catch {}
    })
    selWatch.unref()

    const ids = { a: 'a', b: 'b', c: 'c' }
    const snap = await getAccountSnapshot(page, ids)
    if (snap.activeTag !== 'A' || !snap.automaticAccountSwitching || Object.keys(snap.cooldowns).length < 2) {
      throw new Error(`Seed did not load: ${JSON.stringify(snap)}`)
    }
    await evalRetry(page, (p) => window.api.repos.add({ path: p }), repoPath)
    await sleep(1200)

    let coordHandle = null
    let beforeMailIds = new Set()
    let isChatWorker = null

    if (testCase === 'terminal') {
      const launched = await rpc(page, 'agent.launch', {
        agent: 'antigravity',
        target: { kind: 'existing', worktree: `path:${repoPath}` },
        surface: 'terminal',
        sessionOptions: { model: MODEL_GEM.modelId },
        prompt: { text: 'SEED_TERM Confirm terminal setup.', delivery: 'submit' },
        presentation: 'focused'
      })
      const termHandle = launched?.outcome?.handle || launched?.handle || launched?.terminal?.handle
      if (!termHandle) throw new Error(`No terminal handle: ${JSON.stringify(launched)}`)
      await waitForEvent(
        (e) => e.account === 'A' && e.event === 'terminal/prompt' && e.action === 'reply',
        40_000,
        'Terminal T1 reply on A'
      )
      await sleep(1000)
      await rpc(page, 'terminal.send', { terminal: termHandle, text: 'TRIGGER_A Check terminal status.', enter: true })
    } else if (testCase === 'worker' || isHeldWorker) {
      const coordTerm = await rpc(page, 'terminal.create', { worktree: `path:${repoPath}` })
      coordHandle = coordTerm?.terminal?.handle || coordTerm?.handle
      if (!coordHandle) throw new Error(`No coordinator handle: ${JSON.stringify(coordTerm)}`)

      await rpc(page, 'orchestration.runCreate', { from: coordHandle, objective: 'Linux desktop worker check' }, true)
      const workerRes = await rpc(
        page,
        'orchestration.workerStart',
        {
          from: coordHandle,
          agent: 'antigravity',
          model: MODEL_GEM.modelId,
          worktree: `path:${repoPath}`,
          spec: 'SEED_WORKER Confirm worker setup and wait.'
        },
        true
      )
      const workerSessionId =
        workerRes?.worker?.orcaSessionId ||
        workerRes?.dispatch?.assignee_orca_session_id ||
        workerRes?.orcaSessionId ||
        workerRes?.sessionId ||
        null
      let workerTermHandle =
        workerRes?.workerAddress ||
        workerRes?.agentTerminalHandle ||
        workerRes?.worker?.terminalHandle ||
        workerRes?.terminal?.handle ||
        workerRes?.terminalHandle ||
        (await findLiveAgentTerminalHandle(page, [coordHandle])) ||
        null
      isChatWorker = Boolean(workerSessionId)
      if (isChatWorker) {
        throw new Error(`Expected terminal worker, got chat worker ${workerSessionId}`)
      }
      await waitForEvent(
        (e) => e.account === 'A' && e.event === 'terminal/prompt' && e.action === 'reply',
        50_000,
        'Worker T1 reply on A'
      )
      await sleep(1500)
      if (isHeldWorker) {
        const beforeMail = await rpc(page, 'orchestration.check', { terminal: coordHandle, all: true }, true)
        beforeMailIds = new Set((beforeMail?.messages || []).map((m) => m.id))
      }
      const freshHandle = (await findLiveAgentTerminalHandle(page, [coordHandle])) || workerTermHandle
      await rpc(page, 'terminal.send', { terminal: freshHandle, text: 'TRIGGER_A Run step 2.', enter: true })
    } else if (testCase === 'chat') {
      const id = await launchChat(page, MODEL_GEM.modelId, 'SEED_ALPHA Confirm setup 0')
      await waitForIdle(page, id)
      await openChatAndDismissPopups(page)
      await page.getByText('SEED_ALPHA Confirm setup 0', { exact: true }).last().click({ force: true, timeout: 800 }).catch(() => {})
      await sleep(400)
      await rpc(page, 'agent.send', { id, text: 'TRIGGER_A Confirm setup again. 0' }, true)
    } else {
      throw new Error(`Unknown test case: ${testCase}`)
    }

    const refusal = (await waitForEvent((e) => e.account === 'A' && e.event === 'refusal', 35_000, 'refusal')).hit
    const liveHosts = findLiveTerminalHosts()

    let status = 'missing'
    let reportAt = null
    let reportMessage = null
    let allMail = null

    if (isHeldWorker) {
      const deadline = Date.now() + 45_000
      while (Date.now() < deadline) {
        allMail = await rpc(page, 'orchestration.check', { terminal: coordHandle, all: true }, true)
        const msgs = allMail?.messages || []
        const newMsgs = msgs.filter((m) => !beforeMailIds.has(m.id))
        const withReason = newMsgs.find((m) => /All saved .*?accounts are out of/i.test(JSON.stringify(m)))
        if (withReason && !reportAt) {
          reportAt = Date.now()
          reportMessage = withReason
          status = 'reported-with-reason'
        } else if (!reportMessage) {
          const limitMsg = newMsgs.find((m) => /quota|limit|errored|failed/i.test(JSON.stringify(m)))
          if (limitMsg) {
            reportMessage = limitMsg
          }
        }
        const lp = readLogpoints()
        if (reportAt && lp.includes('CHECK_DIAG login-released')) {
          break
        }
        await sleep(250)
      }
      // Settle briefly after login-released to verify no late switch or reply occurs.
      for (let i = 0; i < 120 && !readLogpoints().includes('CHECK_DIAG login-released'); i++) {
        await sleep(200)
      }
      await sleep(2500)
      allMail = await rpc(page, 'orchestration.check', { terminal: coordHandle, all: true }, true)
      fs.writeFileSync(path.join(runDir, 'coordinator-mail.json'), JSON.stringify(allMail, null, 2))
      if (!reportAt) {
        const msgs = allMail?.messages || []
        const withReason = msgs.find((m) => !beforeMailIds.has(m.id) && /All saved .*?accounts are out of/i.test(JSON.stringify(m)))
        if (withReason) {
          reportAt = Date.now()
          reportMessage = withReason
          status = 'reported-with-reason'
        }
      }
    } else {
      const maxIter = testCase === 'chat' ? 1200 : 3000
      for (let i = 0; i < maxIter; i++) {
        if (readEvents().filter((e) => e.account === 'B' && e.action === 'reply').length >= 1) {
          status = 'continued'
          break
        }
        await sleep(30)
      }
      await sleep(1500)
    }

    const elapsed = Date.now() - refusal.t
    const final = await getAccountSnapshot(page, ids)
    const ev = readEvents()
    const lp = readLogpoints()
    const keyOf = (e) => e.sessionId || e.conversationId
    const bReplies = ev.filter((e) => e.t >= refusal.t && e.account === 'B' && e.action === 'reply')
    const count = (kind) => ev.filter((e) => e.event === kind).length
    const counts = ['spawn', 'version', 'rpc-request', 'terminal/prompt', 'renew-request', 'quota-request']
      .map(count)
      .join('/')

    const loginHeldTs = parseDiagTime(lp, 'login-held')
    const loginReleasedTs = parseDiagTime(lp, 'login-released')
    const reasonTs = parseDiagTime(lp, 'reason all-cooling-down')
    const checkStartTs = parseDiagTime(lp, 'check-start')

    const result = {
      testCase,
      status,
      elapsed,
      active: final.activeTag,
      isChatWorker,
      refusalTs: refusal.t,
      checkStartMs: checkStartTs ? checkStartTs - refusal.t : null,
      loginHeldMs: loginHeldTs ? loginHeldTs - refusal.t : null,
      loginReleasedMs: loginReleasedTs ? loginReleasedTs - refusal.t : null,
      holdDurationMs: loginHeldTs && loginReleasedTs ? loginReleasedTs - loginHeldTs : null,
      reasonLogMs: reasonTs ? reasonTs - refusal.t : null,
      reportElapsedMs: reportAt ? reportAt - refusal.t : null,
      reportHasReason: Boolean(reportMessage && /All saved .*?accounts are out of/i.test(JSON.stringify(reportMessage))),
      reportSubject: reportMessage?.subject ?? null,
      reportBody: reportMessage?.body ?? null,
      counts,
      bRenewals: ev.filter((e) => e.account === 'B' && e.event === 'renewed').length,
      bUsageReads: ev.filter((e) => e.account === 'B' && e.event === 'usage').length,
      rejected: count('rejected'),
      refusals: ev.filter((e) => e.action === 'quota_limit').length,
      replies: ev.filter((e) => e.t >= refusal.t && e.account !== 'A' && e.action === 'reply').length,
      sameConversation: Boolean(bReplies.length === 1 && keyOf(refusal) && keyOf(bReplies[0]) === keyOf(refusal)),
      priorTranscriptFound: Boolean(bReplies.length === 1 && bReplies[0].priorTranscriptFound),
      continuationMs: bReplies.length ? bReplies[0].t - refusal.t : null,
      liveTerminalHosts: liveHosts
    }

    fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2))
    console.log('RESULT', JSON.stringify(result))

    let pass = false
    if (isHeldWorker) {
      pass =
        result.isChatWorker === false &&
        result.reportHasReason === true &&
        result.active === 'A' &&
        result.rejected === 0 &&
        result.refusals === 1 &&
        result.replies === 0 &&
        result.loginHeldMs !== null &&
        result.loginReleasedMs !== null &&
        result.holdDurationMs !== null &&
        result.holdDurationMs >= 16500 &&
        result.reasonLogMs !== null
    } else {
      pass =
        result.status === 'continued' &&
        result.active === 'B' &&
        result.rejected === 0 &&
        result.refusals === 1 &&
        result.replies === 1 &&
        result.bRenewals >= 1 &&
        result.bUsageReads >= 1 &&
        result.sameConversation === true &&
        result.priorTranscriptFound === true
    }
    if (!pass) {
      process.exitCode = 1
    }

    try {
      const browserCdp = await browser.newBrowserCDPSession()
      await browserCdp.send('Browser.close')
    } catch {}
  } finally {
    await Promise.race([browser.close(), sleep(1500)])
  }
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((e) => {
    console.error('Driver failed:', e?.stack || e)
    process.exit(1)
  })
