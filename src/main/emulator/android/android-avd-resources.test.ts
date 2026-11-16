import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProcessSpec } from '../../../shared/child-process/run-process'
import type { NetworkEgressSettings } from '../../../shared/network-egress'
import type { AndroidCommandRunner } from './android-command-runner'
import { setAndroidNetworkEgressSettingsResolver } from './android-network-egress'
import { AndroidAvdResources } from './android-avd-resources'

vi.mock('./android-java-home', () => ({
  androidAvdManagerEnvironment: () => ({ JAVA_HOME: '/fixture/java' })
}))

const image = 'system-images;android-35;google_apis;arm64-v8a'
let root: string
let names: string[]
let adbOutput: string
let runningName: string | null
let settings: NetworkEgressSettings & { httpProxyUrl?: string }
let failCreate: boolean
let partialCreate: boolean
let failDelete: boolean

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'avd-resources-'))
  const path = join(root, ...image.split(';'))
  await mkdir(path, { recursive: true })
  await writeFile(join(path, 'package.xml'), '<localPackage/>')
  await writeFile(join(path, 'system.img'), '')
  names = []
  adbOutput = 'List of devices attached\n'
  runningName = null
  failCreate = partialCreate = failDelete = false
  settings = {
    networkEgresses: [
      { id: 'east', name: 'East', proxyUrl: 'http://user:secret@127.0.0.1:19001' },
      { id: 'west', name: 'West', proxyUrl: 'http://127.0.0.1:19002' }
    ],
    networkEgressBindings: []
  }
  setAndroidNetworkEgressSettingsResolver(
    () => settings,
    (bindings) => {
      settings.networkEgressBindings = bindings
    }
  )
})

afterEach(async () => {
  setAndroidNetworkEgressSettingsResolver(null)
  await rm(root, { recursive: true, force: true })
})

function fixture() {
  const sdk = {
    sdkRoot: root,
    adb: join(root, 'adb'),
    emulator: join(root, 'emulator'),
    avdmanager: join(root, 'avdmanager')
  }
  const runner: AndroidCommandRunner = async (_binary, args) => ({
    code: 0,
    stdout:
      args[0] === '-list-avds'
        ? names.join('\n')
        : args.includes('avd')
          ? `${runningName ?? ''}\nOK\n`
          : adbOutput,
    stderr: ''
  })
  const run = vi.fn(async (spec: ProcessSpec) => {
    const name = spec.args?.[spec.args.indexOf('-n') + 1] ?? ''
    if (spec.args?.[0] === 'create' && (!failCreate || partialCreate)) {
      names.push(name)
    }
    if (spec.args?.[0] === 'delete' && !failDelete) {
      names = names.filter((entry) => entry !== name)
    }
    return {
      code: spec.args?.[0] === 'create' ? Number(failCreate) : Number(failDelete),
      signal: null,
      stdout: '',
      stderr: '',
      timedOut: false
    }
  })
  return { owner: new AndroidAvdResources(() => sdk, runner, run), run }
}

