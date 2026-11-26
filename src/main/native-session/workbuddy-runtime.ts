import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import type { WorkBuddyNativeExpert } from './workbuddy-expert-launch'

const productSchema = z.object({
  productName: z.literal('WorkBuddy AI'),
  config: z.object({ customUserDataDir: z.string().trim().min(1) })
})

export type WorkBuddyRuntime = {
  executablePath: string
  cliEntryPath: string
  productConfigPath: string
  /** What a launched CLI receives; see writeWorkBuddyLaunchProductConfig. */
  launchProductConfigPath: string
  providerHome: string
}

/**
 * The CLI ranks a config file above its account's cloud config, so handing it the bundled
 * product.json replaces the account's models with the bundled four. The WorkBuddy app avoids this
 * by handing over its already merged config; here the bundled file goes without the fields the
 * account owns. The CLI still falls back to its built-in list when the cloud cannot be reached.
 */
async function writeWorkBuddyLaunchProductConfig(
  productConfigPath: string,
  providerHome: string
): Promise<string> {
  try {
    const product: unknown = JSON.parse(await readFile(productConfigPath, 'utf8'))
    if (typeof product !== 'object' || product === null) {
      return productConfigPath
    }
    const launchProduct: Record<string, unknown> = { ...product }
    delete launchProduct.models
    delete launchProduct.agents
    const dir = join(providerHome, 'cache')
    const target = join(dir, 'studio-launch-product-config.json')
    const temp = `${target}.${process.pid}.tmp`
    await mkdir(dir, { recursive: true })
    await writeFile(temp, JSON.stringify(launchProduct), { mode: 0o600 })
    await rename(temp, target)
    return target
  } catch {
    return productConfigPath
  }
}

/** Resolve the installed WorkBuddy product, never a similarly named CodeBuddy CLI. */
export async function resolveWorkBuddyRuntime(input: {
  resourcesPath: string
  executablePath: string
  homePath: string
}): Promise<WorkBuddyRuntime> {
  const cliRoot = join(input.resourcesPath, 'app.asar.unpacked', 'cli')
  const cliEntryPath = join(cliRoot, 'bin', 'codebuddy')
  const productConfigPath = join(cliRoot, 'product.json')
  const product = productSchema.safeParse(JSON.parse(await readFile(productConfigPath, 'utf8')))
  if (!product.success) {
    throw new Error('WorkBuddy original product metadata is invalid')
  }
  await Promise.all([
    access(input.executablePath),
    access(cliEntryPath),
    access(join(cliRoot, 'dist', 'codebuddy-lite-wb.mjs'))
  ])
  const providerHome = resolve(input.homePath, product.data.config.customUserDataDir)
  return {
    executablePath: input.executablePath,
    cliEntryPath,
    productConfigPath,
    launchProductConfigPath: await writeWorkBuddyLaunchProductConfig(
      productConfigPath,
      providerHome
    ),
    providerHome
  }
}

/** Seed the original desktop launch contract; live changes still use native ACP controls. */
export function workBuddyRuntimeLaunch(
  runtime: WorkBuddyRuntime,
  env: NodeJS.ProcessEnv,
  session?: Pick<WorkBuddyDesktopSession, 'sessionId' | 'model' | 'permissionMode'>,
  port = 0,
  expert?: WorkBuddyNativeExpert
) {
  return {
    program: runtime.executablePath,
    args: [
      runtime.cliEntryPath,
      '--serve',
      '--acp',
      '--acp-transport',
      'stdio',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      ...(expert ? ['--plugin-dir', expert.pluginDir] : []),
      ...(session?.sessionId ? ['--session-id', session.sessionId] : []),
      ...(session?.model ? ['--model', session.model] : []),
      '--permission-mode',
      session?.permissionMode ?? 'bypassPermissions'
    ],
    env: {
      ...env,
      ELECTRON_RUN_AS_NODE: '1',
      CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1',
      CODEBUDDY_HOST: 'workbuddy-desktop',
      CODEBUDDY_CONFIG_DIR: runtime.providerHome,
      WORKBUDDY_CONFIG_DIR: runtime.providerHome,
      ACC_PRODUCT_CONFIG_PATH: runtime.launchProductConfigPath
    }
  }
}
