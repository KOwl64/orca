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
const own = (n, trust) => {
  try {
    sec('delete-generic-password', '-s', 'gemini', '-a', 'antigravity-unified', kc)
  } catch {}
  const v = `go-keyring-base64:${Buffer.from(JSON.stringify({ token: { access_token: `at-${n}`, token_type: 'Bearer', refresh_token: `rt-${n}`, expiry: new Date(Date.now() + 3599e3).toISOString() }, auth_method: 'consumer', unified: true, id_token_email: `${n}@example.invalid`, tier_display_name: 'Google AI Pro' })).toString('base64')}`
  if(!mac)return cp.execFileSync('secret-tool',['store','--label=fixture','service','gemini','username','antigravity-unified'],{input:Buffer.from(v.split(':')[1],'base64')})
  sec('add-generic-password', '-s', 'gemini', '-a', 'antigravity-unified', '-w', v, '-T', trust, kc)
}
let app, b, p
const rpc = (method, params) =>
  p.evaluate(([method, params]) => window.api.runtime.call({ method, params }), [method, params])
const target = { runtime: 'host' },
  call = async (m, a = target) => {
    let q = await rpc(`accounts.antigravity${m}`, a)
    if(!q.ok)save('rpc-'+m,JSON.stringify(q.error));assert(q.ok)
    return q.result
  }
const list = () => call('List'),
  find = async (n) => (await list()).accounts.find((a) => a.email === `${n}@example.invalid`)?.id
const pick = async (n) =>
  call('Select', { target, accountId: n ? await find(n) : null, runningSessions: 'keep' })
