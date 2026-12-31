import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { zstdCompressSync, gzipSync, constants } from 'node:zlib'
import { DaemonClient } from '../../../src/main/daemon/transport/client/daemon-client'

const [label, runtime, daemon, watch] = process.argv.slice(2).map((v, i) => (i ? resolve(v) : v))
const win = process.platform === 'win32'
const root = resolve(import.meta.dirname, '../../..')
const host = join(
  root,
  'native/orca-terminal-host/.build',
  `${process.platform}-${process.arch}`,
  `orca-terminal-host${win ? '.exe' : ''}`
)
const hostBin = process.env.PROOF_HOST ?? host
const env = {
  ...process.env,
  ORCA_TERMINAL_HOST_BIN: hostBin,
  ORCA_APP_RESOURCES_PATH: root
}
for (const [n, f] of [
  ['runtime', runtime],
  ['daemon', daemon]
]) {
  const b = readFileSync(f)
  console.log(
    `SIZE ${label} ${process.platform}-${process.arch} ${n} raw=${b.length} gzip=${gzipSync(b).length} zstd19=${zstdCompressSync(b, { params: { [constants.ZSTD_c_compressionLevel]: 19 } }).length}`
  )
}
async function terminal(name, bin) {
  const dir = mkdtempSync(join(tmpdir(), 'aotp-'))
  const socketPath = win ? `\\\\.\\pipe\\aot-proof-${process.pid}-${name}` : join(dir, 'd.sock')
  const tokenPath = join(dir, 'd.token'),
    pidPath = join(dir, 'd.pid')
  const child = spawn(
    bin,
    [
      '--orca-internal-child',
      'daemon-entry',
      '--socket',
      socketPath,
      '--token',
      tokenPath,
      '--pid-record',
      pidPath,
      '--launch-nonce',
      'n1',
      '--entry-path',
      bin,
      '--app-version',
      'proof'
    ],
    {
      cwd: dir,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: { ...env, ORCA_USER_DATA_PATH: dir }
    }
  )
  let err = ''
  child.stderr.on('data', (c) => (err += c))
  const t0 = performance.now()
  try {
    await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error('not ready')), 30000)
      child.on('message', (m) => m?.type === 'ready' && (clearTimeout(t), ok()))
      child.on('exit', (c) => no(new Error(`exit ${c}`)))
    })
    const ready = performance.now() - t0
    const pid = JSON.parse(readFileSync(pidPath, 'utf8'))
    if (!pid.bootId) {
      throw new Error(`pid record has no boot id: ${JSON.stringify(pid)}`)
    }
    const client = new DaemonClient({ socketPath, tokenPath })
    let out = ''
    client.onEvent((e) => {
      if (e?.payload?.data) {
        out += String(e.payload.data)
      }
    })
    await client.ensureConnected()
    await client.request('createOrAttach', {
      sessionId: 's1',
      cols: 80,
      rows: 24,
      cwd: dir,
      env: {},
      ...(win ? {} : { shellOverride: '/bin/sh' })
    })
    await new Promise((r) => setTimeout(r, win ? 4000 : 500))
    client.notify('write', { sessionId: 's1', data: 'echo "ab""cd-$(6*7)$((6*7))"\r' })
    const end = Date.now() + 30000
    while (!/abcd-|ab""cd-42|abcd/.test(out.replace(/echo[^\r\n]*/g, ''))) {
      if (Date.now() > end) {
        throw new Error(`no answer: ${JSON.stringify(out.slice(-600))}`)
      }
      await new Promise((r) => setTimeout(r, 50))
    }
    console.log(
      `TERMINAL OK ${label} ${name} ready=${ready.toFixed(0)}ms bootId=${win ? pid.bootId : 'present'}`
    )
    client.disconnect()
  } catch (e) {
    console.error(`${name} FAILED`, e, err)
    process.exitCode = 1
  } finally {
    child.kill('SIGKILL')
  }
}
await terminal('daemon', daemon)
await terminal('runtime', runtime)
const v = spawnSync(runtime, ['--version'], { encoding: 'utf8' })
console.log('VERSION', v.status, v.stdout.trim())
if (v.status !== 0) {
  process.exitCode = 1
}
if (watch) {
  const w = spawnSync(watch, [], { encoding: 'utf8', env, timeout: 90000 })
  console.log(w.stdout, w.stderr)
  if (w.status !== 0) {
    console.error('watch exit', w.status)
    process.exitCode = 1
  }
}
process.exit(process.exitCode ?? 0)
