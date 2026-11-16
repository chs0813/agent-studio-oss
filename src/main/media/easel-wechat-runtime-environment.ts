export function createEaselWechatRuntimeEnvironment(input: {
  readSetting: (name: string) => string
  readSecret: (name: string) => string
  environment?: NodeJS.ProcessEnv
  placeholder?: RegExp
  loadPlaceholder?: () => Promise<RegExp>
}): (request: unknown) => Promise<Record<string, string>> {
  return async (request) => {
    if (
      !request ||
      typeof request !== 'object' ||
      !('operation' in request) ||
      request.operation !== 'accounts.wechat.check'
    ) {
      return {}
    }
    const placeholder = input.placeholder ?? (await input.loadPlaceholder?.())
    const environment = input.environment ?? process.env
    const resolved: Record<string, string> = {}
    for (const name of ['WECHAT_APP_ID', 'WECHAT_APP_SECRET']) {
      const stored = name === 'WECHAT_APP_SECRET' ? input.readSecret(name) : input.readSetting(name)
      const value = [stored, environment[name] ?? ''].find(
        (candidate) => candidate.trim() && !placeholder?.test(candidate)
      )
      // An empty projection also overrides inherited placeholders in the child environment.
      resolved[name] = value?.trim() ?? ''
    }
    return resolved
  }
}
