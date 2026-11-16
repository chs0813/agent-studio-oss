import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

const launcherSource = readFileSync(new URL('../../resources/darwin/bin/orca', import.meta.url))

function makeLauncherFixture(t, executableName, { missingExecutable = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-macos-cli-contract-')))
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const contents = join(root, 'Relocated Agent Studio.app', 'Contents')
  const resources = join(contents, 'Resources')
  const executable = join(contents, 'MacOS', executableName)
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(resources, 'bin'), { recursive: true })
  mkdirSync(join(resources, 'app.asar.unpacked', 'out', 'cli'), { recursive: true })
  writeFileSync(
    join(contents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>${executableName}</string></dict></plist>`
  )
  if (!missingExecutable) {
    writeFileSync(executable, '#!/usr/bin/env bash\nprintf "%s\\n" "$0" "$@"\n')
    chmodSync(executable, 0o755)
  }
  const cli = join(resources, 'app.asar.unpacked', 'out', 'cli', 'index.js')
  writeFileSync(cli, '// CLI fixture\n')
  const bundledLauncher = join(resources, 'bin', 'orca')
  writeFileSync(bundledLauncher, launcherSource)
  chmodSync(bundledLauncher, 0o755)
  mkdirSync(join(root, 'links'))
  mkdirSync(join(root, 'bin'))
  symlinkSync(
    '../Relocated Agent Studio.app/Contents/Resources/bin/orca',
    join(root, 'links', 'launcher')
  )
  const launcher = join(root, 'bin', 'orca')
  symlinkSync('../links/launcher', launcher)
  return { launcher, executable, cli }
}

for (const executableName of ['Agent Studio', 'Orca']) {
  test(
    `macOS CLI resolves ${executableName} from bundle metadata through relative symlinks`,
    { skip: process.platform !== 'darwin' },
    (t) => {
      const fixture = makeLauncherFixture(t, executableName)
      const result = spawnSync(fixture.launcher, ['--help', 'argument with spaces'], {
        encoding: 'utf8'
      })
      assert.equal(result.status, 0, result.stderr)
      assert.deepEqual(result.stdout.trimEnd().split('\n'), [
        fixture.executable,
        fixture.cli,
        '--help',
        'argument with spaces'
      ])
    }
  )
}

test(
  'macOS CLI reports a missing bundle executable instead of guessing an old product name',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const fixture = makeLauncherFixture(t, 'Agent Studio', { missingExecutable: true })
    const result = spawnSync(fixture.launcher, ['--help'], { encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Unable to find the application executable/)
    assert.equal(result.stdout, '')
  }
)
