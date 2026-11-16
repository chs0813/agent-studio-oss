import { existsSync, mkdirSync, symlinkSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function prepareRoleTemplateClaudeFixture(isolatedHome) {
  if (!isolatedHome.includes('agent-studio-') || isolatedHome === homedir()) {
    throw new Error('Require the acceptance home boundary')
  }
  const candidates = [
    join(homedir(), '.npm-global', 'bin', 'agent-gateway'),
    join(homedir(), '.local', 'bin', 'agent-gateway')
  ]
  const gateway = candidates.find(existsSync)
  if (!gateway) {
    throw new Error('Existing Claude Gateway command missing')
  }
  const bin = join(isolatedHome, '.npm-global', 'bin')
  mkdirSync(bin, { recursive: true, mode: 0o700 })
  const target = join(bin, 'agent-gateway')
  const createdLinks = []
  if (!existsSync(target)) {
    symlinkSync(gateway, target)
    createdLinks.push(target)
  }
  // The installed launcher resolves its existing package through HOME/.agent-gateway/current.
  const runtime = join(homedir(), '.agent-gateway', 'current')
  const isolatedRuntime = join(isolatedHome, '.agent-gateway', 'current')
  if (existsSync(runtime) && !existsSync(isolatedRuntime)) {
    mkdirSync(join(isolatedHome, '.agent-gateway'), { recursive: true, mode: 0o700 })
    symlinkSync(runtime, isolatedRuntime, process.platform === 'win32' ? 'junction' : 'dir')
    createdLinks.push(isolatedRuntime)
  }
  return {
    model: 'agent-gateway-auto',
    env: { CLAUDE_CONFIG_DIR: join(isolatedHome, '.claude') },
    cleanup: () => {
      for (const link of createdLinks.toReversed()) {
        unlinkSync(link)
      }
    }
  }
}
