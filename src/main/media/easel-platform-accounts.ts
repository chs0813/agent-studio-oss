import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PluginKvStore } from '../plugins/plugin-storage-store'
import type { PluginAccountHostServices } from '../plugins/plugin-account-method-bindings'
import { EASEL_PLUGIN_KEY } from '../../shared/plugins/plugin-bundled-identity'
import {
  resolveEaselExecutionContext,
  type EaselExecutionContext,
  type EaselExecutionOptions
} from './easel-module-execution'
import {
  easelAccountCatalogueSchema,
  easelAccountRequestSchema,
  easelAccountResultSchema,
  easelAccountObservationSchema,
  type EaselAccountRequest,
  type EaselAccountResult,
  type EaselAccountPlatform
} from '../../shared/media/easel-platform-accounts'
import { easelAccountPageExpression } from './easel-account-page-observation'

type Browser = Pick<
  OrcaRuntimeService,
  | 'browserProfileList'
  | 'browserProfileCreate'
  | 'browserTabList'
  | 'browserTabCreate'
  | 'browserTabSwitch'
  | 'browserEval'
>
const bindingKey = (platform: string): string => `easel.accounts.browserProfile.${platform}`

export function createEaselPlatformAccountHostServices(
  input: EaselExecutionOptions,
  runtime: Browser,
  settings: Pick<PluginKvStore, 'get' | 'set'>
): PluginAccountHostServices {
  const owner = createEaselPlatformAccounts({ ...input, runtime, settings })
  return {
    execute: (pluginId, request, workspaceSelector) => {
      if (pluginId !== EASEL_PLUGIN_KEY) {
        throw new Error('This account entry belongs to Easel')
      }
      return owner.execute(request, workspaceSelector)
    }
  }
}

