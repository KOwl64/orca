// phone: the app's own page against an invented computer. Saves the page's HTML and styles per state, and pictures.
import { EventEmitter, once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import { createRequire } from 'node:module'
const repo = process.cwd(),
  OUT = `${process.env.PROOF_DIR || `${repo}/proof`}/`
const require = createRequire(join(repo, 'package.json')),
  esbuild = require('esbuild'),
  { chromium } = require('playwright-core')
const { contentTypeForExtension, MOBILE_WEB_BUNDLE_ENTRYPOINT, mobileWebBundleBrotliPath } =
  await import(join(repo, 'config/scripts/build/mobile-web-app/mobile-web-bundle-manifest.mjs'))
const routes = await import(
  join(repo, 'config/scripts/build/mobile-web-app/mobile-web-page-routes.mjs')
)
const { outputFiles } = await esbuild.build({
  stdin: {
    contents: `export {handleRequest,resetMockHostState} from './mobile/scripts/mock-server-rpc-handlers';export {BRIDGE_NATIVE_GRANTS,createBridgeInitFrame} from './mobile/src/mobile-web-shell/bridge/protocol/bridge-init-frame';export * as caps from './src/shared/remote-runtime/protocol/account-runtime-capabilities'`,
    resolveDir: repo
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  logLevel: 'error'
})
const mock = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
)
const dir = join(repo, 'out/mobile-web'),
  man = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')),
  assets = new Map(man.assets.map((a) => [`/${a.path}`, a]))
const server = createServer(async (q, r) => {
  const p = (q.url ?? '/').split('?')[0],
    a = assets.get(p === '/' ? `/${MOBILE_WEB_BUNDLE_ENTRYPOINT}` : p)
  if (!a) {
    return r.writeHead(404).end()
  }
  const y =
    a.brotliByteLength === undefined
      ? await readFile(join(dir, a.path))
      : brotliDecompressSync(await readFile(join(dir, mobileWebBundleBrotliPath(a.path))))
  r.writeHead(200, { 'content-type': contentTypeForExtension(extname(a.path).slice(1)) }).end(y)
})
await once(server.listen(0, '127.0.0.1'), 'listening')
const origin = `http://127.0.0.1:${server.address().port}`
const NOW = Date.now(),
  win = (u, m) => ({
    usedPercent: u,
    windowMinutes: m,
    resetsAt: NOW + (m > 300 ? 3 * 864e5 : 2 * 36e5),
    resetDescription: null
  }),
  slot = (id) => ({ accountId: id, runtime: 'host', wslDistro: null })
const rd = (p, id, w, s) => ({
  provider: p,
  session: win(s, 300),
  weekly: win(w, 10080),
  updatedAt: NOW - 3e5,
  error: null,
  status: 'ok',
  usageMetadata: { readingAccount: slot(id) }
})
const agU = (g, id, email) => {
  const b = (n, u, m) => ({ name: n, group: n, ...win(u, m) })
  return {
    provider: 'antigravity',
    session: null,
    weekly: win(g[0], 10080),
    buckets: [
      b('Gemini models', g[1], 300),
      b('Gemini models', g[0], 10080),
      b('Claude/GPT models', (g[1] / 2) | 0, 300),
      b('Claude/GPT models', (g[0] / 2) | 0, 10080)
    ],
    updatedAt: NOW - 3e5,
    error: null,
    status: 'ok',
    usageMetadata: id ? { account: { id, email } } : {}
  }
}
const AGE = ['alex@example.com', 'lab@example.com', 'taylor@example.com'],
  AG = [
    [34, 12],
    [64, 20],
    [91, 48],
    [18, 7]
  ],
  CXE = ['dev@example.com', 'team@example.com', 'side@example.com'],
  CX = [
    [46, 31],
    [22, 8],
    [88, 72],
    [41, 58]
  ]
const make = (col, act, u) => {
  const s = act === 's' || act === 'zero' ? null : act === 'none' ? 0 : act,
    cs = col === 'codex' ? s : 0,
    as = col === 'codex' ? 0 : s
  const codex = {
    accounts: CXE.map((email, i) => ({
      id: `cx${i}`,
      email,
      workspaceLabel: null,
      managedHomeRuntime: 'host',
      wslDistro: null,
      createdAt: 1,
      updatedAt: 1,
      lastAuthenticatedAt: 1
    })),
    activeAccountId: cs === null ? null : `cx${cs}`,
    activeAccountIdsByRuntime: { host: cs === null ? null : `cx${cs}`, wsl: {} }
  }
  const snapshot = {
    claude: {
      accounts: [{ id: 'cl0', email: 'alex@example.com', organizationName: null }],
      activeAccountId: 'cl0'
    },
    codex,
    rateLimits: {
      claude: rd('claude', 'cl0', 27, 44),
      codex: rd('codex', cs === null ? null : `cx${cs}`, ...CX[cs ?? 3]),
      claudeTarget: { runtime: 'host', wslDistro: null },
      codexTarget: { runtime: 'host', wslDistro: null },
      antigravityTarget: { runtime: 'host', wslDistro: null },
      inactiveClaudeAccounts: [],
      inactiveCodexAccounts: [
        ...CXE.map((_, i) => i)
          .filter((i) => i !== cs)
          .map((i) => ({
            accountId: `cx${i}`,
            rateLimits: rd('codex', `cx${i}`, ...CX[i]),
            updatedAt: NOW,
            isFetching: false
          })),
        ...(cs === null
          ? []
          : [
              {
                accountId: 'codex-system-default',
                rateLimits: rd('codex', null, ...CX[3]),
                updatedAt: NOW,
                isFetching: false
              },
              {
                accountId: '__system_default_codex_host__',
                rateLimits: rd('codex', null, ...CX[3]),
                updatedAt: NOW,
                isFetching: false
              }
            ])
      ],
      antigravity: as === null ? agU(AG[3], null) : agU(AG[as], `ag${as}`, AGE[as]),
      antigravityAccounts: AGE.map((email, i) => ({
        accountId: `ag${i}`,
        email,
        active: i === as,
        selected: i === as,
        rateLimits: agU(AG[i], `ag${i}`, email)
      }))
    }
  }
  const agy = {
    accounts: AGE.map((email, i) => ({ id: `ag${i}`, email, subject: `s${i}` })),
    activeAccountId: as === null ? null : `ag${as}`,
    selectedAccountId: as === null ? null : `ag${as}`,
    currentAccount: { email: 'x' },
    ...(col === 'new'
      ? {
          systemDefault:
            act === 'none'
              ? null
              : u
                ? { email: null, unread: true }
                : { email: 'sam@example.com', subject: 'sx', authMethod: 'consumer' },
          signedOutAccountIds: []
        }
      : {})
  }
  if (col === 'new') {
    snapshot.rateLimits.antigravityCliLogin = {
      ...agU(AG[3], null),
      usageMetadata: { account: { id: null, email: 'sam@example.com' } }
    }
    if (act === 's') {
      agy.activeAccountId = 'ag0'
    }
    if (act === 'zero') {
      agy.accounts = []
      agy.selectedAccountId = agy.activeAccountId = null
      snapshot.rateLimits.antigravityAccounts = []
      snapshot.rateLimits.antigravity = agU(AG[3], null)
    }
  }
  if (u && col === 'today') {
    agy.activeAccountId = null
    agy.restoresSelectionAtLaunch = true
    agy.currentAccount = { unread: true }
    snapshot.rateLimits.antigravity = agU(AG[3], null)
    for (const a of snapshot.rateLimits.antigravityAccounts) {
      a.active = false
    }
  }
  return { snapshot, agy }
}
const jobs = [
  ['page', 'new', 0],
  ['page', 'new', 's'],
  ['page', 'new', 'zero'],
  ['page', 'today', 0]
]
const sel = []
const b = await chromium.launch({
  executablePath: process.env.TEST_BROWSER,
  args: ['--no-sandbox']
})
try {
  const w = async () => {
    while (jobs.length) {
      const [view, col, act, u] = jobs.shift()
      for (const scheme of ['dark']) {
        const D = make(col, act, u)
        const x = await b.newContext({
            viewport: { width: 390, height: view === 'page' ? 1500 : 844 },
            colorScheme: scheme,
            reducedMotion: 'reduce'
          }),
          p = await x.newPage()
        p.setDefaultTimeout(15000)
        const log = []
        p.on('pageerror', (e) => log.push(e.message))
        p.on('console', (m) => m.type() === 'error' && log.push(m.text()))
        await p.route(
          (u) => u.origin !== origin,
          (r) => r.abort()
        )
        const init = mock.createBridgeInitFrame({
          sessionId: 'm',
          buildId: 'm',
          connection: {
            state: 'connected',
            reconnectAttempt: 0,
            lastConnectedAt: 1,
            lastInboundAt: 1,
            generation: 0
          },
          route: {
            pathname: view === 'page' ? '/h/mock-host/accounts' : '/h/mock-host/session/demo',
            params: {}
          },
          pageRoutes: routes.MOBILE_WEB_PAGE_ROUTES.map((r) => r.pathname),
          granted: mock.BRIDGE_NATIVE_GRANTS,
          host: { id: 'mock-host', name: 'Studio', endpoint: 'ws://mock-host', lastConnected: 1 },
          storage: {},
          uiLocale: 'en',
          colorScheme: scheme,
          ownsHostArea: true
        })
        const post = (f) =>
            p
              .evaluate(
                (d) => globalThis.orcaBridge.onmessage({ data: d }),
                JSON.stringify({ v: init.v, ...f })
              )
              .catch(() => {}),
          reply = (f, r) =>
            post({
              id: f.id,
              type: 'reply',
              payload: { id: f.id, ok: true, result: r, _meta: { runtimeId: 'm' } }
            }),
          sock = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 1, close() {} })
        await p.exposeBinding('postToMockShell', (_, j) => {
          const f = JSON.parse(j)
          if (f.type === 'ready') {
            return post(init)
          }
          if (f.type !== 'request' && f.type !== 'subscribe') {
            return
          }
          const m = f.method ?? ''
          if (view === 'chat') {
            console.log(m)
          }
          if (m === 'native.store.rows') {
            const k = f.params?.keys ?? []
            return reply(
              f,
              f.params?.action === 'read'
                ? { values: k.map(() => null), deferred: [] }
                : { written: true }
            )
          }
          if (m === 'native.storage.read') {
            return reply(f, { value: null })
          }
          if (m === 'native.pairings.installations') {
            return reply(f, { installationIds: [] })
          }
          if (m === 'accounts.list') {
            return reply(f, D.snapshot)
          }
          if (/antigravitySelect/.test(m)) {
            sel.push(f.params.accountId)
            const chosen = f.params.accountId
            const next = { ...D.agy, selectedAccountId: chosen, activeAccountId: chosen }
            return void setTimeout(() => { D.agy = next; reply(f, next) }, 2500)
          }
          if (/antigravityList/.test(m)) {
            return reply(f, D.agy)
          }
          if (m === 'accounts.subscribe') {
            return post({
              id: f.id,
              type: 'event',
              seq: 1,
              payload: { type: 'ready', subscriptionId: 'a', snapshot: D.snapshot }
            })
          }
          if (m === 'nativeChat.subscribe') {
            return post({
              id: f.id,
              type: 'event',
              seq: 1,
              payload: {
                type: 'snapshot',
                hasMore: false,
                messages: [
                  'Which file describes our deploy?',
                  'The deployment steps are in README.md.'
                ].map((text, i) => ({
                  id: `fixture-${i}`,
                  role: i ? 'assistant' : 'user',
                  blocks: [{ type: 'text', text }],
                  timestamp: Date.now() - 30000 + i * 5000,
                  source: 'transcript'
                }))
              }
            })
          }
          mock.handleRequest(
            f,
            (r) => {
              if (m === 'status.get' && r.ok) {
                r.result.capabilities = [
                  ...r.result.capabilities,
                  ...Object.values(mock.caps).filter(
                    (v) => typeof v === 'string' && !/sign-in/.test(v)
                  )
                ]
              }
              post({
                id: f.id,
                ...(f.type === 'subscribe' && r.ok
                  ? { type: 'event', seq: 1, payload: r.result }
                  : { type: 'reply', payload: r })
              })
            },
            sock,
            { nativeChat: { enabled: true, chatAgent: 'claude' }, forkedChats: false }
          )
        })
        await p.addInitScript(
          (s) => {
            globalThis.__zzSheet = s
            globalThis.orcaBridge = {
              postMessage: (j) => globalThis.postToMockShell(j),
              onmessage: null
            }
          },
          view === 'sheet' ? (col === 'codex' ? 'codex' : 'antigravity') : ''
        )
        await p.goto(origin)
        await p.waitForTimeout(5500)
        if (view === 'chat') {
          await p.getByRole('button', { name: 'Switch to chat' }).click()
          await p.waitForTimeout(3000)
        }
        const body = await p.locator('body').innerText()
        const name = `${col}-${act}`
        const shot = (n) => p.screenshot({ path: `${OUT}phone-${name}-${n}.png` })
        await shot('open')
        const cli = p.getByText('Antigravity CLI login').first()
        const tap = async (l) => { await l.click({ force: true }); await p.waitForTimeout(500) }
        const is = (ok, what) => { if (!ok) { throw new Error(`${name} ${what} ${JSON.stringify(sel)}`) } console.log(`Verified ${name} ${what}`) }
        sel.length = 0
        if (col === 'today') {
          is(!body.includes('Antigravity CLI login') && body.includes('lab@example.com'), 'shared login has no extra row')
        } else if (act === 'zero') {
          is(body.includes('Antigravity CLI login'), 'row without saved accounts')
        } else if (act === 's') {
          await tap(cli)
          is(sel.length === 0, 'tap on the login in use sends nothing')
          await tap(p.getByText('lab@example.com').first())
          await p.waitForTimeout(3500)
          is(sel.join() === 'ag1', 'saved account picked from the computer login')
        } else {
          await tap(cli)
          await shot('switching')
          await tap(cli)
          is(sel.length === 1 && sel[0] === null, 'one empty pick, second tap sends nothing')
          await p.waitForTimeout(4000)
          await shot('switched')
          await tap(p.getByText('lab@example.com').first())
          await tap(cli)
          await tap(p.getByText('taylor@example.com').first())
          await p.waitForTimeout(7000)
          is(JSON.stringify(sel) === '[null,"ag1","ag2"]', 'picks wait their turn and only the last is sent')
          await shot('last')
        }
        if (log.length) { console.log('Verified page errors', log.slice(0, 3)) }
        sock.emit('close')
        await x.close()
      }
    }
  }
  await w()
} finally {
  await b.close()
  server.close()
  mock.resetMockHostState()
}
