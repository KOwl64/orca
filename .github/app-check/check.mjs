import {pathToFileURL} from 'node:url'
import {createRequire} from 'node:module'
import path from 'node:path'
const req=createRequire(path.resolve('package.json'))
const {createServer}=await import(pathToFileURL(req.resolve('vite')).href)
const {chromium}=req('playwright-core')
const server=await createServer({configFile:'config/vite.fixtures.config.ts',server:{host:'127.0.0.1',port:9588,strictPort:true,hmr:false}})
await server.listen()
let browser
try{
 browser=await chromium.launch({channel:'chrome',headless:true})
 const page=await browser.newPage({viewport:{width:1380,height:850}})
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
 page.on('pageerror',e=>console.log('probe error '+e.message.slice(0,120)))
 await page.goto('http://127.0.0.1:9588/fixtures.html?id=status-bar/accounts/Probe:titleSigning&theme=dark')
 const root=page.locator('[data-account-sign-in]').first()
 await root.waitFor({timeout:90000})
 await root.locator('input').first().fill('QA-ONLY')
 for(const width of [375,1152])for(const top of [0,356,86]){
 await root.evaluate((r,{top,width})=>{
 const title=r.closest('.pane-title-bar'),box=r.closest('.xterm-container')
 box.style.width=width+'px';box.style.height=(top===86?150:420)+'px'
 title.style.top=top+'px';title.style.setProperty('--pane-title-top',top+'px')
 box.querySelector('[data-neighbor]')?.remove()
 const n=document.createElement('div');n.className='pane-title-bar';n.dataset.neighbor='true';n.innerText='Notes';n.style.top=(top?0:64)+'px';title.after(n)
 },{width,top})
 await page.waitForTimeout(300)
 const controls=root.locator('input:enabled,button:enabled')
 for(const el of await controls.all()){
 await el.scrollIntoViewIfNeeded({timeout:3000}).catch(()=>{})
 console.log('probe '+width+' '+top+' '+await el.evaluate(e=>{const r=e.getBoundingClientRect();return [e.tagName,e.innerText||e.ariaLabel,e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))].join(' ')}))
 }
 }
}finally{await browser?.close();await server.close()}