export function createEaselPlatformAccounts(
  input: EaselExecutionOptions & {
    runtime: Browser
    settings: Pick<PluginKvStore, 'get' | 'set'>
  }
): {
  execute(request: EaselAccountRequest, workspaceSelector?: string): Promise<EaselAccountResult>
} {
  const openings = new Map<string, Promise<EaselAccountResult>>()
  const creatingProfiles = new Map<string, Promise<string>>()
  function boundProfile(platform: string): string | null {
    const value = input.settings.get(bindingKey(platform))
    return typeof value === 'string' && value ? value : null
  }
  function bindProfile(platform: string, id: string | null): void {
    const saved = input.settings.set(bindingKey(platform), id ?? '')
    if (!saved.ok) {
      throw new Error(
        'Browser profile binding could not be saved; choose the existing profile to retry'
      )
    }
  }
  function platformPage(platform: EaselAccountPlatform, url: string): boolean {
    try {
      const parsed = new URL(url)
      return parsed.protocol === 'https:' && platform.allowedOrigins.includes(parsed.hostname)
    } catch {
      return false
    }
  }
  async function execute(
    request: EaselAccountRequest,
    context: EaselExecutionContext
  ): Promise<EaselAccountResult> {
    const worktree = `path:${context.path}`
    const catalogue = easelAccountCatalogueSchema.parse(
      JSON.parse(
        await readFile(join(input.bundleRoot, 'modules/vendor/account-platforms.json'), 'utf8')
      )
    )
    if (request.operation === 'accounts.auth.prepare') {
      return {
        kind: 'account_auth_task',
        platform: 'xiaohongshu',
        capabilityId: 'skill:xhs-auth',
        prompt: `仅${request.intent === 'login' ? '登录小红书' : request.intent === 'logout' ? '退出小红书当前登录（仅调用xhs-auth唯一CLI的delete-cookies），按真实返回报告结果，不随后触发登录检查或二维码' : '检查小红书登录状态'}。通过共享 Tool Center 查找并读取 xhs-auth，按其唯一 CLI 和现有 XHS Bridge 执行，复用当前账号与浏览器会话。不要另建 Easel 浏览器/profile；不要执行原 Easel 登录脚本。若需要短信登录，先请用户明确提供手机号与验证码，不能从历史填入。二维码和登录链接按技能显示在本会话。完成后报告认证结果并停止。不发布、不上传草稿、不评论、不取数，不启动 OpenClaw，不创建新 Agent。`
      }
    }
    const profiles = (await input.runtime.browserProfileList()).profiles
    if (request.operation === 'accounts.list') {
      return {
        kind: 'platform_accounts',
        items: catalogue.platforms.map((platform) => {
          const profileId = boundProfile(platform.platform)
          return {
            platform: platform.platform,
            name: platform.name,
            owner: platform.owner,
            profileId,
            profileAvailable: Boolean(
              profileId && profiles.some((profile) => profile.id === profileId)
            ),
            status: 'not_checked' as const
          }
        }),
        profiles: profiles.map(({ id, label, scope }) => ({ id, label, scope }))
      }
    }
    const platform = catalogue.platforms.find((entry) => entry.platform === request.platform)
    if (!platform || platform.owner !== 'studio_browser') {
      throw new Error('Use the shared XHS authentication task for this platform')
    }
    if (request.operation === 'accounts.browser.bind') {
      if (
        request.profileId !== null &&
        !profiles.some((profile) => profile.id === request.profileId)
      ) {
        throw new Error('Browser profile was not found')
      }
      bindProfile(request.platform, request.profileId)
      return { kind: 'account_binding', platform: request.platform, profileId: request.profileId }
    }
    let profileId = boundProfile(request.platform)
    if (profileId && !profiles.some((profile) => profile.id === profileId)) {
      throw new Error('Bound browser profile was removed; choose an existing profile explicitly')
    }
    if (request.operation === 'accounts.browser.open') {
      if (!profileId) {
        let creating = creatingProfiles.get(platform.platform)
        if (!creating) {
          creating = (async () => {
            const created = await input.runtime.browserProfileCreate({
              label: `Easel · ${platform.name}`,
              scope: 'isolated'
            })
            if (!created.profile) {
              throw new Error('Browser profile could not be created')
            }
            bindProfile(platform.platform, created.profile.id)
            return created.profile.id
          })()
          creatingProfiles.set(platform.platform, creating)
        }
        try {
          profileId = await creating
        } finally {
          creatingProfiles.delete(platform.platform)
        }
      }
      const tabs = (await input.runtime.browserTabList({ worktree })).tabs
      const existing = tabs.find(
        (tab) => tab.profileId === profileId && platformPage(platform, tab.url)
      )
      if (existing) {
        await input.runtime.browserTabSwitch({
          page: existing.browserPageId,
          worktree,
          focus: true
        })
        return {
          kind: 'account_browser',
          platform: request.platform,
          profileId,
          browserPageId: existing.browserPageId,
          reused: true
        }
      }
      if (!platformPage(platform, platform.loginUrl)) {
        throw new Error('Platform login URL is unavailable')
      }
      const created = await input.runtime.browserTabCreate({
        url: platform.loginUrl,
        worktree,
        profileId,
        activate: true,
        waitForRegistration: true
      })
      return {
        kind: 'account_browser',
        platform: request.platform,
        profileId,
        browserPageId: created.browserPageId,
        reused: false
      }
    }
    const empty = {
      kind: 'account_session' as const,
      platform: request.platform,
      status: 'unverifiable' as const,
      name: '',
      avatar: '',
      checkedAt: new Date().toISOString(),
      message:
        '请先打开并完成平台登录，再检查当前会话 · Open the platform login and check its session'
    }
    if (!profileId) {
      return empty
    }
    const tabs = (await input.runtime.browserTabList({ worktree })).tabs
    const page = tabs.find((tab) => tab.profileId === profileId && platformPage(platform, tab.url))
    if (!page || page.loadError || page.certificateFailure) {
      return empty
    }
    try {
      const result = await input.runtime.browserEval({
        page: page.browserPageId,
        worktree,
        expression: easelAccountPageExpression(platform)
      })
      if (!platformPage(platform, result.origin)) {
        return empty
      }
      const observation = easelAccountObservationSchema.parse(JSON.parse(result.result))
      return {
        ...empty,
        ...observation,
        message:
          observation.status === 'logged_in'
            ? '当前浏览器会话已登录 · Current browser session is signed in'
            : observation.status === 'logged_out'
              ? '当前浏览器会话未登录 · Current browser session is signed out'
              : '登录状态无法确认，请检查平台页面 · Session could not be verified'
      }
    } catch {
      return {
        ...empty,
        message: '会话检查暂不可用，请检查平台页面或连接 · Session check unavailable'
      }
    }
  }
  return {
    execute: async (request, workspaceSelector) => {
      request = easelAccountRequestSchema.parse(request)
      const context = await resolveEaselExecutionContext(input, workspaceSelector)
      if (request.operation !== 'accounts.browser.open') {
        return easelAccountResultSchema.parse(await execute(request, context))
      }
      const key = `${context.executionHostId}:${context.path}:${request.platform}`
      const pending = openings.get(key)
      if (pending) {
        return pending
      }
      const operation = execute(request, context).then((value) =>
        easelAccountResultSchema.parse(value)
      )
      openings.set(key, operation)
      try {
        return await operation
      } finally {
        openings.delete(key)
      }
    }
  }
}
