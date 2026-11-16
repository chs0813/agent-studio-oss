import { randomInt, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { expect, it } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NativeCliSessionAdapter } from './native-cli-session'
import { CodexAppServerAdapter } from './codex-app-server'
import { HermesGatewayAdapter } from './hermes-gateway'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'
import { GrokAcpSessionAdapter } from './grok-acp'

function testProvider(provider: string | undefined): {
  adapter: NativeSessionAdapter
  binding: NativeSessionBinding
} {
  const sessionId = process.env.ORCA_REAL_INPUT_SESSION_ID ?? ''
  switch (provider) {
    case undefined:
      throw new Error('Choose a supported ORCA_REAL_INPUT_PROVIDER')
    case 'claude':
      return {
        adapter: new NativeCliSessionAdapter('claude'),
        binding: { agent: 'claude', sessionId, model: 'agent-gateway-auto' }
      }
    case 'codex':
      return {
        adapter: new CodexAppServerAdapter(),
        binding: { agent: 'codex', sessionId, model: 'gpt-6-luna' }
      }
    case 'hermes':
      return {
        adapter: new HermesGatewayAdapter({ profile: 'muse', portTimeoutMs: 60_000 }),
        binding: { agent: 'hermes', sessionId }
      }
    case 'openclaw':
      return {
        adapter: new OpenClawAcpSessionAdapter({ requestTimeoutMs: 120_000 }),
        binding: {
          agent: 'openclaw',
          sessionId: sessionId || 'agent:main:studio-canary-inspect',
          model: 'agentgateway/agent-gateway-auto'
        }
      }
    case 'grok':
      return {
        adapter: new GrokAcpSessionAdapter(),
        binding: { agent: 'grok', sessionId, model: 'agent-gateway-auto' }
      }
    default:
      throw new Error('Choose a supported ORCA_REAL_INPUT_PROVIDER')
  }
}

it.skipIf(!process.env.ORCA_REAL_INPUT_PROVIDER)(
  'consumes an attached file, directory and image through the selected native adapter',
  async () => {
    const cwd = mkdtempSync(
      join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'studio-native-input-')
    )
    const { adapter, binding } = testProvider(process.env.ORCA_REAL_INPUT_PROVIDER)
    const textToken = `FILE_${randomUUID()}`
    const directoryToken = `DIRECTORY_${randomUUID()}`
    const palette = [
      { name: 'RED', rgb: [255, 0, 0] },
      { name: 'GREEN', rgb: [0, 200, 0] },
      { name: 'BLUE', rgb: [0, 0, 255] },
      { name: 'YELLOW', rgb: [255, 255, 0] }
    ]
    const color = palette[randomInt(palette.length)]!
    const png = new PNG({ width: 96, height: 96 })
    for (let offset = 0; offset < png.data.length; offset += 4) {
      png.data.set([...color.rgb, 255], offset)
    }
    const file = join(cwd, 'attachment.txt')
    const directory = join(cwd, 'selected-directory')
    const image = join(cwd, 'color.png')
    mkdirSync(directory)
    writeFileSync(file, textToken)
    writeFileSync(join(directory, 'marker.txt'), directoryToken)
    writeFileSync(image, PNG.sync.write(png))
    const replies: string[] = []
    const unsubscribe = adapter.onEvent((event) => {
      if (event.message?.role === 'assistant') {
        replies.push(
          event.message.blocks
            .flatMap((block) => (block.type === 'text' ? [block.text] : []))
            .join('')
        )
      }
    })
    try {
      binding.cwd = cwd
      if (!binding.sessionId) {
        if (!adapter.createSession) {
          throw new Error('Native session creation is unavailable')
        }
        const created = await adapter.createSession(binding)
        binding.sessionId = created.providerSessionId ?? created.runtimeSessionId
      }
      if (!adapter.sendWithReceipt) {
        throw new Error('Native terminal receipt is unavailable')
      }
      await adapter.sendWithReceipt(
        binding,
        'This is an isolated attachment acceptance test. Copy the exact paths from the Local file and Local directory references below; do not derive paths from the image cache directory. Read only attachment.txt and selected-directory/marker.txt. Inspect the attached image. Reply with the two exact file contents and COLOR=<dominant color in uppercase English>. Do not modify files or read outside the supplied directory. If a read fails, report that failure without trying alternate paths or other tools.',
        {
          beforeSend: () => {},
          attachments: [
            { kind: 'file', path: file, name: 'attachment.txt' },
            { kind: 'directory', path: directory, name: 'selected-directory' },
            { kind: 'image', path: image, mimeType: 'image/png' }
          ]
        }
      )
      const reply = replies.join('\n')
      expect(reply).toContain(textToken)
      expect(reply).toContain(directoryToken)
      expect(reply.toUpperCase()).toContain(`COLOR=${color.name}`)
    } finally {
      unsubscribe()
      await adapter.close()
      rmSync(cwd, { recursive: true })
    }
  },
  180_000
)
