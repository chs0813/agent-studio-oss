import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function prepareRoleTemplateHermesFixture(isolatedHome, existing = false) {
  if (!isolatedHome.includes('agent-studio-') || isolatedHome === homedir()) {
    throw new Error('Require the acceptance home boundary')
  }
  const source = join(homedir(), '.hermes', 'profiles', 'muse')
  const command = join(homedir(), '.hermes', 'hermes-agent', '.hermes', 'bin', 'hermes')
  const config = readFileSync(join(source, 'config.yaml'), 'utf8')
  if (
    !/^  default: agent-gateway-auto$/m.test(config) ||
    !/^  provider: agent-gateway$/m.test(config) ||
    !existsSync(command)
  ) {
    throw new Error('Existing Hermes Muse Auto route or native command is unavailable')
  }
  const target = join(isolatedHome, '.hermes')
  const credentialPath = join(target, '.env')
  if (!existing) {
    mkdirSync(target, { recursive: true, mode: 0o700 })
    for (const name of ['installs', 'tools']) {
      const installed = join(homedir(), '.hermes', name)
      if (!existsSync(installed)) {
        throw new Error('Existing Hermes dependency runtime is unavailable')
      }
      symlinkSync(installed, join(target, name), 'dir')
    }
    for (const name of ['config.yaml', 'SOUL.md', '.env']) {
      if (existsSync(join(target, name))) {
        throw new Error('Refuse to replace acceptance native files')
      }
      if (existsSync(join(source, name))) {
        copyFileSync(join(source, name), join(target, name))
        chmodSync(join(target, name), 0o600)
      }
    }
  } else {
    const saved = readFileSync(join(target, 'config.yaml'), 'utf8')
    if (
      !/^  default: agent-gateway-auto$/m.test(saved) ||
      !/^  provider: agent-gateway$/m.test(saved)
    ) {
      throw new Error('Existing isolated Hermes route differs; do not rewrite for recovery')
    }
  }
  return {
    model: 'agent-gateway-auto',
    env: {
      HERMES_HOME: target,
      HERMES_STUDIO_HERMES_COMMAND: command,
      HERMES_DISABLE_LAZY_INSTALLS: '1'
    },
    cleanup: () => {
      if (existsSync(credentialPath)) {
        unlinkSync(credentialPath)
      }
    }
  }
}
