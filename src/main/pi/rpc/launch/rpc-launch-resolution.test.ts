import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolvePiRpcCommandAsync, resolvePiRpcInvocation } from './rpc-launch-resolution'

const tempDirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-pi-resolution-'))
  tempDirs.push(dir)
  return dir
}

function writePi(dir: string): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'pi')
  writeFileSync(file, '#!/bin/sh\n')
  chmodSync(file, 0o755)
  return file
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Pi launch resolution', () => {
  it.skipIf(process.platform === 'win32')(
    'prefers the user ~/.local/bin/pi over an older first PATH candidate',
    async () => {
      const home = tempDir()
      const oldBin = tempDir()
      const oldPi = writePi(oldBin)
      const homePi = writePi(join(home, '.local', 'bin'))
      const env = {
        HOME: home,
        PATH: `${oldBin}:/usr/bin:/bin`,
        PI_SESSIONS_DIR: join(home, 'sessions')
      }

      expect(oldPi).not.toBe(homePi)
      const command = await resolvePiRpcCommandAsync(env, {})
      expect(command.command).toBe(homePi)

      const invocation = await resolvePiRpcInvocation({
        accountDir: join(home, '.pi', 'agent'),
        resolveEnvironment: async () => env
      })
      expect(invocation.command).toBe(homePi)
    }
  )
})
