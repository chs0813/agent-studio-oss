import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process'
import type { NativeSessionBinding } from '../../src/shared/native-session-adapter-types'
import type { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import type { N8nWorkflowDraft } from '../../src/main/workflow-n8n/n8n-native-task-workflow'

export async function runCrossSystemEngine(
  directory: string,
  flow: N8nWorkflowDraft,
  token: string,
  bindings: ReadonlyMap<string, NativeSessionBinding>,
  requiredQueue: NativeChatMessageQueue,
  input: { N8N_NODE_PATH: string; N8N_CLI_PATH: string }
) {
  const workflowPath = join(directory, 'workflow-private.json')
  const credentialPath = join(directory, 'credential-private.json')
  writeFileSync(workflowPath, JSON.stringify(flow), { mode: 0o600 })
  writeFileSync(
    credentialPath,
    JSON.stringify([
      {
        id: 'EaselAuto001',
        name: 'Easel acceptance bridge',
        type: 'httpHeaderAuth',
        data: { name: 'Authorization', value: `Bearer ${token}` }
      }
    ]),
    { mode: 0o600 }
  )
  try {
    const engineDirectory = join(directory, 'engine')
    mkdirSync(engineDirectory)
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      N8N_USER_FOLDER: engineDirectory,
      N8N_DIAGNOSTICS_ENABLED: 'false',
      N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
      N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
      N8N_LOG_LEVEL: 'info'
    }
    for (const [index, args] of [
      ['import:credentials', `--input=${credentialPath}`],
      ['import:workflow', `--input=${workflowPath}`],
      ['execute', `--id=${flow.id}`, '--rawOutput']
    ].entries()) {
      const abort = new AbortController()
      const monitor =
        index === 2
          ? setInterval(() => {
              for (const binding of bindings.values()) {
                if (
                  requiredQueue
                    .list({ hostKey: 'local', binding })
                    .items.some((item) =>
                      ['unknown', 'failed', 'interrupted'].includes(item.status)
                    )
                ) {
                  abort.abort()
                }
              }
            }, 1000)
          : undefined
      let result
      try {
        result = await runProcess({
          program: input.N8N_NODE_PATH,
          args: [input.N8N_CLI_PATH, ...args],
          env,
          signal: abort.signal,
          timeoutMs: index === 2 ? null : 60_000,
          maxOutputBytes: 512 * 1024,
          terminationBarrier: true
        })
      } finally {
        if (monitor) {
          clearInterval(monitor)
        }
      }
      writeFileSync(
        join(directory, `engine-${index}.log`),
        (result.stdout + result.stderr).split(token).join('[redacted]'),
        { mode: 0o600 }
      )
      assert.equal(result.code, 0, `Actual original n8n step ${index} failed`)
    }
  } finally {
    unlinkSync(workflowPath)
    unlinkSync(credentialPath)
  }
}

export async function prepareCrossSystemImage(directory: string, python: string) {
  const result = await runProcess({
    program: python,
    args: [
      '-B',
      '-c',
      'from PIL import Image; import sys; Image.new("RGB", (640,480), (210,225,240)).save(sys.argv[1])',
      join(directory, 'input.png')
    ],
    timeoutMs: 30_000
  })
  assert.equal(result.code, 0)
}

export async function inspectCrossSystemCover(directory: string, python: string) {
  const result = await runProcess({
    program: python,
    args: [
      '-B',
      '-c',
      'from PIL import Image; import json,sys; im=Image.open(sys.argv[1]); assert im.width==640 and im.height>480; print(json.dumps({"width":im.width,"height":im.height,"format":im.format}))',
      join(directory, 'cover.png')
    ],
    timeoutMs: 30_000
  })
  assert.equal(result.code, 0)
  return JSON.parse(result.stdout)
}
