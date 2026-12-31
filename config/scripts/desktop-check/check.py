import os,sys,ssl,socket,subprocess as sp,threading,hashlib,json,tempfile,re,itertools,shutil,base64
from pathlib import Path as P
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from concurrent.futures import ThreadPoolExecutor
def failure(kind,error,tb):
    import traceback
    print(kind.__name__,[f.lineno for f in traceback.extract_tb(tb) if f.filename.endswith('check.py')],getattr(error,'returncode',None),getattr(error,'errno',None))
sys.excepthook=failure
mac=sys.platform=='darwin'
win=sys.platform=='win32'
root=P(tempfile.mkdtemp()).resolve()
exe=root/('agy.exe' if win else 'agy')
run=lambda *a,**kw:sp.run(a,capture_output=True,check=True,timeout=60,**kw).stdout
def digest(b):return hashlib.sha256(b).hexdigest() if b is not None else '-'
if not (mac or win):sys.exit()
assert os.getenv('GITHUB_ACTIONS')=='true' and os.getenv('RUNNER_ENVIRONMENT_KIND')=='github-hosted'
cert=root/'cert.pem'
key=root/'key.pem'
run('/opt/homebrew/opt/openssl@3/bin/openssl' if mac else 'openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=fixture.invalid','-addext','subjectAltName=DNS:*.googleapis.com,DNS:*.google.com,DNS:*.googleusercontent.com,DNS:*.google,DNS:*.googleapis.com.cn,DNS:fixture.invalid','-keyout',str(key),'-out',str(cert))
import urllib.request,tarfile
pins=P(__file__).with_name('pins.json')
pin=json.loads(pins.read_text())['mac' if mac else 'win']
payload=root/'payload'
with urllib.request.urlopen(pin['url'],timeout=70) as src,payload.open('wb') as out:shutil.copyfileobj(src,out)
assert hashlib.sha512(payload.read_bytes()).hexdigest()==pin['sha512']
print('verified',pin['version'],pin['sha512'])
if mac:
    with tarfile.open(payload) as tar:
        item=tar.getmember('antigravity')
        assert item.isfile()
        with tar.extractfile(item) as src,exe.open('wb') as out:shutil.copyfileobj(src,out)
    exe.chmod(0o700)
else:shutil.copyfile(shutil.which('curl.exe'),exe)
isolate=[]
def reach():
    client='curl' if mac else exe
    return sp.run([*isolate,client,'--noproxy','*','--connect-timeout','3','-ksI','https://1.1.1.1'],capture_output=True,timeout=7).returncode
assert reach()==0
if mac:
    run('sudo','security','add-trusted-cert','-d','-r','trustRoot','-k','/Library/Keychains/System.keychain',str(cert))
    isolate=['/usr/bin/sandbox-exec','-p','(version 1) (allow default) (deny network-outbound (remote ip "*:*")) (allow network-outbound (remote ip "localhost:*"))']
else:
    run('certutil','-f','-addstore','Root',str(cert))
    print('fixture certificate installed')
    run('netsh','advfirewall','set','allprofiles','state','on')
    run('netsh','advfirewall','firewall','add','rule','name=Fixture','dir=out','action=block','profile=any','program='+str(exe),'enable=yes')

    assert b'Block' in run('netsh','advfirewall','firewall','show','rule','name=Fixture','verbose')
assert reach() in (7,28)
if win:os.replace(payload,exe)
app=P.cwd()
if mac:
    kc=str(root/'fixture.keychain-db')
    pw='fixture-only'
    run('security','create-keychain','-p',pw,kc)
    run('security','set-keychain-settings','-lut','3000',kc)
    run('security','unlock-keychain','-p',pw,kc)
    run('security','list-keychains','-d','user','-s',kc)
    run('security','default-keychain','-d','user','-s',kc)
    assert str(root).encode() in run('security','default-keychain','-d','user')
    for a in ('antigravity-unified','antigravity'):
        assert sp.run(['security','find-generic-password','-s','gemini','-a',a],capture_output=True).returncode==44
else:
    assert b'gemini' not in run('cmdkey','/list').lower()
print('Empty account store and isolation verified',flush=True)
env={k:v for k,v in os.environ.items() if k.upper() in ('SYSTEMROOT','WINDIR','COMSPEC','PATH','USER','LANG','SYSTEMDRIVE','PATHEXT','USERNAME','HOME','USERPROFILE','LOCALAPPDATA','APPDATA','PROGRAMFILES','PROGRAMFILES(X86)')}
env.update(TEMP=str(root),TMP=str(root),TMPDIR=str(root),PATH=str(root)+os.pathsep+env['PATH'],BROWSER='disabled',AGY_CLI_DISABLE_AUTO_UPDATE='true',ORCA_BACKGROUND_LAUNCH='1',HTTPS_PROXY='http://127.0.0.1:9740',HTTP_PROXY='http://127.0.0.1:9740',NO_PROXY='127.0.0.1,localhost',NODE_EXTRA_CA_CERTS=str(cert),SSL_CERT_FILE=str(cert),ORCA_DISABLE_MACOS_LOGIN_SHELL='1',DO_NOT_TRACK='1')
if win:env.update(USERPROFILE=str(root),HOME=str(root),LOCALAPPDATA=str(root/'local'),APPDATA=str(root/'roaming'))
assert pin['version'].encode() in run(*isolate,exe,'--version',env=env,cwd=root)
print('Version verified',flush=True)
proxy=sp.Popen([sys.executable,str(P(__file__).with_name('provider.py').resolve()),'events','9740'],env=env,cwd=root,stdout=sp.DEVNULL,stderr=sp.DEVNULL)
try:
    import time
    time.sleep(1)
    assert proxy.poll() is None
    run(*isolate,'curl' if mac else 'curl.exe','-kfsS','--proxy','http://127.0.0.1:9740','https://fixture.invalid/')
    env['DESKTOP_POLICY']=isolate[-1] if mac else ''
    result=sp.run(['node','config/scripts/desktop-check/run.cjs',root,'9467',os.getenv('CASE','dialogs')],env=env,timeout=1300,stderr=sp.DEVNULL)
    assert result.returncode==0
finally:
    proxy.terminate()
    proxy.wait()
    if mac:run('security','delete-keychain',kc)
