import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assertPackagedAppFresh } from './install-agent-studio-freshness.mjs'

function createFixture({ packagedAt, compiledAt }) {
  const root = mkdtempSync(join(tmpdir(), 'agent-studio-install-freshness-'))
  const sourceApp = join(root, 'dist', 'mac-arm64', 'Orca.app')
  const resources = join(sourceApp, 'Contents', 'Resources')
  const outMain = join(root, 'out', 'main')
  const outPreload = join(root, 'out', 'preload')
  const outRenderer = join(root, 'out', 'renderer')
  mkdirSync(resources, { recursive: true })
  mkdirSync(outMain, { recursive: true })
  mkdirSync(outPreload, { recursive: true })
  mkdirSync(outRenderer, { recursive: true })

  const appAsar = join(resources, 'app.asar')
  const compiledOutputs = [
    join(outMain, 'index.js'),
    join(outPreload, 'index.js'),
    join(outRenderer, 'index.html')
  ]
  writeFileSync(appAsar, 'packaged')
  for (const output of compiledOutputs) {
    writeFileSync(output, 'compiled')
    utimesSync(output, compiledAt, compiledAt)
  }
  utimesSync(appAsar, packagedAt, packagedAt)

  return { root, sourceApp }
}

describe('assertPackagedAppFresh', () => {
  it('accepts an app packaged after every current desktop output', () => {
    const fixture = createFixture({
      compiledAt: new Date('2026-08-28T10:00:00Z'),
      packagedAt: new Date('2026-08-28T10:01:00Z')
    })

    expect(() => assertPackagedAppFresh(fixture)).not.toThrow()
  })

  it('rejects a stale app instead of installing an older asar', () => {
    const fixture = createFixture({
      compiledAt: new Date('2026-08-28T10:02:00Z'),
      packagedAt: new Date('2026-08-28T10:01:00Z')
    })

    expect(() => assertPackagedAppFresh(fixture)).toThrow(/构建产物已过期/)
  })
})
