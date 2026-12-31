import { appendFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import { createEmptyRateLimitState } from '#shared/agent-usage/rate-limits/rate-limit-state-factory'
import { test } from './electron-fixtures/orca-app'
import { waitForSessionReady } from './renderer-probes/store'
import { claimNewWindow } from '../golden-journeys/multi-window/multi-window-golden-steps'
import { findPageByWindowKey } from '../golden-journeys/multi-window/multi-window-golden-assertions'

const TAG = process.env.HOVER_TAG ?? 'pr'
const OUT = process.env.HOVER_OUT ?? path.join(process.cwd(), 'hover-out')
mkdirSync(OUT, { recursive: true })
const H = 3_600_000
const AGENTS = ['claude', 'codex', 'antigravity', 'grok', 'opencode']
const NAMES = ['mia.torres', 'theo.lang', 'sam.reed', 'ava.stone', 'noah.finch', 'lena.voss', 'omar.diaz', 'ivy.chen', 'jude.park', 'nora.blum']
const mail = (i: number): string => `${NAMES[i % 10]}${i >= 10 ? Math.floor(i / 10) : ''}@northwind.example`
const NOW = Date.now()
const win = (usedPercent: number, windowMinutes: number, h: number): any => ({ usedPercent, windowMinutes, resetsAt: NOW + h * H + 30_000, resetDescription: null })
const read = (provider: string, w: any): any => ({ provider, session: null, weekly: null, updatedAt: NOW - 60_000, error: null, status: 'ok', ...w })
const agy = (i: number, bump: number): any =>
  read('antigravity', {
    buckets: ([['Gemini Pro', 300, 3, 96], ['Gemini Pro', 10_080, 147, 24], ['Gemini Flash', 300, 2, 14], ['Gemini Flash', 10_080, 71, 48], ['Gemini Lite', 10_080, 90, 33]] as const)
      .map(([group, m, h, p]) => ({ ...win((p + i * 7 + bump) % 97, m, h), name: `${group} ${m}`, group })),
    usageMetadata: { source: 'cli', attemptedSources: ['cli'], account: { id: `a${i}`, email: mail(i) } }
  })
const usage = (n: number, bump: number): any => ({
  ...createEmptyRateLimitState({
    claude: read('claude', { session: win(22 + bump, 300, 2), weekly: win(64, 10_080, 92), fableWeekly: win(31, 10_080, 92), planType: 'max' }),
    codex: read('codex', { session: win(12, 300, 3), weekly: win(48, 10_080, 61), planType: 'pro' }),
    antigravity: agy(0, bump),
    grok: read('grok', { weekly: win(14 + bump, 10_080, 44) }),
    opencodeGo: read('opencode-go', { session: win(3 + bump, 300, 4), weekly: win(8, 10_080, 120), monthly: win(5, 43_200, 300) }),
    antigravityAccounts: Array.from({ length: n }, (_, i) => ({ accountId: `a${i}`, email: mail(i), active: i === 0, selected: i === 0, rateLimits: agy(i, bump) }))
  } as any),
  __invented: true
})
const accountList = (n: number): any => ({
  accounts: Array.from({ length: n }, (_, i) => ({ id: `a${i}`, email: mail(i), subject: `s${i}`, authMethod: 'oauth-personal', createdAt: 1, updatedAt: 1 })),
  activeAccountId: 'a0', selectedAccountId: 'a0',
  currentAccount: { email: mail(0), subject: 's0', authMethod: 'oauth-personal', identityKnown: true }
})

function log(row: Record<string, unknown>): void {
  const line = JSON.stringify({ os: process.platform, tag: TAG, ...row })
  console.log(`HOVER ${line}`)
  appendFileSync(path.join(OUT, `results-${process.platform}.jsonl`), `${line}\n`)
}

async function seedMain(app: ElectronApplication, n: number): Promise<void> {
  await app.evaluate(({ ipcMain, app: electronApp, webContents }, seed) => {
    const g = globalThis as any
    g.__seed = seed
    if (g.__seeded) return
    g.__seeded = true
    const guard = (wc: any): void => {
      const send = wc.send.bind(wc)
      wc.send = (channel: string, ...args: any[]) => {
        if ((channel === 'rateLimits:update' && !args[0]?.__invented) || channel === 'rateLimits:usageUpdate') return
        send(channel, ...args)
      }
    }
    webContents.getAllWebContents().forEach(guard)
    electronApp.on('web-contents-created', (_e: any, wc: any) => guard(wc))
    const handlers = (ipcMain as any)._invokeHandlers as Map<string, any>
    const call = handlers.get('runtime:call')
    ipcMain.removeHandler('runtime:call')
    ipcMain.handle('runtime:call', (event: any, args: any) =>
      args?.method === 'accounts.antigravityList'
        ? { id: 'x', ok: true, _meta: { runtimeId: 'invented' }, result: g.__seed.list }
        : call(event, args))
    ipcMain.removeHandler('rateLimits:get')
    ipcMain.handle('rateLimits:get', () => g.__seed.usage)
  }, { usage: usage(n, 0), list: accountList(n) })
}
/** A new reading, sent from the main process over the app's own channel. */
async function push(app: ElectronApplication, n: number, bump: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, seed) => {
    ;(globalThis as any).__seed = seed
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('rateLimits:update', seed.usage)
  }, { usage: usage(n, bump), list: accountList(n) })
}

