# Local stand-in for Google. Identity is taken from the code or token: cd-NAME -> at-NAME / rt-NAME.
import os,base64,gzip,http.server,json,socketserver,ssl,sys,time,threading,urllib.parse as U
LOG,PORT=sys.argv[1],int(sys.argv[2])
ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain('/scripts/leaf.pem','/scripts/leaf.key'); lock=threading.Lock()
b=lambda o:base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b'=').decode()
ids={'desk':'3000','one':'3001','two':'3002','three':'3003'}
def idt(n,aud): return b({'alg':'RS256','typ':'JWT'})+'.'+b({'iss':'https://accounts.google.com','sub':ids.get(n,'3999'),'email':n+'@example.invalid','email_verified':True,'aud':aud,'iat':int(time.time()),'exp':4102444800})+'.c2ln'
def ev(**k):
    with lock: open(LOG,'a').write(json.dumps(k)+'\n')
class H(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'; host=''
    def log_message(s,*a): pass
    def do_CONNECT(s):
        s.send_response(200); s.end_headers()
        try: c=ctx.wrap_socket(s.connection,server_side=True)
        except Exception as e: ev(t=time.time(),host=s.path,tls=str(e)[:80]); s.close_connection=True; return
        s.host=s.path; s.connection=c; s.rfile=c.makefile('rb'); s.wfile=c.makefile('wb'); s.close_connection=False
    def go(s):
        n=int(s.headers.get('content-length') or 0); raw=s.rfile.read(n) if n else b''
        if s.headers.get('content-encoding')=='gzip' and raw:
            try: raw=gzip.decompress(raw)
            except Exception: pass
        body=raw.decode('utf8','replace'); a=(s.headers.get('authorization') or '').replace('Bearer ',''); who=a.split('-')[1] if a.startswith('at-') else ''
        p=s.path; r={}; code=200; note=''
        if p.startswith('/token'):
            f={k:v[0] for k,v in U.parse_qs(body).items()}; g=f.get('grant_type'); nm=(f.get('code') or f.get('refresh_token') or '').split('-')[1:2]; nm=nm[0] if nm else ''
            note=f'{g} {nm}'; r={'access_token':'at-'+nm+'-'+str(int(time.time()*1000)),'expires_in':3599,'token_type':'Bearer','scope':'openid email https://www.googleapis.com/auth/cloud-platform','id_token':idt(nm,f.get('client_id','x'))}
            if g=='authorization_code': r['refresh_token']='rt-'+nm
        elif 'userinfo' in p: r={'id':ids.get(who,'3999'),'sub':ids.get(who,'3999'),'email':who+'@example.invalid','name':who,'verified_email':True,'email_verified':True}
        elif 'loadCodeAssist' in p: r={'currentTier':{'id':'free-tier','name':'Free','description':'Free'},'cloudaicompanionProject':'fake-project-1','g1Tier':'g1-pro-tier','paidTier':{'id':'g1-pro-tier','name':'Google AI Pro','description':'Google AI Pro'},'allowedTiers':[{'id':'free-tier','isDefault':True}]}
        elif 'etchLicenses' in p: r={'licenses':[{'userTier':'free-tier','tierDisplayName':'Free'}]} if 'business' not in s.host else {}
        elif 'onboardUser' in p: r={'name':'op','done':True,'response':{'@type':'type.googleapis.com/google.internal.cloud.code.v1internal.OnboardUserResponse','cloudaicompanionProject':{'id':'fake-project-1'}}}
        elif 'retrieveUserQuotaSummary' in p: r={'groups':[{'displayName':'Test','buckets':[{'bucketId':'t','displayName':'Test','window':'5h','remainingFraction':0.8,'resetTime':'2027-01-01T00:00:00Z'}]}]}
        elif 'fetchAvailableModels' in p:
            m='gemini-2.5-pro'; r={'defaultAgentModelId':m,'models':{m:{'model':'MODEL_GOOGLE_GEMINI_2_5_PRO','displayName':'Test Model','recommended':True,'maxTokens':32768,'maxOutputTokens':8192}},'agentModelSorts':[{'displayName':'Test','groups':[{'displayName':'Test','modelIds':[m]}]}]}
        elif 'generatecontent' in p.lower(): r={'response':{'candidates':[{'content':{'role':'model','parts':[{'text':'Hello'}]},'finishReason':'STOP'}]}}
        if who in ('one','two') and os.path.exists('/home/qa/limit-'+who):
            if 'streamgeneratecontent' in p.lower():
                code=429
                r={'error':{'code':429,'status':'RESOURCE_EXHAUSTED','message':'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 1h.','details':[{'@type':'type.googleapis.com/google.rpc.ErrorInfo','reason':'QUOTA_EXHAUSTED','domain':'cloudcode-pa.googleapis.com','metadata':{'quotaResetDelay':'3600s','quotaResetTimeStamp':'2027-01-01T00:00:00Z','model':'gemini-2.5-pro'}},{'@type':'type.googleapis.com/google.rpc.RetryInfo','retryDelay':'3600s'}]}}
            if 'retrieveUserQuotaSummary' in p:
                r['groups'][0]['buckets'][0]['remainingFraction']=0
        ev(t=time.time(),host=s.host or s.headers.get('Host'),method=s.command,path=p.split('?')[0][:100],who=who,note=note,mail=body.count('waiting-mail-mark'))
        o=json.dumps(r).encode()
        if code==200 and 'streamgeneratecontent' in p.lower(): o=b'data: '+o+b'\n\n'
        s.send_response(code); s.send_header('Content-Type','application/json'); s.send_header('Content-Length',str(len(o))); s.end_headers(); s.wfile.write(o); s.wfile.flush()
    do_GET=do_POST=do_PUT=do_HEAD=do_DELETE=do_PATCH=go
class S(socketserver.ThreadingMixIn,http.server.HTTPServer): daemon_threads=True; allow_reuse_address=True
S(('127.0.0.1',PORT),H).serve_forever()
