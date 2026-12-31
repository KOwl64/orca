const fs = require('node:fs'),
  cp = require('node:child_process'),
  { join } = require('node:path'),
  assert = require('node:assert/strict')
const [, , root, port] = process.argv,
  repo = process.cwd(),
  home = process.env.HOME,
  mac = process.platform === 'darwin'
const { chromium } = require(join(repo, 'node_modules/playwright-core')),
  wait = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (s) => console.log(s),
  kc = join(root, 'fixture.keychain-db'),
  pw = 'fixture-only'
const until = async (f, n = 60) => {
  for (let i = 0; i < n; i++) {
    if (await f()) {
      return
    }
    await wait(500)
  }
  throw new Error('timeout')
}
const sec = (...a) =>
  cp.execFileSync('/usr/bin/security', a, { encoding: 'utf8', stdio: 'pipe', timeout: 6000 }).trim()
const osa = (s) =>
  cp
    .execFileSync('/usr/bin/osascript', ['-e', s], {
      encoding: 'utf8',
      timeout: 10000,
      stdio: 'pipe'
    })
    .trim()
const dialogs = () =>
  Number(
    osa(
      'tell application "System Events" to if exists process "SecurityAgent" then return count of windows of process "SecurityAgent"'
    ) || 0
  )
const press = (b) =>
  osa(
    `tell application "System Events" to tell process "SecurityAgent"\n${b === 'Allow' ? 'set value of text field 1 of window 1 to "fixture-only"\n' : ''}click button "${b}" of window 1\nend tell`
  )
const own = (n, trust) => {
  try {
    sec('delete-generic-password', '-s', 'gemini', '-a', 'antigravity-unified', kc)
  } catch {}
  const v = `go-keyring-base64:${Buffer.from(JSON.stringify({ token: { access_token: `at-${n}`, token_type: 'Bearer', refresh_token: `rt-${n}`, expiry: new Date(Date.now() + 3599e3).toISOString() }, auth_method: 'consumer', unified: true, id_token_email: `${n}@example.invalid`, tier_display_name: 'Google AI Pro' })).toString('base64')}`
  sec('add-generic-password', '-s', 'gemini', '-a', 'antigravity-unified', '-w', v, '-T', trust, kc)
}
let app, b, p
const rpc = (method, params) =>
  p.evaluate(([method, params]) => window.api.runtime.call({ method, params }), [method, params])
const target = { runtime: 'host' },
  call = async (m, a = target) => {
    let q = await rpc(`accounts.antigravity${m}`, a)
    assert(q.ok)
    return q.result
  }
const list = () => call('List'),
  find = async (n) => (await list()).accounts.find((a) => a.email === `${n}@example.invalid`)?.id
const pick = async (n) =>
  call('Select', { target, accountId: n ? await find(n) : null, runningSessions: 'keep' })
