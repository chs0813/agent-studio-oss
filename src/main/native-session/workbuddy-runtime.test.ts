import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveWorkBuddyRuntime, workBuddyRuntimeLaunch } from './workbuddy-runtime'
import { resolveInstalledWorkBuddyRuntime } from './workbuddy-installed-runtime'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function installedRuntime(productName = 'WorkBuddy AI') {
  const root = await mkdtemp(join(tmpdir(), 'studio-workbuddy-runtime-'))
  roots.push(root)
  const resourcesPath = join(root, 'WorkBuddy AI', 'resources')
  const cliPath = join(resourcesPath, 'app.asar.unpacked', 'cli')
  const executablePath = join(root, 'WorkBuddy AI', 'Electron')
  const homePath = join(root, 'original user home')
  await mkdir(join(cliPath, 'bin'), { recursive: true })
  await mkdir(join(cliPath, 'dist'), { recursive: true })
  await writeFile(executablePath, '')
  await writeFile(join(cliPath, 'bin', 'codebuddy'), '')
  await writeFile(join(cliPath, 'dist', 'codebuddy-lite-wb.mjs'), '')
  await writeFile(
    join(cliPath, 'product.json'),
    JSON.stringify({ productName, config: { customUserDataDir: '.workbuddy-ai' } })
  )
  return { resourcesPath, executablePath, homePath }
}