async function ready(app: ElectronApplication, page: Page, n: number, mode = 'verbose', width = 1280): Promise<void> {
  await page.setViewportSize({ width, height: 860 })
  await page.evaluate(({ agents, mode }) => {
    const s = (window as any).__store
    s.setState({ detectedAgentIds: agents, ensureDetectedAgents: async () => agents, statusBarVisible: true, statusBarUsageMode: mode })
  }, { agents: AGENTS, mode })
  await push(app, n, 0)
  await page.locator('[data-usage-trigger]').waitFor({ timeout: 20_000 })
  await page.evaluate(() => {
    const w = window as any
    if (w.__probe) return
    w.__probe = true
    w.__max = 0; w.__vis = 0; w.__open = 0; w.__seen = new Set()
    const count = (): void => {
      const all = [...document.querySelectorAll<HTMLElement>('[data-slot=tooltip-content]')]
      const open = all.filter((e) => e.dataset.state !== 'closed')
      w.__open = open.length
      w.__max = Math.max(w.__max, open.length)
      for (const e of open) w.__seen.add(e.firstChild?.textContent)
    }
    new MutationObserver(count).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-state'] })
    const frame = (): void => {
      w.__vis = Math.max(w.__vis, [...document.querySelectorAll<HTMLElement>('[data-slot=tooltip-content]')].filter((e) => Number(getComputedStyle(e).opacity) > 0.3).length)
      requestAnimationFrame(frame)
    }
    frame()
    const dot = document.createElement('div')
    dot.id = 'qa-pointer'
    dot.style.cssText = 'position:fixed;z-index:9999;width:12px;height:12px;border-radius:50%;background:#ef4444;border:2px solid white;pointer-events:none;left:-30px;top:0;transform:translate(-50%,-50%)'
    document.body.append(dot)
    addEventListener('pointermove', (e) => { dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px` }, { capture: true })
  })
  await page.waitForTimeout(800)
  const fps = await page.evaluate(() => new Promise<number>((done) => { let n = 0; const t = performance.now(); const f = (): void => { n++; if (performance.now() - t > 1000) done(n); else requestAnimationFrame(f) }; f() }))
  log({ fps })
}
const reset = (p: Page): Promise<void> => p.evaluate(() => { const w = window as any; w.__max = w.__open; w.__vis = 0; w.__seen = new Set() })
const st = (p: Page): Promise<{ open: number; max: number; vis: number; seen: number }> =>
  p.evaluate(() => { const w = window as any; return { open: w.__open, max: w.__max, vis: w.__vis, seen: w.__seen.size } })
const text = (p: Page): Promise<string> => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-slot=tooltip-content]')].filter((e) => e.dataset.state !== 'closed').map((e) => e.firstChild?.textContent ?? '').join(' || '))
const wait = (p: Page, ms: number): Promise<void> => p.waitForTimeout(ms)

async function verdict(p: Page, name: string, needSeen = true, extra: Record<string, unknown> = {}): Promise<void> {
  const s = await st(p)
  log({ case: name, ok: s.open === 0 && s.max <= 1 && (!needSeen || s.seen > 0), ...s, ...extra })
}
async function menus(p: Page): Promise<number> { return p.locator('[role=menu]').count() }
async function closeAll(p: Page): Promise<void> {
  for (let i = 0; i < 6 && (await menus(p)); i++) { await p.keyboard.press('Escape'); await wait(p, 350) }
  if (await menus(p)) { await p.mouse.click(1080, 200); await wait(p, 500) }
}
async function openRoster(p: Page): Promise<any> {
  const r = (await p.locator('[data-usage-trigger]').first().boundingBox())!
  await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
  await p.locator('[role=menu]').first().waitFor()
  await wait(p, 700)
  return (await p.locator('[role=menu]').first().boundingBox())!
}
async function openSub(p: Page, name: string): Promise<any> {
  const r = (await p.locator('[data-slot=dropdown-menu-sub-trigger]', { hasText: name }).first().boundingBox())!
  await p.mouse.move(r.x + 60, r.y + 12, { steps: 4 })
  await wait(p, 800)
  const m = (await p.locator('[role=menu]').last().boundingBox())!
  await p.mouse.move(m.x + Math.min(330, m.width - 40), r.y + 14, { steps: 25 })
  await p.mouse.move(m.x + 60, m.y + 12, { steps: 3 })
  await wait(p, 500)
  return m
}
const rowsOf = (p: Page) => p.locator('[role=menu] .grid.min-h-5')
/** Visible bar rows of the open list, in order. */
async function rowBoxes(p: Page): Promise<{ x: number; y: number }[]> {
  return p.evaluate(() => {
    const menu = [...document.querySelectorAll('[role=menu]')].at(-1)!
    const list = menu.querySelector('.overflow-y-auto') ?? menu
    const box = list.getBoundingClientRect()
    return [...menu.querySelectorAll('.grid.min-h-5')].map((e) => e.getBoundingClientRect())
      .filter((r) => r.top >= box.top && r.bottom <= box.bottom)
      .map((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))
  })
}
const away = async (p: Page, m: any): Promise<void> => { await p.mouse.move(m.x + 60, m.y + 10, { steps: 3 }) }

async function flick(p: Page, m: any): Promise<number[]> {
  const rows = await rowBoxes(p)
  const x = rows[0].x
  const top = rows[0].y
  const bottom = rows.at(-1)!.y
  const left: number[] = []
  for (const [step, ms] of [[21, 8], [23, 16], [33, 16], [27, 30], [45, 16], [21, 45]]) {
    await p.mouse.move(x, top, { steps: 2 })
    await wait(p, 260)
    for (let y = top + step; y < bottom; y += step) { await p.mouse.move(x, y); await wait(p, ms) }
    await away(p, m)
    await wait(p, 500)
    left.push((await st(p)).open)
  }
  return left
}

const H_TAG = process.platform === 'darwin' ? '' : ' @headful'

test(`list labels${H_TAG}`, async ({ electronApp, orcaPage: page }) => {
  test.setTimeout(600_000)
  await seedMain(electronApp, 10)
  await waitForSessionReady(page)
  const guarded = async (name: string, run: () => Promise<void>): Promise<void> => {
    try { await run() } catch (error) { log({ case: name, ok: false, threw: String(error).split('\n')[0] }) }
    await closeAll(page)
    await page.mouse.move(640, 300)
    await wait(page, 300)
  }
  await ready(electronApp, page, 10)
  await guarded('account list flick', async () => {
    await openRoster(page); const m = await openSub(page, 'Antigravity'); await reset(page)
    const left = await flick(page, m)
    await page.screenshot({ path: path.join(OUT, `${process.platform}-${TAG}-flick.png`) })
    const s = await st(page)
    log({ case: 'account list flick', ok: s.max <= 1 && s.seen > 0 && left.every((n) => n === 0), ...s, left, rows: await rowsOf(page).count() })
  })
  for (const [name, step, ms, rounds] of [['fast', 9, 0, 4], ['quick', 6, 12, 3], ['medium', 4, 25, 2], ['slow', 3, 40, 1]] as const) {
    await guarded(`account list ${name}`, async () => {
      await openRoster(page); const m = await openSub(page, 'Antigravity'); const rows = await rowBoxes(page); const x = rows[0].x
      const a = rows[0].y; const b = rows.at(-1)!.y
      await reset(page)
      for (let i = 0; i < rounds; i++) {
        for (let y = a; y < b; y += step) { await page.mouse.move(x + (y % 2) * 5, y); if (ms) await wait(page, ms) }
        for (let y = b; y > a; y -= step) { await page.mouse.move(x + (y % 2) * 5, y); if (ms) await wait(page, ms) }
      }
      await away(page, m); await wait(page, 600)
      await verdict(page, `account list ${name}`, ms >= 25)
    })
  }
  await guarded('ways to close', async () => {
    await openRoster(page); let m = await openSub(page, 'Antigravity')
    const on = async (n: number): Promise<number> => {
      const r = (await rowBoxes(page))[n]
      await away(page, m); await wait(page, 200)
      await page.mouse.move(r.x, r.y - 2); await page.mouse.move(r.x, r.y, { steps: 3 }); await wait(page, 400)
      return (await st(page)).open
    }
    const now = async (): Promise<number> => (await st(page)).open
    let a = await on(3); await away(page, m); await wait(page, 300)
    log({ case: 'leave', ok: a === 1 && (await now()) === 0, from: a, to: await now() })
    a = await on(4); await page.mouse.wheel(0, 90); await wait(page, 60); await wait(page, 500); const s1 = await st(page)
    await away(page, m); await wait(page, 400)
    log({ case: 'scroll', ok: a === 1 && s1.open <= 1 && (await now()) === 0, from: a, afterScroll: s1.open, to: await now() })
    a = await on(5); const t0 = await text(page); await push(electronApp, 10, 3); await wait(page, 400); const t1 = await text(page); const mid = await now()
    const at = (await rowBoxes(page))[5]; const row = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.grid.min-h-5')?.querySelector('.sr-only')?.textContent ?? 'missing', at)
    await away(page, m); await wait(page, 400)
    log({ case: 'reading arrives under the pointer', ok: a === 1 && mid === 1 && t0 !== t1 && t1.includes(row) && (await now()) === 0, before: t0, after: t1, row, to: await now() })
    await reset(page)
    for (let i = 0; i < 12; i++) { const r = (await rowBoxes(page))[3 + (i % 4)]; await page.mouse.move(r.x + i, r.y); await wait(page, 70); await push(electronApp, 10, i); await wait(page, 40) }
    await away(page, m); await wait(page, 500); await verdict(page, 'readings while moving', false)
    { const rows = await rowBoxes(page); const first = await on(3); const was = await text(page)
      await page.evaluate(() => { const w = window as any; w.__swap = 0; w.__frames = []; const label = (): string => document.querySelector('[data-slot=tooltip-content]:not([data-state=closed])')?.firstChild?.textContent ?? ''; const old = label(); addEventListener('pointermove', () => { const t = performance.now(); let n = 0; const rec = (): void => { const e = document.querySelector<HTMLElement>('[data-slot=tooltip-content]'); w.__frames.push(e ? `${e.dataset.state}|${e.firstChild?.textContent}|${Number(getComputedStyle(e).opacity).toFixed(2)}` : '-'); if (++n < 14) requestAnimationFrame(rec) }; rec(); const f = (): void => { const now = label(); if (now && now !== old) w.__swap = performance.now() - t; else requestAnimationFrame(f) }; f() }, { once: true, capture: true }) })
      await page.mouse.move(rows[4].x, rows[4].y); await wait(page, 500); const next = await text(page); const swap = await page.evaluate(() => (window as any).__swap)
      const gap = await page.evaluate(({ x, y }) => { const e = document.querySelector('[data-slot=tooltip-content]:not([data-state=closed])')!.getBoundingClientRect(); return { dx: Math.round(e.left + e.width / 2 - x), above: Math.round(y - e.bottom) } }, rows[4])
      await away(page, m); await wait(page, 400)
      log({ case: 'straight to the next bar', ok: first === 1 && next !== was && next !== '' && gap.above > 0 && gap.above < 40 && (await now()) === 0, was, next, swapMs: swap, frames: await page.evaluate(() => (window as any).__frames), ...gap, to: await now() }) }
    for (const [name, to] of [['next', 4], ['same', 3]] as const) for (const gap of [20, 60, 100, 200]) {
      const rows = await rowBoxes(page); const from = await on(3); await away(page, m); await wait(page, gap)
      await page.mouse.move(rows[to].x + 3, rows[to].y); await wait(page, 400); const s = await st(page); await away(page, m); await wait(page, 400)
      log({ case: `${name} bar after a ${gap} ms gap`, ok: from === 1 && s.open === 1 && (await now()) === 0, from, open: s.open, to: await now() })
    }
    a = await on(5); await page.mouse.down(); await page.mouse.up(); await wait(page, 300)
    log({ case: 'click', ok: a === 1 && (await now()) === 0, from: a, to: await now(), menus: await menus(page) })
    if ((await menus(page)) < 2) { await closeAll(page); await openRoster(page); m = await openSub(page, 'Antigravity') }
    a = await on(5); await page.keyboard.press('Escape'); await wait(page, 300)
    log({ case: 'Escape', ok: a === 1 && (await now()) === 0, from: a, to: await now(), menus: await menus(page) })
    await closeAll(page); await openRoster(page); m = await openSub(page, 'Antigravity')
    a = await on(5); await page.mouse.click(1080, 200); await wait(page, 500)
    log({ case: 'list closes', ok: a === 1 && (await now()) === 0 && (await menus(page)) === 0, from: a, to: await now(), menus: await menus(page) })
    await closeAll(page); await openRoster(page); m = await openSub(page, 'Antigravity')
    const r = (await rowBoxes(page))[5]; await page.mouse.move(r.x, r.y, { steps: 2 }); await wait(page, 40); await page.mouse.click(1080, 200); await wait(page, 500)
    log({ case: 'list closes during the wait', ok: (await now()) === 0, to: await now(), menus: await menus(page) })
  })
  await guarded('row disappears', async () => {
    await openRoster(page); const m = await openSub(page, 'Antigravity'); const before = await rowsOf(page).count()
    const r = (await rowBoxes(page)).at(-1)!
    await page.mouse.move(r.x, r.y - 2); await page.mouse.move(r.x, r.y, { steps: 3 }); await wait(page, 400); const a = (await st(page)).open; await reset(page)
    await electronApp.evaluate(({ BrowserWindow }, seed) => { ;(globalThis as any).__seed = seed; for (const w of BrowserWindow.getAllWindows()) w.webContents.send('rateLimits:update', seed.usage) }, {
      usage: { ...usage(10, 0), antigravityAccounts: usage(10, 0).antigravityAccounts.map((x: any) => ({ ...x, rateLimits: null })), antigravity: read('antigravity', { status: 'error', error: 'invented' }) }, list: accountList(10)
    })
    await wait(page, 500); const s = await st(page); const after = await rowsOf(page).count()
    await push(electronApp, 10, 0); await wait(page, 500); await away(page, m); await wait(page, 400)
    log({ case: 'row disappears', ok: a === 1 && after < before && s.open === 0 && s.max <= 1 && (await st(page)).open === 0, rowsBefore: before, rowsAfter: after, from: a, to: s.open, end: (await st(page)).open })
  })
  await guarded('keyboard and touch', async () => {
    await page.locator('[data-usage-trigger]').first().focus(); await page.keyboard.press('Enter'); await wait(page, 500); await reset(page)
    await page.locator('[data-slot=dropdown-menu-sub-trigger]', { hasText: 'Antigravity' }).first().focus(); await page.keyboard.press('ArrowRight'); await wait(page, 600)
    for (let i = 0; i < 12; i++) { await page.keyboard.press('ArrowDown'); await wait(page, 120) }
    const k = await st(page); const r = (await rowBoxes(page))[4]; const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x, y: r.y }] }); await wait(page, 300); const held = await st(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(page, 400); const s = await st(page)
    log({ case: 'keyboard and touch', ok: k.max === 0 && held.open === 0 && s.open === 0, keyboardMax: k.max, touchHeld: held.open, afterTap: s.open, menus: await menus(page) })
  })
})

test(`bar labels${H_TAG}`, async ({ electronApp, orcaPage: page }) => {
  test.setTimeout(600_000)
  await seedMain(electronApp, 10)
  await waitForSessionReady(page)
  const guarded = async (name: string, run: () => Promise<void>): Promise<void> => {
    try { await run() } catch (error) { log({ case: name, ok: false, threw: String(error).split('\n')[0] }) }
    await closeAll(page)
    await page.mouse.move(640, 300)
    await wait(page, 300)
  }
  await ready(electronApp, page, 10)
  for (const mode of ['verbose', 'compact']) {
    await ready(electronApp, page, 10, mode)
    const bar = (await page.locator('[data-usage-trigger]').first().boundingBox())!
    for (const [n, step, ms] of [['quick', 9, 0], ['slow', 4, 25]] as const) {
      await guarded(`status bar ${mode} ${n}`, async () => {
        await reset(page)
        for (let i = 0; i < 2; i++) {
          for (let x = bar.x + 2; x < bar.x + bar.width; x += step) { await page.mouse.move(x, bar.y + bar.height / 2); if (ms) await wait(page, ms) }
          for (let x = bar.x + bar.width; x > bar.x; x -= step) { await page.mouse.move(x, bar.y + bar.height / 2); if (ms) await wait(page, ms) }
        }
        await page.mouse.move(640, 200, { steps: 2 }); await wait(page, 500); await verdict(page, `status bar ${mode} ${n}`, n === 'slow')
      })
    }
    await guarded(`provider list ${mode}`, async () => {
      const m = await openRoster(page); const x = mode === 'compact' ? m.x + m.width - 60 : m.x + 80; await reset(page)
      for (let i = 0; i < 2; i++) {
        for (let y = m.y + 50; y < m.y + m.height - 40; y += 4) { await page.mouse.move(x + (y % 2) * 5, y); await wait(page, 45) }
        for (let y = m.y + m.height - 40; y > m.y + 50; y -= 9) await page.mouse.move(x + 40, y)
      }
      await page.mouse.move(400, 60, { steps: 3 }); await wait(page, 600); await verdict(page, `provider list ${mode}`)
    })
    for (const name of ['Claude', 'Codex', 'Grok', 'OpenCode Go']) {
      await guarded(`${name} panel ${mode}`, async () => {
        const m = await openRoster(page); const g = await openSub(page, name); const x = g.x + g.width * 0.6; await reset(page)
        for (let y = g.y + 20; y < g.y + g.height - 8; y += 5) { await page.mouse.move(x + (y % 2) * 5, y); await wait(page, 30) }
        for (let y = g.y + g.height - 8; y > g.y + 20; y -= 8) await page.mouse.move(x, y)
        await page.mouse.move(m.x + 60, m.y + 12, { steps: 3 }); await wait(page, 500); await verdict(page, `${name} panel ${mode}`)
      })
    }
  }
  for (const width of [620, 440, 360, 300]) {
    await ready(electronApp, page, 10, 'verbose', width)
    await guarded(`narrow bar ${width}`, async () => {
      const chip = (await page.locator('[data-usage-trigger]').first().boundingBox())!; await reset(page)
      for (let i = 0; i < 3; i++) { for (let x = chip.x + 2; x < chip.x + chip.width; x += 4) { await page.mouse.move(x, chip.y + chip.height / 2); await wait(page, 25) } await page.mouse.move(300, 200) }
      await wait(page, 500); const label = await page.locator('[data-usage-trigger]').first().innerText()
      await verdict(page, `narrow bar ${width}`, true, { chip: /\+\d/.exec(label)?.[0] ?? null, seenText: await page.evaluate(() => [...(window as any).__seen].map((t: string) => t?.slice(0, 60))) })
    })
  }
  await ready(electronApp, page, 10)
  await guarded('two windows', async () => {
    const repoId = await page.evaluate(() => (window as any).__store.getState().repos[0].id)
    const key = await claimNewWindow(page, { kind: 'project', hostId: 'local', repoId })
    const second = await findPageByWindowKey(electronApp, key); await waitForSessionReady(second); await ready(electronApp, second, 10)
    await openRoster(page); const m1 = await openSub(page, 'Antigravity'); await openRoster(second); const m2 = await openSub(second, 'Antigravity')
    const r1 = (await rowBoxes(page))[4]; const r2 = await rowBoxes(second)
    await page.mouse.move(r1.x, r1.y, { steps: 3 }); await wait(page, 400); const a = (await st(page)).open; await reset(second)
    await page.mouse.move(-5, -5); const left2 = await flick(second, m2); await wait(page, 300); const s1 = await st(page); const s2 = await st(second)
    await away(page, m1)
    log({ case: 'two windows', ok: a === 1 && s1.open === 0 && s1.max <= 1 && s2.max <= 1 && s2.seen > 0 && left2.every((n) => n === 0), firstWindow: s1, secondWindow: s2, left2, rows2: r2.length })
  })
})

test(`speed${H_TAG}`, async ({ electronApp, orcaPage: page }) => {
  test.setTimeout(300_000)
  await seedMain(electronApp, 50)
  await waitForSessionReady(page)
  await ready(electronApp, page, 50)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const task = async (): Promise<number> => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!.value * 1000
  for (let run = 0; run < 7; run++) {
    await openRoster(page); await page.mouse.move(640, 40); await wait(page, 300)
    const sub = page.locator('[data-slot=dropdown-menu-sub-trigger]', { hasText: 'Antigravity' }).first()
    await sub.focus(); await wait(page, 200)
    await page.evaluate(() => {
      const w = window as any; w.__painted = 0
      addEventListener('keydown', () => {
        const t = performance.now()
        const f = (): void => { if (document.querySelectorAll('[role=menu]').length > 1 && document.querySelector('[role=menu] .grid.min-h-5')) requestAnimationFrame(() => { w.__painted = performance.now() - t }); else requestAnimationFrame(f) }
        f()
      }, { once: true, capture: true })
    })
    const t0 = await task(); await page.keyboard.press('ArrowRight'); await page.waitForFunction(() => (window as any).__painted > 0); await wait(page, 700)
    const open = (await task()) - t0; const painted = await page.evaluate(() => (window as any).__painted as number); const bars = await rowsOf(page).count()
    const m = (await page.locator('[role=menu]').last().boundingBox())!; const rows = await rowBoxes(page); await page.mouse.move(rows[0].x, rows[0].y); await wait(page, 300)
    const t1 = await task(); let moves = 0
    for (let k = 0; k < 2; k++) for (let y = rows[0].y; y < rows.at(-1)!.y; y += 7) { await page.mouse.move(rows[0].x, y); moves++ }
    const hover = ((await task()) - t1) / moves; await away(page, m); await wait(page, 400)
    const t2 = await task(); await push(electronApp, 50, run + 1); await wait(page, 700); const arrive = (await task()) - t2
    await cdp.send('HeapProfiler.collectGarbage'); const heap = (await cdp.send('Performance.getMetrics')).metrics.find((x) => x.name === 'JSHeapUsedSize')!.value / 1e6
    if (run > 0) log({ perf: true, bars, painted, open, hover, arrive, heap })
    await closeAll(page); await wait(page, 200)
  }
})

test(`film${H_TAG}`, async ({ electronApp, orcaPage: page }) => {
  test.setTimeout(180_000)
  await seedMain(electronApp, 10)
  await waitForSessionReady(page)
  await ready(electronApp, page, 10)
  const cdp = await page.context().newCDPSession(page)
  const dir = path.join(OUT, `film-${process.platform}-${TAG}`); mkdirSync(dir, { recursive: true })
  const { writeFileSync } = await import('node:fs'); let n = 0
  await openRoster(page); const m = await openSub(page, 'Antigravity')
  cdp.on('Page.screencastFrame', (f) => { writeFileSync(path.join(dir, `${String(n++).padStart(4, '0')}-${Math.round((f.metadata.timestamp ?? 0) * 1000)}.jpg`), Buffer.from(f.data, 'base64')); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}) })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 })
  await flick(page, m)
  await cdp.send('Page.stopScreencast'); log({ film: true, frames: n })
})