const start = async (old = false) => {
  const dir = mac && old ? join(repo, 'previous') : repo,
    data = join(root, 'data')
  const env = {
    ...process.env,
    ORCA_E2E_HOME_DIR: home,
    ORCA_E2E_USER_DATA_DIR: data,
    ORCA_USER_DATA_PATH: data
  }
  const err = fs.openSync(join(root, 'app.log'), 'a')
  const electron = mac ? old ? join(dir,'Orca.app/Contents/MacOS/Orca') : require(join(dir,'node_modules/electron')) : old ? '/opt/old/orca-ide' : '/opt/orca/orca-ide'
  if (mac) {
    assert(process.env.DESKTOP_POLICY)
  }
  app = cp.spawn(
    mac ? '/usr/bin/sandbox-exec' : electron,
    [
      ...(mac ? ['-p', process.env.DESKTOP_POLICY, electron] : []),
      ...(mac&&!old?[dir]:[]),
      `--user-data-dir=${data}`,
      `--remote-debugging-port=${port}`,
      mac?'--password-store=basic':'--password-store=gnome-libsecret',
      '--use-mock-keychain',
      '--disable-gpu',
      '--no-sandbox',
      mac?'--proxy-server=http://127.0.0.1:9740':'--proxy-server=http://127.0.0.1:9441'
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
  await until(async()=>{try{return !!(await list())}catch{return false}})
  log(old ? 'Previous desktop launched' : 'Current desktop launched')
}
const stop = async () => {
  const s = await b.newBrowserCDPSession()
  await s.send('Browser.close').catch(() => {})
  await until(() => app.exitCode !== null || app.signalCode !== null)
  await b.close()
}
const events = () =>
  fs
    .readFileSync(join(root, 'events'), 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((s) => JSON.parse(s))
const proof=mac?join(repo,'proof'):'/scripts/proof'
fs.mkdirSync(proof,{recursive:true})
let stage='initial'
const save=(name,s)=>fs.writeFileSync(join(proof,name+'.txt'),String(s).replaceAll(home,'~').replaceAll(repo,'project').slice(-7000))
const ver=v=>fs.writeFileSync(join(root,'version'),v)
const demo=join(home,'projects','demo')
const cli=(...args)=>{
 const r=cp.spawnSync(mac?process.execPath:'/opt/orca/resources/bin/orca-ide',[...(mac?[join(repo,'out/cli/index.js')]:[]),...args,'--json'],{cwd:demo,encoding:'utf8',timeout:40000,env:{...process.env,ORCA_USER_DATA_PATH:join(root,'data')}})
 save(stage+'-'+args.slice(0,2).join('-').replace(/[^a-z0-9-]/gi,'_'),(r.stdout||'')+(r.stderr||'')+(r.error||''))
 try{return JSON.parse(r.stdout).result}catch{return null}
}
const attempt=async(name,f)=>{try{await f()}catch(e){save('failed-'+name,e.message);log('Miss '+name)}}
const old=mac?'1.5.30':'1.5.15'
const results=[]
const check=(name,ok,detail='')=>{results.push([ok?'PASS':'FAIL',name,detail]);log((ok?'PASS ':'FAIL ')+name+(detail===''?'':' | '+String(detail).slice(0,160)))}
const turns=()=>(fs.existsSync(join(root,'events'))?events():[]).filter(x=>x.path?.includes('streamGenerate')).map(x=>x.who)
const signIns=()=>events().filter(x=>x.note?.startsWith('authorization_code')).length
const login=()=>{const raw=mac?sec('find-generic-password','-s','gemini','-a','antigravity-unified','-w',kc):cp.execFileSync('secret-tool',['lookup','service','gemini','username','antigravity-unified'],{encoding:'utf8'});const text=raw.startsWith('go-keyring-base64:')?Buffer.from(raw.split(':')[1],'base64').toString():raw;return{who:/([a-z]+)@example.invalid/.exec(text)?.[1]??/rt-([a-z]+)/.exec(text)?.[1],hash:require('node:crypto').createHash('sha256').update(raw).digest('hex').slice(0,10)}}
const seen=()=>fs.existsSync(join(root,'data','antigravity-private-logins.json'))
const way=async()=>(await list()).signedOutAccountIds===undefined?'shared':'private'
const roster=async()=>{const s=await list();return JSON.stringify([s.accounts.map(x=>[x.id,x.email]),s.accounts.find(x=>x.id===s.selectedAccountId)?.email])}
// One surface: something must reach the stand-in model, on the account expected.
const answers=async(name,who,act,seconds=40)=>{const n=turns().length;let r;try{r=await act()}catch(e){save('error-'+name,e.message)}let ok=true;try{await until(()=>turns().length>n,seconds*2)}catch{ok=false}await wait(1500);const got=turns().slice(n);check(name,ok&&got.at(-1)===who,got.join(',')||'no answer');return r}
async function main(){
 const bin=mac?root:'/scripts/bin'
 if(mac)fs.renameSync(join(root,'agy'),join(root,'actual'))
 fs.writeFileSync(join(bin,'agy'),'#!/bin/bash\nif [ "$1" = --version ];then grep -q broken '+JSON.stringify(join(root,'version'))+' && exit 1;echo "agy $(cat '+JSON.stringify(join(root,'version'))+')";exit;fi\nexec '+JSON.stringify(mac?join(root,'actual'):'/opt/agy/agy')+' "$@"\n',{mode:0o755})
 ver(old)
 fs.mkdirSync(join(home,'.gemini/antigravity-cli'),{recursive:true})
 fs.writeFileSync(join(home,'.gemini/antigravity-cli/installation_id'),'fixture')
 fs.writeFileSync(join(home,'.gemini/antigravity-unified-session'),'true')
 if(mac){
 fs.mkdirSync(demo,{recursive:true})
 cp.execFileSync('git',['init','-q'],{cwd:demo})
 cp.execFileSync('git',['-c','user.name=Fixture','-c','user.email=demo@example.invalid','commit','-q','--allow-empty','-m','Start'],{cwd:demo})
 }
 await start(true)
 for(const n of ['one','two','three']){
 own(n,'/usr/bin/security')
 await wait(1800)
 await call('AddCurrent')
 assert(await find(n))
 }
 await pick('one')
 await rpc('settings.update',{agentDefaultSurface:'chat',botsEnabled:true,automaticAccountSwitching:true,nativeChatAutoContinueAfterUsageLimit:true})
 cli('repo','add','--path',demo)
 const launch=()=>cli('agent','launch','--agent','antigravity','--worktree','path:'+demo,'--surface','chat','--prompt','Reply OK')?.outcome?.sessionId
 const send=(id)=>cli('agent','send',id,'Reply OK')
 const open=(title)=>cli('terminal','create','--worktree','path:'+demo,'--title',title)?.terminal?.handle
 const type=(handle,text)=>cli('terminal','send','--terminal',handle,'--text',text,'--enter')
 const id=await answers('released version, chat','one',launch)
 const before=await roster()
 await stop()

 await start()
 const shots=proof
  await wait(2100)
  await p.setViewportSize({ width: 1050, height: 900 })
  p.setDefaultTimeout(9000)
  const clear = async () => {
    for (let i = 0; i < 6; i++) {
      const n = await p.evaluate(() => {
        let n = 0
        for (const x of document.querySelectorAll('button')) {
          if (
            [
              'Got it',
              'Keep Minimal',
              'Use Chat UI',
              'Dismiss',
              'Skip',
              'Not now',
              'Set up later',
              'Done'
            ].includes(x.textContent.trim()) &&
            x.getBoundingClientRect().width
          ) {
            x.click()
            n++
          }
        }
        return n
      })
      if (!n) {
        return
      }
      await wait(400)
    }
  }
  const shot = async (n) => {
    await p.mouse.move(2, 2)
    const vs = p.viewportSize()
    for (let i = 0; i < 12; i++) {
      await p.setViewportSize({ width: vs.width - (i % 2), height: vs.height })
      await wait(100)
    }
    await p.setViewportSize(vs)
    await wait(300)
    const r = await Promise.race([
      (await p.context().newCDPSession(p)).send('Page.captureScreenshot', { format: 'png' }),
      wait(9000)
    ])
    if (r) {
      fs.writeFileSync(join(shots, `${n}.png`), Buffer.from(r.data, 'base64'))
    }
    log(`Captured ${n} ${!!r}`)
  }
  const settings = async () => {
    for (let k = 0; k < 6; k++) {
      await clear()
      const nav = p
        .locator('button,[role=tab]')
        .filter({ hasText: /^AI Accounts$|^AI Provider Accounts$/i })
        .first()
      if (!(await nav.isVisible().catch(() => false))) {
        await p.locator('button[aria-label="Settings"]').first().focus()
        await p.keyboard.press('Enter')
        await wait(700)
        const mi = p
          .locator('[role=menuitem]')
          .filter({ hasText: /^\s*(All |Open )?Settings/ })
          .first()
        if (await mi.isVisible().catch(() => false)) {
          await mi.click()
        }
        await wait(1500)
      }
      if (
        await nav.click({ timeout: 1500 }).then(
          () => 1,
          () => 0
        )
      ) {
        break
      }
    }
    await p.waitForSelector('#accounts-antigravity:not([data-provider-setup])', {
      state: 'visible',
      timeout: 20000
    })
    await wait(700)
    const t = p.locator('button[aria-controls="accounts-antigravity-details"]')
    if ((await t.getAttribute('aria-expanded')) !== 'true') {
      await t.evaluate((e) => e.click())
    }
    await wait(900)
  }

 const page=async name=>attempt(name,async()=>{await settings();await p.locator('#accounts-antigravity').evaluate(e=>e.scrollIntoView({block:'center'}));await wait(2500);save(name,await p.locator('#accounts-antigravity').innerText());await shot(name);await p.keyboard.press('Escape');await p.keyboard.press('Escape');await wait(900)})
 stage='old'
 await clear()
 check('old agy, way of signing in',await way()==='shared',await way())
 check('old agy, same accounts and choice',await roster()===before)
 await answers('old agy, chat from before the update','one',()=>send(id))
 await answers('old agy, new chat','one',launch)
 await answers('old agy, terminal','one',async()=>{const t=open('Console');await wait(2000);type(t,'agy -p "Reply OK" --output-format json')})
 await answers('old agy, bot','one',async()=>{let r=await rpc('settings.update',{botsEnabled:true});await wait(1500);r=await rpc('bots.create',{name:'Sample',agent:'antigravity'});save('bot',JSON.stringify(r.error||r.ok))},50)
 const tool=mac?JSON.stringify(process.execPath)+' '+JSON.stringify(join(repo,'out/cli/index.js')):'orca-ide'
 await answers('old agy, worker','one',async()=>{cli('terminal','create','--worktree','path:'+demo,'--command',tool+' orchestration worker-start --agent antigravity --worktree current --spec "Reply OK" --json > ~/worker-result 2>&1')},50)
 if(fs.existsSync(join(home,'worker-result')))save('worker',fs.readFileSync(join(home,'worker-result')))
 await answers('old agy, schedule','one',async()=>{const tid=cli('automations','create','--name','Example','--trigger','daily','--prompt','Reply OK','--bot','Sample')?.automation?.id;cli('automations','run',tid);await wait(9000);cli('automations','runs','--id',tid)},50)
 await page('old-accounts')
 stage='limit'
 const live=await answers('old agy, chat before its limit','one',launch)
 fs.writeFileSync(join(root,'limit-one'),'1')
 await answers('old agy, limit moves the chat to the next account','two',async()=>{send(live);await until(()=>turns().includes('two'),140)},10)
 check('old agy, next account chosen',(await list()).accounts.find(x=>x.email.startsWith('two'))?.id===(await list()).selectedAccountId)
 fs.rmSync(join(root,'limit-one'))
 await pick('one')
 check('old agy, still nothing noted',!seen())
 stage='between'
 const kept=open('Kept')
 await wait(1500);type(kept,'agy');await wait(6000)
 const agyPids=()=>cp.execFileSync('ps',['-axo','pid=,args='],{encoding:'utf8'}).split('\n').map(x=>x.trim()).filter(x=>/(\/actual|\/opt\/agy\/agy)$/.test(x)).map(x=>x.split(' ')[0])
 const alive=agyPids()
 check('an agy terminal is open',alive.length>0,alive.length)
 ver('1.6.5')
 await answers('new agy, before the restart','one',launch)
 await until(seen,20).catch(()=>{})
 check('new agy noted',seen())
 check('new agy, same way until the restart',await way()==='shared',await way())
 const now=await roster()
 const computer=login()
 await stop()

 stage='moved'
 await start()
 await wait(2000);await p.setViewportSize({width:1050,height:900});await clear()
 check('after the restart, way of signing in',await way()==='private',await way())
 check('after the restart, same accounts and choice',await roster()===now&&now===before)
 check('the open agy terminal lived on',agyPids().some(x=>alive.includes(x)))
 await answers('after the restart, chat from the released version','one',()=>send(id))
 await answers('after the restart, new chat','one',launch)
 await pick('two')
 await answers('after the restart, same chat on the next account','two',()=>send(id))
 check('the computer login was not touched',login().hash===computer.hash,login().who+' '+computer.who)
 cli('terminal','send','--terminal',kept,'--interrupt');await wait(700);cli('terminal','send','--terminal',kept,'--interrupt');await wait(1500)
 await answers('the kept terminal answers on the computer login',computer.who,()=>type(kept,'agy -p "Reply OK" --output-format json'))
 cli('terminal','read','--terminal',kept,'--screen')
 await answers('accounts still work after the kept terminal','two',()=>send(id))
 await answers('after the restart, new terminal','two',async()=>{const t=open('Fresh');await wait(2000);type(t,'agy -p "Reply OK" --output-format json')})
 await page('moved-accounts')
 check('nobody signed in again',signIns()===0,signIns())

 stage='unread'
 ver('broken')
 let n=turns().length
 const blocked=launch();await wait(6000);if(blocked)cli('agent','read',blocked)
 check('version not readable, no launch on another login',turns().length===n,turns().slice(n).join(','))
 check('version not readable, way stays',await way()==='private'&&seen())
 await stop();await start();await wait(1500)
 check('version not readable at a start, way stays',await way()==='private')
 ver('1.6.5')
 await answers('version readable again','two',()=>send(id))

 stage='downgrade'
 ver(old);n=turns().length
 await p.setViewportSize({width:1050,height:900});await clear()
 const refused=launch();await wait(7000)
 const read=JSON.stringify(refused?cli('agent','read',refused):null)
 check('older agy after the move, both versions named',read.includes(old)&&read.includes(mac?'1.6.5':'1.5.16'),/"[^"]*(?:1\.6\.5|1\.5\.16)[^"]*"/.exec(read)?.[0])
 check('older agy after the move, no launch on another login',turns().length===n)
 await p.evaluate(()=>{Array.from(document.querySelectorAll('button[data-thread-target]'))[0]?.click()});await wait(1500);save('downgrade',await p.locator('body').innerText());await shot('downgrade')
 ver('1.6.5')
 await answers('new agy back','two',()=>send(id))
 check('the computer login is still untouched',login().hash===computer.hash)
 await stop()
 save('results',results.map(x=>x.join(' | ')).join('\n'))
 if(results.some(x=>x[0]==='FAIL'))process.exitCode=1
}
setTimeout(() => {
  log('Desktop test exceeded its time')
  app?.kill()
  process.exit(1)
}, 1060000).unref()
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
