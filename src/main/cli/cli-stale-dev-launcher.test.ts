import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildUnixDevLauncher } from './cli-dev-launcher'
import { repairStaleDevLaunchers } from './cli-stale-dev-launcher'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true })
  }
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'stale-launcher-'))
  folders.push(root)
  const bin = join(root, 'userData', 'cli', 'bin')
  mkdirSync(bin, { recursive: true })
  const bundled = join(root, 'App', 'bin', 'orca')
  mkdirSync(join(root, 'App', 'bin'), { recursive: true })
  writeFileSync(bundled, '#!/bin/sh\n')
  const liveCli = join(root, 'live', 'out', 'cli', 'index.js')
  mkdirSync(join(root, 'live', 'out', 'cli'), { recursive: true })
  writeFileSync(liveCli, '')
  return { root, bin, bundled, liveCli }
}

describe('repairStaleDevLaunchers', () => {
  it('points a launcher whose dev checkout is gone at the bundled CLI and leaves live ones', async () => {
    const f = fixture()
    const gone = join(f.root, 'deleted-worktree', 'out', 'cli', 'index.js')
    writeFileSync(join(f.bin, 'orca'), buildUnixDevLauncher('/missing/Electron', gone, f.root))
    const live = buildUnixDevLauncher(process.execPath, f.liveCli, f.root)
    writeFileSync(join(f.bin, 'orca-dev'), live)

    const repaired = await repairStaleDevLaunchers({
      platform: 'darwin',
      userDataPath: join(f.root, 'userData'),
      bundledLauncherPath: f.bundled
    })

    expect(repaired).toEqual([join(f.bin, 'orca')])
    expect(readFileSync(join(f.bin, 'orca'), 'utf8')).toContain(`exec '${f.bundled}' "$@"`)
    expect(readFileSync(join(f.bin, 'orca-dev'), 'utf8')).toBe(live)
  })

  it('does nothing without a bundled CLI to point at', async () => {
    const f = fixture()
    expect(
      await repairStaleDevLaunchers({
        platform: 'darwin',
        userDataPath: join(f.root, 'userData'),
        bundledLauncherPath: join(f.root, 'nope')
      })
    ).toEqual([])
  })
})
