import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { unpackReleaseArchive } from './release-checkout-tree.ts'

// A pipe nobody writes to keeps tar waiting, like an unpack that hangs. Windows has no mkfifo.
it.skipIf(process.platform === 'win32')('stops a hung unpack and names the step', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'release-unpack-'))
  try {
    const archive = join(directory, 'never-written.tar')
    execFileSync('mkfifo', [archive])
    await expect(unpackReleaseArchive(directory, archive, directory, 500)).rejects.toThrow(
      'tar -xf timed out after 500ms'
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
