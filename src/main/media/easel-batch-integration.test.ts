import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { EaselNativeExportTools } from './easel-native-export-tools'
import { createEaselContentOperations } from './easel-content-operations'

describe.runIf(process.env.ORCA_EASEL_BATCH_SMOKE === '1')(
  'batch real host public consumers',
  () => {
    let workspace = ''
    const python =
      process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
    const options = {
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
      chooseFiles: async () => []
    }
    const operations = createEaselContentOperations(options)
    const input = {
      mode: 'run',
      media: 'image',
      action: 'resize',
      inputDirectory: 'inputs',
      outputDirectory: 'outputs/from-facade',
      parameters: { width: 80 }
    }
    beforeAll(async () => {
      workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-batch-facade-')))
      await mkdir(join(workspace, 'inputs'))
      const setup = await runProcess({
        program: python,
        args: [
          '-B',
          '-c',
          'from PIL import Image; import sys; Image.new("RGB",(160,90),"green").save(sys.argv[1])',
          join(workspace, 'inputs/b.png')
        ],
        cwd: workspace,
        timeoutMs: 10_000
      })
      expect(setup.code).toBe(0)
      await writeFile(join(workspace, 'inputs/a.png'), 'invalid image')
    })
    afterAll(async () => {
      if (workspace) {
        await rm(workspace, { recursive: true, force: true })
      }
    })

    it('validates the actual partial envelope and restores the same saved result through a new owner instance', async () => {
      const before = await readFile(join(workspace, 'inputs/b.png'))
      const result = await operations.execute(
        easelContentWriteSchema.parse({ operation: 'batch.run', ...input })
      )
      if (result.value.kind !== 'batch') {
        throw new Error('Batch result missing')
      }
      expect(result.value).toMatchObject({ status: 'partial', succeeded: 1, failed: 1 })
      expect(await readFile(join(workspace, 'inputs/b.png'))).toEqual(before)
      const restarted = createEaselContentOperations(options)
      const listed = await restarted.execute({ operation: 'production.list' })
      if (listed.value.kind !== 'production_records') {
        throw new Error('History missing')
      }
      const saved = await restarted.execute({
        operation: 'production.get',
        id: listed.value.items[0].id
      })
      if (saved.value.kind !== 'production_record') {
        throw new Error('Record missing')
      }
      expect(saved.value.record.value).toEqual(result.value)
      await expect(
        operations.execute(easelContentWriteSchema.parse({ operation: 'batch.run', ...input }))
      ).rejects.toThrow('already exists')
    }, 60_000)

    it('invokes the same real module through native tool ownership without a second executor', async () => {
      // This is a protocol caller fixture, not an actual provider session or a newly created Agent.
      const agent: ManagedAgentInstance = {
        id: 'installed-codex-ui-seed',
        system: 'codex',
        displayName: 'Fixture',
        workspaceId: 'fixture',
        workspacePath: workspace,
        createdAt: '2026-10-08T00:00:00Z',
        lastOpenedAt: null,
        tabId: null,
        providerSession: { key: 'session_id', id: 'fixture-session' }
      }
      const factory = new EaselNativeExportTools({
        available: () => true,
        getAgent: () => agent,
        resolveContext: options.resolveContext,
        convert: async (request, selector) => ({
          ok: true,
          value: await operations.execute(easelContentWriteSchema.parse(request), selector)
        })
      })
      const binding = {
        agent: 'codex',
        managedAgentId: agent.id,
        sessionId: 'fixture-session',
        cwd: workspace
      } as const
      try {
        const tools = factory.resolve(binding)
        if (!tools) {
          throw new Error('Native exports unavailable')
        }
        const result = await tools.execute({
          binding,
          turnId: 'fixture-turn',
          callId: 'fixture-call',
          tool: 'easel_batch',
          arguments: { ...input, outputDirectory: 'outputs/from-native' },
          isCurrent: () => true
        })
        expect(result.success).toBe(true)
        expect(JSON.parse(result.text).value).toMatchObject({
          kind: 'batch',
          status: 'partial',
          failed: 1,
          succeeded: 1
        })
        expect(
          (await readFile(join(workspace, 'outputs/from-native/b.png'))).length
        ).toBeGreaterThan(0)
      } finally {
        factory.dispose()
      }
    }, 60_000)
  }
)
