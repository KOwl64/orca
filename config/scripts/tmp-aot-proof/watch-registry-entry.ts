import { mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  subscribeViaRuntimeWatcherProcess,
  disposeWatcherProcessAndWait
} from '../../../src/main/filesystem/watcher-process/parcel-watcher-process'
import { readWindowsPathRegistry } from '../../../src/main/pty/environment/windows-path-registry-reader'
import { readSystemBootId } from '../../../src/main/system/system-boot'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aot-watch-')))
const seen: string[] = []
const sub = await subscribeViaRuntimeWatcherProcess(
  dir,
  (err, events) => {
    if (err) {
      console.error('watch error', err)
    }
    for (const e of events ?? []) {
      seen.push(`${e.type}:${e.path.slice(dir.length + 1)}`)
    }
  },
  {}
)
const until = async (want: string) => {
  const end = Date.now() + 15000
  while (Date.now() < end) {
    if (seen.some((s) => s.endsWith(want))) {
      return
    }
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error(`no event for ${want}; saw ${seen.join(',')}`)
}
writeFileSync(join(dir, 'a.txt'), 'x')
await until('a.txt')
renameSync(join(dir, 'a.txt'), join(dir, 'b.txt'))
await until('b.txt')
await sub.unsubscribe()
await disposeWatcherProcessAndWait()
rmSync(dir, { recursive: true, force: true })
console.log('WATCH OK', seen.join(','))
if (process.platform === 'win32') {
  const paths = readWindowsPathRegistry()
  if (!paths || paths[0].failed || !paths[0].value) {
    throw new Error(`registry read failed: ${JSON.stringify(paths)}`)
  }
  console.log(
    'REGISTRY OK machine PATH length',
    paths[0].value.length,
    'boot',
    await readSystemBootId()
  )
}
process.exit(0)
