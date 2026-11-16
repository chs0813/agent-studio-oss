import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  existsSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runWithOwnedTmp } from './run-with-owned-tmp.mjs'
import {
  findLocalArtifactConsumers,
  retainLocalMacArtifacts,
  runLocalMacArtifactBuild
} from './local-mac-artifact-retention.mjs'

describe('native local macOS artifact lifecycle', () => {
  let root
  let directory
  let options
  const version = (number) => `1.4.203-local.${number}.abcdef123456`
  const zipName = (number) => `Agent Studio-${version(number)}-arm64-mac.zip`
  const stateName = '.agent-studio-local-artifacts.json'

  function packageBuild(number, extra = {}) {
    return runLocalMacArtifactBuild(
      { ...options, ...extra, buildVersion: version(number), now: number },
      () => {
        writeFileSync(join(directory, zipName(number)), `generated zip ${number}`)
        writeFileSync(
          join(directory, `${zipName(number)}.blockmap`),
          `generated blockmap ${number}`
        )
        return 'packaged'
      }
    )
  }

  function readState() {
    return JSON.parse(readFileSync(join(directory, stateName), 'utf8'))
  }

  function updateState(change) {
    const state = readState()
    change(state)
    writeFileSync(join(directory, stateName), JSON.stringify(state))
  }

  beforeEach(() => {
    root = mkdtempSync(join(realpathSync(tmpdir()), 'studio-artifact-retention-'))
    directory = join(root, 'dist')
    mkdirSync(directory)
    options = { root, readVersion: () => null, findConsumers: () => [], log: () => {} }
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('bounds new successful native packages to two recent builds and retains unmanaged legacy ZIPs', () => {
    writeFileSync(join(directory, zipName(0)), 'legacy unique snapshot')
    writeFileSync(join(directory, `${zipName(0)}.blockmap`), 'legacy metadata')
    writeFileSync(join(directory, 'agent-studio-macos-arm64.dmg'), 'retained installer')
    expect(packageBuild(1)).toBe('packaged')
    for (const number of [2, 3, 4, 5]) {
      packageBuild(number)
    }
    expect(readState().builds.map((build) => build.version)).toEqual([version(4), version(5)])
    expect(existsSync(join(directory, zipName(0)))).toBe(true)
    expect(existsSync(join(directory, `${zipName(0)}.blockmap`))).toBe(true)
    expect(existsSync(join(directory, zipName(1)))).toBe(false)
    expect(existsSync(join(directory, `${zipName(1)}.blockmap`))).toBe(false)
    expect(existsSync(join(directory, 'agent-studio-macos-arm64.dmg'))).toBe(true)
    expect(
      readdirSync(directory).some((name) => name.endsWith('.lock') || name.endsWith('.tmp'))
    ).toBe(false)
  })

  it('preserves installed, explicitly pinned rollback, pending delivery and staged app versions', () => {
    for (const number of [1, 2, 3, 4]) {
      packageBuild(number)
    }
    updateState((state) => {
      state.pinnedVersions = [version(3)]
      state.pendingVersions = [version(4)]
    })
    const readVersion = (app) =>
      app.includes('/Applications/')
        ? version(3)
        : app.endsWith('mac-arm64/Agent Studio.app')
          ? version(4)
          : null
    for (const number of [5, 6, 7]) {
      packageBuild(number, { readVersion })
    }
    expect(readState().builds.map((build) => build.version)).toEqual([
      version(3),
      version(4),
      version(6),
      version(7)
    ])
  })

  it('protects the previously installed managed version when the native install completes', () => {
    packageBuild(1, { readVersion: () => version(1) })
    for (const number of [2, 3, 4]) {
      packageBuild(number, { readVersion: () => version(1) })
    }
    retainLocalMacArtifacts({ ...options, readVersion: () => version(4) })
    packageBuild(5, { readVersion: () => version(4) })
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
    expect(readState().previousInstalledVersion).toBe(version(1))
  })

  it('retains manifest references even when they are outside the recent window', () => {
    packageBuild(1)
    writeFileSync(join(directory, 'latest-mac.yml'), `version: ${version(1)}\n`)
    for (const number of [2, 3, 4]) {
      packageBuild(number)
    }
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
  })

  it('preserves an entire ZIP/blockmap group when one member has a real consumer', () => {
    for (const number of [1, 2, 3, 4]) {
      packageBuild(number, {
        findConsumers: (paths) => paths.filter((path) => path.endsWith(`${zipName(1)}.blockmap`))
      })
    }
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
    expect(existsSync(join(directory, `${zipName(1)}.blockmap`))).toBe(true)
  })

  it('registers successful output but skips deletion when consumers cannot be verified', () => {
    packageBuild(1)
    packageBuild(2)
    packageBuild(3, {
      findConsumers: () => {
        throw new Error('process lookup unavailable')
      }
    })
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
    expect(readState().builds).toHaveLength(3)
    expect(retainLocalMacArtifacts(options).removed).toHaveLength(2)
  })

  it('does not register or prune when native packaging fails', () => {
    packageBuild(1)
    packageBuild(2)
    expect(() =>
      runLocalMacArtifactBuild({ ...options, buildVersion: version(3) }, () => {
        writeFileSync(join(directory, zipName(3)), 'incomplete output')
        throw new Error('packaging failed')
      })
    ).toThrow('packaging failed')
    expect(readState().builds).toHaveLength(2)
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
    expect(existsSync(join(directory, zipName(3)))).toBe(true)
  })

  it('does not register incomplete output from a rejected asynchronous producer', async () => {
    packageBuild(1)
    await expect(
      runLocalMacArtifactBuild({ ...options, buildVersion: version(2) }, async () => {
        writeFileSync(join(directory, zipName(2)), 'incomplete asynchronous output')
        throw new Error('cancelled producer')
      })
    ).rejects.toThrow('cancelled producer')
    expect(readState().builds).toHaveLength(1)
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
  })

  it('never adopts an existing unchanged legacy archive under a matching build identity', () => {
    writeFileSync(join(directory, zipName(1)), 'unknown legacy source')
    runLocalMacArtifactBuild({ ...options, buildVersion: version(1) }, () => {})
    expect(readState().builds).toHaveLength(0)
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
  })

  it('retains modified managed output and source directories', () => {
    packageBuild(1)
    writeFileSync(join(directory, zipName(1)), 'changed by another agent after packaging')
    mkdirSync(join(directory, 'source-candidate'))
    writeFileSync(join(directory, 'source-candidate', 'unique.py'), 'unique source')
    packageBuild(2)
    packageBuild(3)
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
    expect(existsSync(join(directory, 'source-candidate', 'unique.py'))).toBe(true)
  })

  it('does not touch external dependency symlinks or a managed artifact replaced with a symlink', () => {
    packageBuild(1)
    const external = join(root, 'external.zip')
    writeFileSync(external, 'external data')
    rmSync(join(directory, zipName(1)))
    symlinkSync(external, join(directory, zipName(1)))
    symlinkSync(root, join(directory, 'node_modules'))
    packageBuild(2)
    packageBuild(3)
    expect(readFileSync(external, 'utf8')).toBe('external data')
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
  })

  it('skips retention if dist is projected to an external directory', () => {
    rmSync(directory, { recursive: true })
    const external = join(root, 'external')
    mkdirSync(external)
    symlinkSync(external, directory)
    expect(retainLocalMacArtifacts(options).skipped).toMatch(/symlink/)
    expect(readdirSync(external)).toEqual([])
  })

  it('rejects state traversal and releases only its own lock', () => {
    packageBuild(1)
    updateState((state) => {
      state.builds[0].files['../unique.zip'] = [1, 2, 3, 4, 5]
    })
    expect(retainLocalMacArtifacts(options).skipped).toMatch(/receipt/)
    expect(existsSync(join(directory, zipName(1)))).toBe(true)
    writeFileSync(join(directory, `${stateName}.lock`), 'other owner')
    expect(retainLocalMacArtifacts(options).skipped).toMatch(/EEXIST/)
    expect(readFileSync(join(directory, `${stateName}.lock`), 'utf8')).toBe('other owner')
  })

  it('does not follow even a broken symlink for the policy file', () => {
    symlinkSync(join(root, 'not-created'), join(directory, stateName))
    expect(retainLocalMacArtifacts(options).skipped).toMatch(/symlink/)
    expect(existsSync(join(root, 'not-created'))).toBe(false)
  })

  it('is consumed by the actual native build and install entrypoints', () => {
    const buildEntry = readFileSync(new URL('./build-mac-local.mjs', import.meta.url), 'utf8')
    const installEntry = readFileSync(
      new URL('./install-agent-studio-local.mjs', import.meta.url),
      'utf8'
    )
    expect(buildEntry).toContain('runLocalMacArtifactBuild(')
    expect(installEntry.indexOf('retainLocalMacArtifacts({')).toBeGreaterThan(
      installEntry.indexOf('renameSync(stagingApp, canonicalApp)')
    )
  })

  it.skipIf(process.platform !== 'darwin')(
    'executes the existing local build entry with a fixture producer and cleans its private temp',
    async () => {
      const binaryDirectory = join(root, 'bin')
      mkdirSync(binaryDirectory)
      writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '1.4.203' }))
      const executable = (name, body) => {
        const path = join(binaryDirectory, name)
        writeFileSync(path, `#!${process.execPath}\n${body}\n`)
        chmodSync(path, 0o700)
      }
      executable('git', "process.stdout.write('abcdef123456\\n')")
      executable(
        'pnpm',
        `
      const fs = require('node:fs')
      const path = require('node:path')
      const name = 'Agent Studio-' + process.env.ORCA_LOCAL_BUILD_VERSION + '-arm64-mac.zip'
      fs.writeFileSync(path.join(process.cwd(), 'dist', name), 'fixture build output')
      fs.writeFileSync(path.join(process.cwd(), 'dist', name + '.blockmap'), 'fixture metadata')
      fs.writeFileSync(path.join(process.env.TMPDIR, 'private-build-output'), 'temporary')
      fs.writeFileSync(path.join(process.cwd(), 'last-build-tmp'), process.env.TMPDIR)
    `
      )
      for (let number = 0; number < 35; number++) {
        writeFileSync(join(directory, zipName(number)), 'legacy unknown owner')
      }
      const entry = fileURLToPath(new URL('./build-mac-local.mjs', import.meta.url))
      for (let number = 0; number < 4; number++) {
        const result = await runWithOwnedTmp(process.execPath, [entry], {
          cwd: root,
          tempParent: root,
          env: { ...process.env, PATH: `${binaryDirectory}:${process.env.PATH}` },
          stdio: 'pipe',
          onSpawn(child) {
            child.stdout.resume()
            child.stderr.resume()
          }
        })
        expect(result.code).toBe(0)
        expect(existsSync(readFileSync(join(root, 'last-build-tmp'), 'utf8'))).toBe(false)
      }
      expect(readState().builds).toHaveLength(2)
      expect(readdirSync(directory).filter((name) => name.endsWith('.zip'))).toHaveLength(37)
    },
    20000
  )
})