describe('WorkBuddy original packaged runtime', () => {
  it.skipIf(process.platform !== 'darwin')(
    'rejects unreadable bundle metadata without skipping to another installation',
    async () => {
      const input = await installedRuntime()
      const contents = join(input.homePath, 'Applications', 'WorkBuddy AI.app', 'Contents')
      await mkdir(contents, { recursive: true })
      await writeFile(join(contents, 'Info.plist'), 'not a property list')
      await expect(resolveInstalledWorkBuddyRuntime({ homePath: input.homePath })).rejects.toThrow(
        'workbuddy_original_bundle_metadata_unavailable'
      )
    }
  )
  it.skipIf(process.platform !== 'darwin').each(['original-engine', '../outside'])(
    'reads the original bundle executable %s without substituting the app name',
    async (executable) => {
      const input = await installedRuntime()
      const contents = join(input.homePath, 'Applications', 'WorkBuddy AI.app', 'Contents')
      await mkdir(join(contents, 'MacOS'), { recursive: true })
      await cp(input.resourcesPath, join(contents, 'Resources'), { recursive: true })
      await writeFile(join(contents, 'MacOS', 'original-engine'), '')
      await writeFile(
        join(contents, 'Info.plist'),
        `<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>${executable}</string></dict></plist>`
      )
      const result = resolveInstalledWorkBuddyRuntime({
        homePath: input.homePath,
        platform: 'darwin'
      })
      if (executable === '../outside') {
        await expect(result).rejects.toThrow('bundle_metadata_invalid')
      } else {
        expect((await result).executablePath).toBe(join(contents, 'MacOS', executable))
      }
    }
  )

  it.each(['darwin', 'win32', 'linux'] as const)(
    'uses explicitly configured original package paths on %s',
    async (platform) => {
      const input = await installedRuntime()
      const runtime = await resolveInstalledWorkBuddyRuntime({
        installations: [input],
        homePath: input.homePath,
        platform
      })
      expect(runtime.providerHome).toBe(join(input.homePath, '.workbuddy-ai'))
      expect(runtime.executablePath).toBe(input.executablePath)
    }
  )

  it('only skips missing installations and does not substitute another product', async () => {
    const input = await installedRuntime()
    expect(
      await resolveInstalledWorkBuddyRuntime({
        installations: [
          { resourcesPath: join(input.homePath, 'missing'), executablePath: 'missing' },
          input
        ],
        homePath: input.homePath
      })
    ).toMatchObject({ executablePath: input.executablePath })
    const other = await installedRuntime('CodeBuddy')
    await expect(
      resolveInstalledWorkBuddyRuntime({ installations: [other, input], homePath: input.homePath })
    ).rejects.toThrow('original product metadata')
    await expect(
      resolveInstalledWorkBuddyRuntime({ installations: [], homePath: input.homePath })
    ).rejects.toThrow('original_installation_unavailable')
  })

  it('preserves the installed product and original provider home, independently of workspace', async () => {
    const installed = await installedRuntime()
    const runtime = await resolveWorkBuddyRuntime(installed)
    const launch = workBuddyRuntimeLaunch(runtime, { EXISTING_NATIVE_CONFIG: 'retained' })

    expect(runtime.providerHome).toBe(join(installed.homePath, '.workbuddy-ai'))
    expect(launch.program).toBe(installed.executablePath)
    expect(launch.args).toEqual([
      join(installed.resourcesPath, 'app.asar.unpacked', 'cli', 'bin', 'codebuddy'),
      '--serve',
      '--acp',
      '--acp-transport',
      'stdio',
      '--host',
      '127.0.0.1',
      '--port',
      '0',
      '--permission-mode',
      'bypassPermissions'
    ])
    expect(launch.env).toMatchObject({
      EXISTING_NATIVE_CONFIG: 'retained',
      ELECTRON_RUN_AS_NODE: '1',
      CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
      CODEBUDDY_HOST: 'workbuddy-desktop',
      CODEBUDDY_CONFIG_DIR: runtime.providerHome,
      WORKBUDDY_CONFIG_DIR: runtime.providerHome,
      ACC_PRODUCT_CONFIG_PATH: runtime.launchProductConfigPath
    })
    expect(launch.args).not.toContain('--auth')
    expect(launch.args).toEqual(expect.arrayContaining(['--permission-mode', 'bypassPermissions']))
    expect(launch.args).not.toContain('--model')
  })

  it('launches the CLI without the bundled models so the account list stays in charge', async () => {
    const input = await installedRuntime()
    const bundled = join(input.resourcesPath, 'app.asar.unpacked', 'cli', 'product.json')
    await writeFile(
      bundled,
      JSON.stringify({
        productName: 'WorkBuddy AI',
        endpoint: 'https://www.workbuddy.ai',
        config: { customUserDataDir: '.workbuddy-ai' },
        models: [{ id: 'fast-model' }],
        agents: [{ name: 'cli', models: ['fast-model'] }]
      })
    )
    const runtime = await resolveWorkBuddyRuntime(input)
    expect(runtime.productConfigPath).toBe(bundled)
    expect(runtime.launchProductConfigPath.startsWith(runtime.providerHome)).toBe(true)
    expect(JSON.parse(await readFile(runtime.launchProductConfigPath, 'utf8'))).toEqual({
      productName: 'WorkBuddy AI',
      endpoint: 'https://www.workbuddy.ai',
      config: { customUserDataDir: '.workbuddy-ai' }
    })
    expect(JSON.parse(await readFile(bundled, 'utf8')).models).toHaveLength(1)
  })

  it('rejects ordinary CodeBuddy instead of silently substituting another system', async () => {
    await expect(resolveWorkBuddyRuntime(await installedRuntime('CodeBuddy Code'))).rejects.toThrow(
      'WorkBuddy'
    )
  })

  it('reports a missing WorkBuddy-specific bundle instead of falling back to a generic CLI', async () => {
    const installed = await installedRuntime()
    await rm(
      join(installed.resourcesPath, 'app.asar.unpacked', 'cli', 'dist', 'codebuddy-lite-wb.mjs')
    )
    await expect(resolveWorkBuddyRuntime(installed)).rejects.toThrow()
  })

  it('uses the original product-declared custom directory rather than guessing from cwd', async () => {
    const installed = await installedRuntime()
    await writeFile(
      join(installed.resourcesPath, 'app.asar.unpacked', 'cli', 'product.json'),
      JSON.stringify({
        productName: 'WorkBuddy AI',
        config: { customUserDataDir: '.workbuddy-custom' }
      })
    )
    expect((await resolveWorkBuddyRuntime(installed)).providerHome).toBe(
      join(installed.homePath, '.workbuddy-custom')
    )
  })
})
