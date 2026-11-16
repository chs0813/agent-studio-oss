import {
  existsSync,
  readFileSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
  openSync,
  closeSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createConnection } from 'node:net'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { closeValidationSpawnedProcess } from './codex-validation-process-shutdown.mjs'

export async function prepareRoleTemplateOpenClawFixture(isolatedHome, existing = false) {
  if (!isolatedHome.includes('agent-studio-') || isolatedHome === homedir()) {
    throw new Error('Require the acceptance home boundary')
  }
  const root = join(homedir(), '.openclaw')
  const configPath = join(root, 'openclaw.json')
  const config = JSON.parse(readFileSync(configPath, 'utf8'))
  if (config.agents?.defaults?.model?.primary !== 'agentgateway/agent-gateway-auto') {
    throw new Error('Existing OpenClaw Gateway Auto route is unavailable')
  }
  const target = join(isolatedHome, '.openclaw')
  const port = Number(process.env.ORCA_ACCEPTANCE_OPENCLAW_PORT || 19789)
  const targetConfig = join(target, 'openclaw.json')
  if (!existing) {
    if (existsSync(target)) {
      throw new Error('Refuse to replace an acceptance native state root')
    }
    mkdirSync(join(target, 'workspace'), { recursive: true, mode: 0o700 })
    symlinkSync(join(root, 'service-env'), join(target, 'service-env'), 'dir')
    // Reuse the current model route and secret references; no production channels or workspace are copied.
    writeFileSync(
      targetConfig,
      JSON.stringify(
        {
          agents: {
            defaults: {
              model: config.agents.defaults.model,
              models: config.agents.defaults.models,
              workspace: join(target, 'workspace')
            }
          },
          models: config.models,
          secrets: config.secrets,
          gateway: {
            mode: 'local',
            bind: 'loopback',
            port,
            auth: config.gateway.auth,
            remote: { url: `ws://127.0.0.1:${port}` }
          },
          channels: {},
          tools: { profile: 'minimal' }
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
  }
  const env = {
    ...process.env,
    HOME: isolatedHome,
    OPENCLAW_STATE_DIR: target,
    OPENCLAW_CONFIG_PATH: targetConfig,
    OPENCLAW_GATEWAY_PORT: String(port)
  }
  const log = openSync(join(target, 'acceptance-gateway.log'), 'a', 0o600)
  const gateway = spawnProcess({
    program: join(root, 'service-env', 'ai.openclaw.gateway-env-wrapper.sh'),
    args: [
      join(root, 'service-env', 'ai.openclaw.gateway.env'),
      join(root, 'service-env', 'agent-secrets-wrapper.sh'),
      'gateway',
      '--port',
      String(port)
    ],
    cwd: target,
    env,
    stdio: ['ignore', log, log],
    detached: process.platform !== 'win32'
  })
  closeSync(log)
  try {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (gateway.exitCode !== null || gateway.signalCode !== null) {
        throw new Error('Isolated OpenClaw Gateway exited; inspect its local log')
      }
      const ready = await new Promise((resolve) => {
        const socket = createConnection({ host: '127.0.0.1', port })
        socket.setTimeout(500)
        const finish = (value) => {
          socket.destroy()
          resolve(value)
        }
        socket.once('connect', () => finish(true))
        socket.once('error', () => finish(false))
        socket.once('timeout', () => finish(false))
      })
      if (ready) {
        return {
          model: config.agents.defaults.model.primary,
          env: {
            OPENCLAW_STATE_DIR: target,
            OPENCLAW_CONFIG_PATH: targetConfig,
            OPENCLAW_GATEWAY_URL: `ws://127.0.0.1:${port}`
          },
          cleanup: () => closeValidationSpawnedProcess(gateway)
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    throw new Error('Isolated OpenClaw Gateway did not start')
  } catch (error) {
    await closeValidationSpawnedProcess(gateway)
    throw error
  }
}
