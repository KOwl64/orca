import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'
const wait=ms=>new Promise(r=>setTimeout(r,ms))
export async function drive({RUN,PORT,app,electron,WT,step,log}){
const win=process.platform==='win32',pid=app.pid
const {chromium}=createRequire(path.join(WT,'package.json'))('playwright-core')
const b=await chromium.connectOverCDP('http://127.0.0.1:'+PORT)
const c=await b.newBrowserCDPSession()
const ident=()=>win?execFileSync('powershell.exe',['-NoProfile','-Command',`$p=Get-Process -Id ${pid}; $p.Path; $p.StartTime.Ticks`],{encoding:'utf8'}):execFileSync('ps',['-ww','-p',String(pid),'-o','lstart=','-o','comm='],{encoding:'utf8'})
const birth=ident()
const image=fs.realpathSync('/proc/'+pid+'/exe')
if(!fs.existsSync(image)||fs.realpathSync(image).toLowerCase()!==fs.realpathSync(electron).toLowerCase())throw Error('image '+path.basename(image)+' vs '+path.basename(electron))
const verify=async()=>{if(app.exitCode!==null||ident()!==birth||!(await c.send('SystemInfo.getProcessInfo')).processInfo.some(x=>x.type==='browser'&&x.id===pid))throw Error('identity')}
await verify()
log('identity verified '+step)
let p
for(let i=0;i<60&&!p;i++){p=b.contexts()[0].pages().find(x=>x.url().includes('index.html'));await wait(500)}
if(!p)throw Error('no renderer')
p.setDefaultTimeout(8000)
const click=async loc=>{await verify();await loc.first().click({force:true})}
const key=async k=>{await verify();await p.keyboard.press(k)}
const events=()=>fs.existsSync(RUN+'/events')?fs.readFileSync(RUN+'/events','utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[]
const summary=()=>log('trace '+JSON.stringify(events().filter(e=>e.event!=='version').map(e=>[e.event,e.account,e.sessionId,e.resumed,e.eventName,e.text?.slice(0,80)]).slice(-65)))
const pick=async label=>{
await click(p.locator('button[aria-label="Usage"]'))
await wait(600)
const manage=p.getByText(/Manage Accounts/i).last()
await verify();await manage.click({force:true})
await wait(1100)
const sw=p.locator('button[aria-label^="Switch"][aria-label*="Claude"][aria-label*="'+label.source+'" i]').last()
for(const label of ['Not now','Maybe later','Got it','Cancel']){
 const pop=p.locator('[role=dialog] button,[role=alertdialog] button').filter({hasText:label}).first()
 if(await pop.isVisible()){await click(pop);await wait(550)}
}
await verify();await sw.press('Enter')
await wait(3500)
log('account status '+JSON.stringify(await p.locator('button[aria-label^="Details"]').evaluateAll(es=>es.map(e=>e.ariaLabel).filter(x=>x.includes('Claude')))))
const dialog=p.locator('[data-account-move]')
log('dialogs '+JSON.stringify(await p.locator('[role=dialog]:visible,[role=alertdialog]:visible').evaluateAll(es=>es.map(e=>e.innerText.slice(0,140)))))
log('question '+(await dialog.isVisible()?await dialog.innerText():'absent')+' focus '+await p.evaluate(()=>document.activeElement.innerText?.slice(0,30)))
}
try{
await p.setViewportSize({width:1440,height:960});await wait(6500)
await key('Escape')
const settingsClose=p.locator('button[aria-label="Close settings"]')
if(await settingsClose.isVisible()){await click(settingsClose);await wait(1300)}
const row=p.locator('[role=option][data-worktree-id]')
for(let n=0;n<3;n++){
 const close=p.getByRole('button',{name:/^(Skip|Got it|Dismiss|Not now|Maybe later)$/i}).first()
 if(!await close.isVisible())break
 await click(close);await wait(600)
}
await click(row.getByText('main',{exact:true}))
await wait(1300)
if(!await row.locator('[aria-selected=true]').count()&&await row.first().getAttribute('aria-selected')!=='true'){
 await key('Control+ArrowDown')
 await click(row)
}
await wait(2200)

const launch=async kind=>{
 await click(p.locator('button[aria-label="New tab"]:visible'))
 await wait(1250)
 const item=p.locator('[data-agent-launch-row]').filter({hasText:/Claude/i}).first()
 log('launch '+kind+' '+(await item.innerText()).slice(0,80))
 if(kind==='chat'){
 await click(p.locator('button[aria-label="Configure Claude"]'))
 await wait(1200)
 const card=p.locator('[data-agent-launch-card]')
 await click(card.locator('[contenteditable=true]'))
 await verify();await p.keyboard.insertText('HistoryMarker')
 await click(card.locator('button[aria-label="Launch chat"]'))
}else await click(item.getByText('Claude',{exact:true}))
 await wait(3800)
}

const flow=process.env.FLOW
const chats=flow==='chats'
const report=async tag=>{
 const ids=events().filter(e=>e.event==='claude/start').map(e=>e.sessionId)
 const saved=await p.evaluate(async ids=>{
 const s=await window.api.session.get('local',{deferHydrationConfirm:true})
 const records=Object.entries(s.sleepingAgentSessionsByPaneKey??{}).map(([k,v])=>[k,v.origin,v.state,v.providerSession?.id,v.restoreOnTabOpenOnly])
 return {records,found:ids.map(id=>[id,Object.keys(s).filter(k=>JSON.stringify(s[k])?.includes(id))])}
 },ids).catch(()=>null)
 log('storage '+tag+' '+JSON.stringify(saved))
 for(const file of ['app1.log','app2.log'])if(fs.existsSync(RUN+'/'+file)){
 const lines=fs.readFileSync(RUN+'/'+file,'utf8').split('\n').filter(x=>/pane_restart_|could not restart an agent pane|resume_(conflict|unavailable)|terminal_split_source_not_found|tab_not_found|agent pane in place|startup_followup|agent_resume_|reopen.*failed/i.test(x))
 log('diagnostic '+file+' '+JSON.stringify(lines.slice(-10).map(x=>x.slice(0,170))))
 }

 await verify()
 log('screen '+tag+' '+JSON.stringify(await p.evaluate(()=>({
 tabs:[...document.querySelectorAll('[data-tab-id]')].map(e=>[e.dataset.tabId,e.innerText.slice(0,70)]).slice(0,12),
 terminal:[...document.querySelectorAll('.xterm:visible'.replace(':visible',''))].filter(e=>e.getClientRects().length).map(e=>e.innerText.slice(-550)),
 lines:document.body.innerText.split('\n').filter(l=>/session|account removed|restart|continue|stopped|exited|try again|failed|resume|historymarker|receipt|MARK|not moved|interrupted|confirm|start again|run again|use |closed|process|press|reconnect|retry/i.test(l)&&l.length<240).slice(-22),
 actions:[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length).map(e=>e.ariaLabel||e.innerText).filter(t=>/restart|retry|continue|send with|start again|reconnect|resume|active$|move all|keep where/i.test(t)).slice(-12)
 }))))
 summary()
}
const close=async()=>{if(await settingsClose.isVisible())await click(settingsClose);await wait(1000)}
const inspect=async tag=>{
 await report(tag)
 const tabs=await p.locator('[data-tab-id]:visible').evaluateAll(es=>es.map(e=>[e.dataset.tabId,e.innerText]).filter(x=>/MARK|HistoryMarker|Claude|Receipt/i.test(x[1])))
 for(const [id,name] of tabs.slice(-2)){
 const tab=p.locator('[data-tab-id="'+id+'"]').first()
 await click(tab);await wait(2500);await report('tab '+id)
 }
}
if(step==='keep'){
 for(let i=1;i<=2;i++){
 if(chats){await launch('chat');await wait(2000);continue}
 await launch('terminal')
 await click(p.locator('.xterm:visible').last());await verify();await p.keyboard.type('MARK'+i,{delay:65});await key('Enter');await wait(3500)
 if(!events().some(e=>e.event==='claude/prompt'&&e.text==='MARK'+i))throw Error('no turn '+i)
 }
 await report('initial')
 if(flow==='remove'){
 await pick(/Bob/i);await key('Enter');await wait(1200)
 await click(p.locator('button[aria-label^="More actions for Claude"][aria-label*="alice" i]'))
 await wait(700);await click(p.locator('[role^=menuitem]').filter({hasText:/remove/i}))
 await wait(900);await click(p.getByRole('button',{name:'Remove account',exact:true}));await wait(2000)
 await close();await report('removed');return
 }
 if(flow==='main'||flow==='release'){
 await click(p.locator('button[aria-label="Usage"]'));await wait(650);await click(p.getByText(/Manage Accounts/i).last());await wait(1500)
 const carol=p.locator('button[aria-label^="Switch"][aria-label*="Claude"][aria-label*="Carol" i]').last()
 await verify();await carol.press('Enter');await wait(450)
 const restart=p.getByRole('button',{name:/^Restart/}).last()
 log('legacy restart '+await restart.isVisible())
 if(await restart.isVisible())await restart.press('Enter')
 }else{
 await pick(/Carol/i)
 if(flow==='fault')fs.writeFileSync(RUN+'/reject',events().find(e=>e.event==='claude/start').sessionId)
 const move=p.getByRole('button',{name:/^Move all/}).last()
 await verify();await move.press('Enter')
 }
 const zero=Date.now()
 await wait(flow==='d2'?1150:500)
 const sw=p.locator('button[aria-label^="Switch"][aria-label*="Claude"][aria-label*="Bob" i]').last()
 if(flow!=='fault'){
 log('second '+await sw.isEnabled({timeout:2000}).catch(()=>false)+' elapsed '+(Date.now()-zero))
 if(await sw.isVisible()&&await sw.isEnabled()){await sw.press('Enter');log('picked '+(Date.now()-zero));await wait(700);log('second dialog '+JSON.stringify(await p.locator('[data-account-move]').allInnerTexts()));if(await p.locator('[data-account-move]').isVisible())await key('Enter')}
 }
 for(const t of [2000,5000,15000,62000]){
 await wait(Math.max(0,zero+t-Date.now()));await report('elapsed '+(Date.now()-zero))
 }
 if(await p.locator('[data-account-move]').isVisible()){log('late question');await key('Enter');await wait(1200)}
 await close();await inspect('opened')
 if(chats){const entry=p.locator('[contenteditable=true]:visible').last();if(await entry.isVisible()){await click(entry);await p.keyboard.insertText('AfterRestartChat');await key('Enter');await wait(4000)}}
 else if(flow!=='remove'){
 const term=p.locator('.xterm:visible').last()
 if(await term.isVisible()){await click(term);await verify();await p.keyboard.type('MARKafter',{delay:55});await key('Enter');await wait(4500)}
 }
 await report('after input')
}else{
 await wait(4500);await inspect('after restart');await wait(6500);await report('final')
}
}catch(e){
summary()
log('state '+(await p.locator('body').innerText()).split('\n').filter(x=>/^(Switch account|Claude|Move |Keep |Skip|Got it|Manage Accounts|Open Claude|No project|HistoryMarker|LimitMarker|Sign in|Latest model|Usage|Set up later|AfterRestart)/.test(x)).join('|'))
log('controls '+await p.evaluate(()=>[...document.querySelectorAll('button[aria-label]')].slice(-25).map(x=>x.ariaLabel).join('|')))
throw e
}finally{
if(fs.existsSync(RUN+'/trace'))for(const x of fs.readFileSync(RUN+'/trace','utf8').trim().split('\n').map(JSON.parse))log('chat '+JSON.stringify([x.sessionId,x.account,x.resume,x.reject,x.turn?.match(/HistoryMarker|LimitMarker|AfterRestart|Continue/i)?.[0],x.uuid,x.start]))
await b.close()}
}
