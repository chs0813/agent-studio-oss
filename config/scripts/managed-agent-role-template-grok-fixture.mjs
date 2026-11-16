import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function prepareRoleTemplateGrokFixture(isolatedHome, existing = false) {
  if (!isolatedHome.includes('agent-studio-') || isolatedHome === homedir()) {
    throw new Error('Require the acceptance home boundary')
  }
  const sourcePath = join(homedir(), '.grok', 'config.toml')
  const parser = globalThis.Bun?.TOML?.parse
  if (!parser) {
    throw new Error('This acceptance fixture requires the existing Bun TOML parser')
  }
  const source = parser(readFileSync(sourcePath, 'utf8'))
  const model = source.model?.['agent-gateway-auto']
  if (
    !['agent-gateway/auto', 'agent-gateway-auto'].includes(model?.model) ||
    model.base_url !== 'http://127.0.0.1:18788/v1' ||
    model.api_backend !== 'chat_completions' ||
    model.env_key !== 'AGENT_GATEWAY_CLIENT_TOKEN' ||
    model.extra_headers?.['x-gateway-caller'] !== 'grok'
  ) {
    throw new Error('Will not replace an unknown Grok Auto route')
  }
  const binary = join(homedir(), '.grok', 'bin', 'grok')
  if (!existsSync(binary)) {
    throw new Error('Existing native Grok binary missing')
  }
  const target = join(isolatedHome, '.grok')
  const configPath = join(target, 'config.toml')
  if (!existing) {
    mkdirSync(target, { recursive: true, mode: 0o700 })
  }
  const config = [
    '[cli]',
    'auto_update = false',
    '[models]',
    'default = "agent-gateway-auto"',
    '[memory]',
    'enabled = false',
    '[permission]',
    'allow = []',
    '[model.agent-gateway-auto]'
  ]
  for (const key of [
    'model',
    'base_url',
    'name',
    'description',
    'api_backend',
    'env_key',
    'context_window',
    'stream_tool_calls'
  ]) {
    const value = model[key]
    if (!['string', 'number', 'boolean'].includes(typeof value)) {
      throw new Error(`Unsupported model configuration field: ${key}`)
    }
    config.push(`${key} = ${JSON.stringify(value)}`)
  }
  config.push('[model.agent-gateway-auto.extra_headers]', 'x-gateway-caller = "grok"', '')
  if (existing) {
    const saved = parser(readFileSync(configPath, 'utf8'))
    const expected = parser(config.join('\n'))
    const savedModel = saved.model?.['agent-gateway-auto']
    if (
      saved.models?.default !== 'agent-gateway-auto' ||
      saved.memory?.enabled !== false ||
      Object.entries(expected.model['agent-gateway-auto']).some(
        ([key, value]) => JSON.stringify(savedModel?.[key]) !== JSON.stringify(value)
      )
    ) {
      throw new Error('Existing isolated Grok route differs; do not rewrite it for recovery')
    }
  } else {
    writeFileSync(configPath, config.join('\n'), { flag: 'wx', mode: 0o600 })
  }
  return {
    model: 'agent-gateway-auto',
    env: {
      GROK_BINARY: binary,
      GROK_NATIVE_CONFIG: configPath,
      GROK_RUNTIME_HOME: join(isolatedHome, 'grok-runtime-home'),
      GROK_MEMORY: '0'
    },
    cleanup: () => {}
  }
}