describe('Android AVD resource owner', () => {
  it('creates from an installed image, assigns exclusive exits and returns no credentials', async () => {
    const { owner, run } = fixture()
    await owner.manage({ action: 'create', name: 'phone-one', systemImage: image })
    const catalog = await owner.manage({ action: 'create', name: 'phone-two', systemImage: image })
    expect(settings.networkEgressBindings?.map((binding) => binding.egressId)).toEqual([
      'east',
      'west'
    ])
    expect(catalog.images).toEqual([image])
    expect(catalog.instances.map((instance) => instance.name)).toEqual(['phone-one', 'phone-two'])
    expect(JSON.stringify(catalog)).not.toContain('secret')
    expect(run.mock.calls[0][0]).toMatchObject({
      program: join(root, 'avdmanager'),
      env: { JAVA_HOME: '/fixture/java' },
      args: ['create', 'avd', '-n', 'phone-one', '-k', image],
      input: 'no\n'
    })
    await expect(
      owner.manage({ action: 'create', name: 'phone-three', systemImage: image })
    ).rejects.toThrow('network_egress_exhausted')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid names, missing images and existing instances without overwriting them', async () => {
    names = ['existing']
    const { owner, run } = fixture()
    await expect(
      owner.manage({ action: 'create', name: '../escape', systemImage: image })
    ).rejects.toThrow()
    await expect(
      owner.manage({ action: 'create', name: 'new', systemImage: image.replace('35', '99') })
    ).rejects.toThrow('android_avd_image_missing')
    await expect(
      owner.manage({ action: 'create', name: 'existing', systemImage: image })
    ).rejects.toThrow('android_avd_exists')
    expect(run).not.toHaveBeenCalled()
    expect(settings.networkEgressBindings).toEqual([])
  })

  it('releases failed creation only when the original inventory confirms no instance was created', async () => {
    const { owner } = fixture()
    failCreate = true
    await expect(
      owner.manage({ action: 'create', name: 'none', systemImage: image })
    ).rejects.toThrow('android_avd_create_failed')
    expect(settings.networkEgressBindings).toEqual([])
    partialCreate = true
    await expect(
      owner.manage({ action: 'create', name: 'partial', systemImage: image })
    ).rejects.toThrow('android_avd_create_failed')
    expect(settings.networkEgressBindings).toMatchObject([
      { resourceId: 'partial', egressId: 'east' }
    ])
    const catalog = await owner.manage({ action: 'catalog' })
    expect(catalog.instances).toContainEqual({
      name: 'partial',
      state: 'stopped',
      egressId: 'east'
    })
  })

  it('retains reservations on unverifiable devices or deletion failure and releases only confirmed retirement', async () => {
    const { owner, run } = fixture()
    await owner.manage({ action: 'create', name: 'owned', systemImage: image })
    adbOutput = 'List of devices attached\nemulator-5554\toffline\n'
    await expect(owner.manage({ action: 'retire', name: 'owned' })).rejects.toThrow(
      'android_avd_state_unverifiable'
    )
    expect(run).toHaveBeenCalledTimes(1)
    adbOutput = 'List of devices attached\n'
    failDelete = true
    await expect(owner.manage({ action: 'retire', name: 'owned' })).rejects.toThrow(
      'android_avd_retire_failed'
    )
    expect(settings.networkEgressBindings).toHaveLength(1)
    failDelete = false
    const catalog = await owner.manage({ action: 'retire', name: 'owned' })
    expect(catalog.instances).toEqual([])
    expect(settings.networkEgressBindings).toEqual([])
  })
  it('refuses assignment and retirement while the original ADB owner reports the instance running', async () => {
    const { owner, run } = fixture()
    await owner.manage({ action: 'create', name: 'owned', systemImage: image })
    adbOutput = 'List of devices attached\nemulator-5554\tdevice\n'
    runningName = 'owned'
    expect((await owner.manage({ action: 'catalog' })).instances[0].state).toBe('running')
    await expect(
      owner.manage({ action: 'assign', name: 'owned', egressId: 'west' })
    ).rejects.toThrow('android_avd_running')
    await expect(owner.manage({ action: 'retire', name: 'owned' })).rejects.toThrow(
      'android_avd_running'
    )
    expect(run).toHaveBeenCalledTimes(1)
    expect(settings.networkEgressBindings).toMatchObject([{ egressId: 'east' }])
  })

  it('retires only the local instance and can release it even when the app proxy is unsupported', async () => {
    settings.networkEgressBindings = [
      { kind: 'android_avd', executionHostId: 'ssh:other', resourceId: 'owned', egressId: 'west' }
    ]
    const { owner } = fixture()
    await owner.manage({ action: 'create', name: 'owned', systemImage: image })
    settings.httpProxyUrl = 'socks5://127.0.0.1:9999'
    await owner.manage({ action: 'retire', name: 'owned' })
    expect(settings.networkEgressBindings).toEqual([
      { kind: 'android_avd', executionHostId: 'ssh:other', resourceId: 'owned', egressId: 'west' }
    ])
  })

  it('does not fall back to the app route when every configured exit is unsupported', async () => {
    settings.networkEgresses = [{ id: 'socks', name: 'Socks', proxyUrl: 'socks5://127.0.0.1:9999' }]
    const { owner, run } = fixture()
    await expect(
      owner.manage({ action: 'create', name: 'owned', systemImage: image })
    ).rejects.toThrow('network_egress_exhausted')
    expect(run).not.toHaveBeenCalled()
    expect(settings.networkEgressBindings).toEqual([])
  })
})
