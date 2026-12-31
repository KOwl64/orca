import http from 'node:http'
import tls from 'node:tls'
import fs from 'node:fs'
const [, , port, run] = process.argv
const ctx=tls.createSecureContext({key:fs.readFileSync(run+'/tmp/leaf.key'),cert:fs.readFileSync(run+'/tmp/leaf.crt')})
const usage=http.createServer((req,res)=>{
 const who=/qa-fake-oauth-([abc])$/.exec(req.headers.authorization??'')?.[1]
 if(!who||req.url!=='/api/oauth/usage')return res.writeHead(503).end()
 const win={utilization:10,resets_at:new Date(Date.now()+3600000).toISOString()}
 fs.appendFileSync(run+'/quota',who)
 res.writeHead(200,{'content-type':'application/json',connection:'close'}).end(JSON.stringify({five_hour:win,seven_day:win}))
})
const server=http.createServer((q,s)=>s.writeHead(503).end())
server.on('connect',(q,sock,head)=>{
 sock.on('error',()=>{})
 if(q.url!=='api.anthropic.com:443')return sock.destroy()
 sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
 if(head.length)sock.unshift(head)
 const t=new tls.TLSSocket(sock,{isServer:true,secureContext:ctx})
 t.on('error',()=>sock.destroy())
 usage.emit('connection',t)
})
server.listen(+port,'127.0.0.1')
