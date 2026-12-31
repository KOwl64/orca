import { join, resolve } from 'node:path'
import * as c from '../desktop-build/bun-aot-compile.mjs'
import { BUN_AOT_TSCONFIG } from '../desktop-build/bun-aot-typed-source.mjs'
const root = resolve(import.meta.dirname, '../../..')
const r = c.runBunAotBuild(
  process.env.ORCAD_BUN_EXECUTABLE,
  {
    entrypoints: [join(import.meta.dirname, 'watch-registry-entry.ts')],
    minify: true,
    conditions: ['orca-source'],
    tsconfig: BUN_AOT_TSCONFIG,
    define: { __ORCA_BUN_AOT__: 'true' },
    externalIfImported: c.BUN_AOT_UNSHIPPED_MODULES,
    compile: {
      outfile: resolve(process.argv[2]),
      aot: true,
      aotAllowCodeFromDisk: true,
      ...(process.platform === 'darwin' ? {} : { trim: true }),
      functionSource: false,
      autoloadDotenv: false,
      autoloadBunfig: false
    }
  },
  root
)
process.exit(r.status ?? 1)