const start = async (old = false) => {
  const dir = old ? join(repo, 'previous') : repo,
    data = join(root, 'data')
  const env = {
    ...process.env,
    ORCA_E2E_HOME_DIR: home,
    ORCA_E2E_USER_DATA_DIR: data,
    ORCA_USER_DATA_PATH: data
  }
  const err = fs.openSync(join(root, 'app.log'), 'a')
  const electron = require(join(dir, 'node_modules/electron'))
  if (mac) {
    assert(process.env.DESKTOP_POLICY)
  }
  app = cp.spawn(
    mac ? '/usr/bin/sandbox-exec' : electron,
    [
      ...(mac ? ['-p', process.env.DESKTOP_POLICY, electron] : []),
      dir,
      `--user-data-dir=${data}`,
      `--remote-debugging-port=${port}`,
      '--password-store=basic',
      '--use-mock-keychain',
      '--disable-gpu',
      '--no-sandbox',
      '--proxy-server=http://127.0.0.1:9740'
    ],
    { cwd: dir, env, stdio: ['ignore', err, err] }
  )
  await until(async () => {
    try {
      b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1200 })
      return true
    } catch {
      return false
    }
  }, 90)
  await until(async () => {
    for (const page of b.contexts().flatMap((c) => c.pages())) {
      if (await page.evaluate(() => !!window.api?.runtime?.call).catch(() => false)) {
        p = page
        return true
      }
    }
    return false
  }, 110)
  await list()
  log(old ? 'Previous desktop launched' : 'Current desktop launched')
}
const stop = async () => {
  const s = await b.newBrowserCDPSession()
  await s.send('Browser.close').catch(() => {})
  await until(() => app.exitCode !== null || app.signalCode !== null)
  await b.close()
}
const usage = async (n) => {
  let ix = events().length
  await p.evaluate(() => window.api.rateLimits.refreshAntigravity())
  await until(() =>
    events()
      .slice(ix)
      .some((x) => x.who === n && x.path?.includes('retrieveUserQuotaSummary'))
  )
  log(`Usage verified ${n}`)
}
const events = () =>
  fs
    .readFileSync(join(root, 'events'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((s) => JSON.parse(s))
const add = async (n, repair = false) => {
  const params = { intent: 'changeAccount' }
  const row = async () => (await list()).accounts.find((a) => a.email === `${n}@example.invalid`)
  const before = (await row())?.updatedAt ?? -1
  if (repair) {
    Object.assign(params, { accountId: await find(n), signInAgain: true })
  }
  const { flowId } = await call('ChatSignInStart', params)
  await wait(3500)
  await call('ChatSignInComplete', { flowId, callbackUrl: `cd-${n}` })
  await until(async () => (await row())?.updatedAt > before)
  await wait(1500)
  log(repair ? 'Repair verified' : 'Add verified')
}
async function journey() {
  const demo = join(home, 'projects', 'demo')
  fs.mkdirSync(demo, { recursive: true })
  const exec = (program, args) =>
    cp.execFileSync(program, args, {
      cwd: demo,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 55000,
      env: { ...process.env, ORCA_USER_DATA_PATH: join(root, 'data') }
    })
  exec('git', ['init', '-q'])
  exec('git', [
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=demo@example.invalid',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'Start'
  ])
  const cli = (...args) => {
    log(`CLI ${args[0]} ${args[1]}`)
    const out = JSON.parse(
      exec(process.execPath, [join(repo, 'out/cli/index.js'), ...args, '--json'])
    )
    assert(out.ok)
    return out.result
  }
  const turns = () =>
    events()
      .filter((event) => event.path?.includes('streamGenerate'))
      .map((x) => x.who)
  const turn = async (name, action) => {
    const earlier = turns().length
    const result = await action()
    await until(() => turns().length > earlier, 70)
    assert.equal(turns()[earlier], name)
    await wait(2200)
    log(`Turn verified ${name}`)
    return result
  }
  await start()
  cli('repo', 'add', '--path', demo)
  for (const name of ['one', 'two', 'three']) {
    await add(name)
  }
  await pick('one')
  const selector = `path:${demo}`
  const chat = await turn('one', () =>
    cli(
      'agent',
      'launch',
      '--agent',
      'antigravity',
      '--worktree',
      selector,
      '--surface',
      'chat',
      '--prompt',
      'Reply OK'
    )
  )
  const id = chat.outcome.sessionId
  assert(id)
  const send = () => cli('agent', 'send', id, 'Reply OK')
  await turn('one', () =>
    cli(
      'terminal',
      'create',
      '--worktree',
      selector,
      '--command',
      'agy -p "Reply OK" --output-format json'
    )
  )
  await turn('one', async () => {
    assert((await rpc('bots.create', { name: 'Sample', agent: 'antigravity' })).ok)
  })
  log('Bot, terminal and chat verified')
  await pick('two')
  await turn('two', send)
  await pick('one')
  await turn('one', send)
  assert(
    (
      await rpc('settings.update', {
        automaticAccountSwitching: true,
        nativeChatAutoContinueAfterUsageLimit: true
      })
    ).ok
  )
  const earlier = turns().length
  for (const name of ['one', 'two']) {
    fs.writeFileSync(join(root, `limit-${name}`), '1')
  }
  send()
  cli('terminal', 'create', '--worktree', selector, '--command', `${JSON.stringify(process.execPath)} ${JSON.stringify(join(repo, 'out/cli/index.js'))} orchestration send --to orca_session_id:${id} --type question --subject Question --body waiting-mail-mark --json > ~/mail-result 2>&1`)
  await until(() => turns().slice(earlier).includes('three'), 400)
  assert.deepEqual([...new Set(turns().slice(earlier))], ['one', 'two', 'three'])
  assert.equal((await list()).selectedAccountId, await find('three'))
  const mailed = () => events().filter((x) => x.path?.includes('streamGenerate') && x.mail > 0)
  try {
    await until(() => mailed().some((x) => x.who === 'three'), 160)
  } finally {
    log(`Mail trace ${mailed().map((x) => `${x.who} ${x.mail}`).join(', ')}`)
  }
  await wait(12000)
  await turn('three', send)
  log(`Mail count in the last request ${events().filter((x) => x.path?.includes('streamGenerate')).at(-1).mail}`)
  log('Same conversation continued through two limits and another message on C')
  await stop()
}
async function main() {
  fs.mkdirSync(join(home, '.gemini/antigravity-cli'), { recursive: true })
  fs.writeFileSync(join(home, '.gemini/antigravity-cli/installation_id'), 'fixture')
  fs.writeFileSync(join(home, '.gemini/antigravity-unified-session'), 'true')
  if (process.argv[4] === 'journey') {
    return journey()
  }
  if (!mac) {
    await start()
    const s = await list()
    assert.equal(s.signedOutAccountIds, undefined)
    assert.equal(s.systemDefault, undefined)
    assert.equal(s.accounts.length, 0)
    log('Windows shared account state verified')
    await add('one')
    await pick('one')
    await usage('one')
    assert.equal((await list()).signedOutAccountIds, undefined)
    await add('two')
    await pick('two')
    await usage('two')
    await pick('one')
    await usage('one')
    const state = await list()
    assert.equal(state.accounts.length, 2)
    assert.equal(state.selectedAccountId, await find('one'))
    assert.equal(state.activeAccountId, await find('one'))
    assert(!fs.existsSync(join(root, 'data', 'antigravity-private-logins.json')))
    log('Windows two saved accounts, picks and usage verified')
    const ids = JSON.stringify(state.accounts.map((x) => x.id))
    await stop()
    await start()
    const again = await list()
    assert.equal(JSON.stringify(again.accounts.map((x) => x.id)), ids)
    assert.equal(again.selectedAccountId, await find('one'))
    assert.equal(again.signedOutAccountIds, undefined)
    log('Windows accounts and choice kept after a restart')
    const demo = join(home, 'projects', 'demo')
    fs.mkdirSync(demo, { recursive: true })
    const run = (program, args) =>
      cp.execFileSync(program, args, { cwd: demo, encoding: 'utf8', stdio: 'pipe', timeout: 55000, env: { ...process.env, ORCA_USER_DATA_PATH: join(root, 'data') } })
    run('git', ['init', '-q'])
    run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=demo@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'Start'])
    const cli = (...args) => {
      const out = JSON.parse(run(process.execPath, [join(repo, 'out/cli/index.js'), ...args, '--json']))
      assert(out.ok)
      return out.result
    }
    const turns = () => events().filter((x) => x.path?.includes('streamGenerate')).map((x) => x.who)
    cli('repo', 'add', '--path', demo)
    const chat = cli('agent', 'launch', '--agent', 'antigravity', '--worktree', `path:${demo}`, '--surface', 'chat', '--prompt', 'Reply OK')
    await until(() => turns().length > 0, 90)
    assert.equal(turns()[0], 'one')
    await wait(3000)
    await pick('two')
    const n = turns().length
    cli('agent', 'send', chat.outcome.sessionId, 'Reply OK')
    await until(() => turns().length > n, 90)
    assert.equal(turns()[n], 'two')
    log('Windows chat on one, then the same chat on two verified')
    await stop()
    return
  }
  await start(process.argv[4] !== 'timeout')
  for (const n of ['one', 'two', 'three']) {
    own(n, '/usr/bin/security')
    await wait(1700)
    await call('AddCurrent')
    assert(await find(n))
  }
  await pick('one')
  const ids = (await list()).accounts.map((x) => x.id)
  assert.equal(ids.length, 3)
  await stop()
  own(process.argv[4] === 'timeout' ? 'late' : 'desk', '')
  await wait(2000)
  await start()
  assert.deepEqual(
    (await list()).accounts.map((x) => x.id),
    ids
  )
  assert.equal((await list()).selectedAccountId, await find('one'))
  await usage('one')
  assert.equal(dialogs(), 0)
  log('Upgrade with three accounts and no background question verified')
  if (process.argv[4] !== 'rollback') {
    log('Starting timeout check')
    const readerPids = () =>
      cp
        .execFileSync('/bin/ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' })
        .split('\n')
        .filter(
          (line) =>
            line.includes('security find-generic-password') &&
            line.includes('antigravity-unified') &&
            line.includes('-w')
        )
        .map((line) => Number(line.trim().split(/\s+/)[0]))
    const q = pick('three')
    await until(() => dialogs() === 1)
    const readers = readerPids()
    log(`Readers during prompt ${readers.length}`)
    assert.equal(readers.length, 1)
    await q
    const when = Date.now()
    assert.equal(readerPids().length, 0)
    log('Reader exited before switch returned')
    assert.equal((await list()).selectedAccountId, await find('three'))
    await usage('three')
    log('Testing a second switch')
    await pick('two')
    await pick('three')
    log('Second switch complete')
    const observed = () => {
      const n = dialogs()
      assert(n <= 1)
      assert.equal(readerPids().length, 0)
      return n
    }
    while (observed() && Date.now() - when < 120000) {
      await wait(2000)
    }
    const lingering = observed()
    log(
      `Dialog after timeout seconds ${Math.round((Date.now() - when) / 1000)} remaining ${lingering}`
    )
    if (lingering) {
      press('Allow')
      await until(() => dialogs() === 0)
      await wait(2500)
      assert.notEqual((await list()).systemDefault?.email, 'late@example.invalid')
      assert.equal((await list()).selectedAccountId, await find('three'))
      log('Late Allow ignored')
    }
    log('Timeout verified')
    sec('lock-keychain', kc)
    await usage('three')
    assert.equal(dialogs(), 0)
    sec('unlock-keychain', '-p', pw, kc)
    log('Locked keychain verified')
    await stop()
    return
  }
  own('desk', '/usr/bin/security')
  await wait(1700)
  await call('ReadCurrent')
  await pick(null)
  assert.equal((await list()).selectedAccountId, null)
  await usage('desk')
  await pick('one')
  await usage('one')
  await add('two', true)
  await pick('two')
  await usage('two')
  await add('desk')
  await call('Remove', { target, accountId: await find('desk') })
  log('Removal verified')
  assert.equal((await list()).accounts.length, 3)
  await pick('three')
  await stop()
  await start(true)
  log('Rollback launched')
  assert.deepEqual(
    (await list()).accounts.map((x) => x.id),
    ids
  )
  await pick('two')
  await stop()
  await start()
  assert.equal((await list()).selectedAccountId, await find('two'))
  await usage('two')
  await stop()
  log('Downgrade and second upgrade verified')
}
setTimeout(() => {
  log('Desktop test exceeded ten minutes')
  app?.kill()
  process.exit(1)
}, 600000).unref()
main()
  .catch((e) => {
    const err = fs.readFileSync(join(root, 'app.log'), 'utf8')
    log(
      `Desktop diagnostics ${[...new Set(err.match(/sandbox|permission denied|operation not permitted|crashed|segfault|failed to load|cannot find module|EACCES|ENOENT|ERR_[A-Z_]+/gi))].join(' ')}`
    )
    log(
      `Failure ${e.name} ${[...String(e.stack).matchAll(/run.cjs:(\d+)/g)].map((m) => m[1]).join(' ')}`
    )
    process.exitCode = 1
  })
  .finally(() => {
    if (app && app.exitCode === null) {
      app.kill()
    }
    setTimeout(() => process.exit(), 800)
  })
