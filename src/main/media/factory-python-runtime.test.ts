import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ProcessSpec } from '../../shared/child-process/process-spec'
import { FactoryPythonRuntime } from './factory-python-runtime'

const REMOTION_LOCK =
  'modules/vendor/skills/video-production/vendor/video-pipeline-sdk/deps/remotion'

function bundle(requirements = 'Pillow>=10\n') {
  const root = mkdtempSync(join(tmpdir(), 'factory-bundle-'))
  mkdirSync(join(root, 'modules', 'vendor'), { recursive: true })
  writeFileSync(join(root, 'modules', 'vendor', 'requirements.txt'), requirements)
  mkdirSync(join(root, REMOTION_LOCK), { recursive: true })
  writeFileSync(
    join(root, REMOTION_LOCK, 'package.json'),
    '{"dependencies":{"remotion":"4.0.503"}}'
  )
  writeFileSync(join(root, REMOTION_LOCK, 'package-lock.json'), '{"lockfileVersion":3}')
  return root
}

function createPython(directory: string) {
  mkdirSync(join(directory, 'bin'), { recursive: true })
  writeFileSync(join(directory, 'bin', 'python'), '')
}

function fakeRun(available: (program: string) => boolean, fail?: string) {
  const calls: string[] = []
  const run = async (spec: ProcessSpec) => {
    const call = [spec.program, ...(spec.args ?? [])].join(' ')
    calls.push(call)
    const ok = available(spec.program) && !(fail && call.includes(fail))
    if (ok && spec.program === 'uv' && spec.args?.[0] === 'venv') {
      createPython(spec.args.at(-1) ?? '')
    }
    if (ok && spec.args?.[0] === '-m' && spec.args[1] === 'venv') {
      createPython(spec.args[2] ?? '')
    }
    return {
      code: ok ? 0 : 1,
      signal: null,
      stdout: '',
      stderr: ok ? '' : 'boom',
      timedOut: false
    }
  }
  return { run, calls }
}

describe('factory python runtime', () => {
  it('installs with uv, then serves the managed interpreter', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'factory-user-'))
    const { run, calls } = fakeRun(() => true)
    const runtime = new FactoryPythonRuntime({ userDataPath, bundleRoot: bundle(), run })
    expect(runtime.status().state).toBe('missing')
    expect(runtime.interpreter()).toBeUndefined()
    const status = await runtime.install()
    expect(status.state).toBe('ready')
    expect(runtime.interpreter()).toBe(status.interpreter)
    expect(calls.some((call) => call.startsWith('uv pip install --python'))).toBe(true)
    expect(calls.some((call) => call.endsWith('-m playwright install chromium'))).toBe(true)
    expect(calls.some((call) => call.startsWith('npm ci --ignore-scripts'))).toBe(true)
    // A venv is not relocatable: it must be created at its final path.
    expect(calls).toContain(
      `uv venv --python 3.11 ${join(userDataPath, 'factory-python', status.requirementsHash)}`
    )
    expect(readdirSync(join(userDataPath, 'factory-python'))).toEqual([status.requirementsHash])
    const remotion = join(userDataPath, 'factory-python', status.requirementsHash, 'remotion')
    expect(runtime.remotionRoot()).toBe(remotion)
    expect(existsSync(join(remotion, 'package-lock.json'))).toBe(true)
  })

  it('falls back to a Python 3.10+ venv when uv is absent', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'factory-user-'))
    const { run, calls } = fakeRun((program) => program !== 'uv')
    const runtime = new FactoryPythonRuntime({ userDataPath, bundleRoot: bundle(), run })
    expect((await runtime.install()).state).toBe('ready')
    expect(calls.some((call) => call.startsWith('python3.12 -m venv '))).toBe(true)
    expect(calls.some((call) => call.includes(' -m pip install -r '))).toBe(true)
  })

  it('reports a failed install and leaves no partial environment', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'factory-user-'))
    const { run } = fakeRun(() => true, 'pip install')
    const runtime = new FactoryPythonRuntime({ userDataPath, bundleRoot: bundle(), run })
    const status = await runtime.install()
    expect(status.state).toBe('failed')
    expect(status.detail).toContain('boom')
    expect(runtime.interpreter()).toBeUndefined()
    expect(runtime.remotionRoot()).toBeUndefined()
    expect(readdirSync(join(userDataPath, 'factory-python'))).toEqual([])
  })

  it('keeps an explicit ORCA_MEDIA_PYTHON override and never installs', async () => {
    const { run, calls } = fakeRun(() => true)
    const runtime = new FactoryPythonRuntime({
      userDataPath: mkdtempSync(join(tmpdir(), 'factory-user-')),
      bundleRoot: bundle(),
      override: '/opt/custom/python',
      run
    })
    expect(runtime.interpreter()).toBe('/opt/custom/python')
    expect(runtime.remotionRoot()).toBeUndefined()
    expect((await runtime.install()).state).toBe('override')
    expect(calls).toEqual([])
  })

  it('treats a changed requirements set as a new environment', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'factory-user-'))
    const root = bundle()
    const { run } = fakeRun(() => true)
    const runtime = new FactoryPythonRuntime({ userDataPath, bundleRoot: root, run })
    await runtime.install()
    writeFileSync(join(root, 'modules', 'vendor', 'requirements.txt'), 'Pillow>=11\n')
    expect(runtime.status().state).toBe('missing')
    expect(existsSync(join(userDataPath, 'factory-python'))).toBe(true)
  })

  it('treats a changed Remotion lock as a new environment', async () => {
    const root = bundle()
    const { run } = fakeRun(() => true)
    const runtime = new FactoryPythonRuntime({
      userDataPath: mkdtempSync(join(tmpdir(), 'factory-user-')),
      bundleRoot: root,
      run
    })
    await runtime.install()
    writeFileSync(join(root, REMOTION_LOCK, 'package-lock.json'), '{"lockfileVersion":3,"x":1}')
    expect(runtime.status().state).toBe('missing')
    expect(runtime.remotionRoot()).toBeUndefined()
  })

  it('reinstalls an environment left by the earlier rename-based layout', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'factory-user-'))
    const { run } = fakeRun(() => true)
    const runtime = new FactoryPythonRuntime({ userDataPath, bundleRoot: bundle(), run })
    const { requirementsHash } = await runtime.install()
    const marker = join(userDataPath, 'factory-python', requirementsHash, '.factory-ready')
    writeFileSync(marker, JSON.stringify({ requirementsHash, installer: 'uv' }))
    expect(runtime.status().state).toBe('missing')
    expect((await runtime.install()).state).toBe('ready')
  })

  it('removes environments superseded by a lock change after a successful install', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'factory-user-'))
    const root = bundle()
    const { run } = fakeRun(() => true)
    const runtime = new FactoryPythonRuntime({ userDataPath, bundleRoot: root, run })
    const first = await runtime.install()
    writeFileSync(join(root, 'modules', 'vendor', 'requirements.txt'), 'Pillow>=11\n')
    const second = await runtime.install()
    expect(second.requirementsHash).not.toBe(first.requirementsHash)
    expect(readdirSync(join(userDataPath, 'factory-python'))).toEqual([second.requirementsHash])
  })
})