describe('consumer proof', () => {
  const path = '/private/dist/Agent Studio-old.zip'

  it('recognizes open handles and deferred command consumers', () => {
    expect(
      findLocalArtifactConsumers([path], (command) =>
        command === 'lsof'
          ? { status: 0, stdout: `n${path}\n`, stderr: '' }
          : { status: 0, stdout: '12 other process', stderr: '' }
      )
    ).toEqual([path])
    expect(
      findLocalArtifactConsumers([path], (command) =>
        command === 'lsof'
          ? { status: 1, stdout: '', stderr: '' }
          : { status: 0, stdout: `12 ditto ${path}`, stderr: '' }
      )
    ).toEqual([path])
  })

  it('fails closed on permission errors, failed process enumeration or empty process output', () => {
    for (const result of [
      { status: 1, stdout: '', stderr: 'permission denied' },
      { status: 2, stdout: '', stderr: '' },
      { status: 0, stdout: '', stderr: '' }
    ]) {
      expect(() =>
        findLocalArtifactConsumers([path], (command) =>
          command === 'ps' ? result : { status: 1, stdout: '', stderr: '' }
        )
      ).toThrow(/Cannot verify/)
    }
    expect(() =>
      findLocalArtifactConsumers([path], () => ({ status: 1, stderr: 'denied', stdout: '' }))
    ).toThrow(/Cannot verify/)
  })
})
