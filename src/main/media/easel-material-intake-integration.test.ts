import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelMaterialInventoryResultSchema } from '../../shared/media/easel-material-inventory'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { createEaselContentOperations } from './easel-content-operations'
import { EaselNativeExportTools } from './easel-native-export-tools'

describe.runIf(process.env.ORCA_EASEL_XHS_SMOKE === '1')(
  'material inventory actual common consumers',
  () => {
    it('runs through the native note tool, restores the record and opens the verified inventory/frame artifacts', async () => {
      const workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-material-intake-')))
      const python =
        process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
      try {
        const prepared = await runProcess({
          program: python,
          args: [
            '-B',
            '-c',
            'import runpy,sys; from pathlib import Path; runpy.run_path(sys.argv[1])["inputs"](Path(sys.argv[2]))',
            resolve('tests/tools/easel-material-intake-smoke.py'),
            workspace
          ],
          cwd: workspace,
          timeoutMs: 30_000
        })
        expect(prepared.code, prepared.stderr).toBe(0)
        const openFile = vi.fn(async () => '')
        const options = {
          bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
          python,
          resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
          chooseFiles: async () => [],
          openFile
        }
        const operations = createEaselContentOperations(options)
        // Existing stable test identity in a protocol fixture, not a new managed Agent/provider session.
        const agent: ManagedAgentInstance = {
          id: 'installed-codex-ui-seed',
          system: 'codex',
          displayName: 'Fixture',
          workspaceId: 'fixture',
          workspacePath: workspace,
          createdAt: '2026-10-12T00:00:00Z',
          lastOpenedAt: null,
          tabId: null,
          providerSession: { key: 'session_id', id: 'fixture-session' }
        }
        const binding = {
          agent: 'codex',
          managedAgentId: agent.id,
          sessionId: 'fixture-session',
          cwd: workspace
        } as const
        const factory = new EaselNativeExportTools({
          available: () => true,
          getAgent: () => agent,
          resolveContext: options.resolveContext,
          convert: async (request, selector) => ({
            ok: true,
            value: await operations.execute(easelContentWriteSchema.parse(request), selector)
          })
        })
        try {
          const tools = factory.resolve(binding)
          if (!tools) {
            throw new Error('Material intake tool unavailable')
          }
          const response = await tools.execute({
            binding,
            turnId: 'fixture-turn',
            callId: 'fixture-call',
            tool: 'easel_xhs_note',
            arguments: {
              mode: 'materials',
              materialPaths: ['cover.png', 'source.mp4', 'source.wav', 'source.md'],
              outputDirectory: 'outputs/intake'
            },
            isCurrent: () => true
          })
          expect(response.success, response.text).toBe(true)
          const value = easelMaterialInventoryResultSchema.parse(JSON.parse(response.text).value)
          expect(value.status).toBe('prepared')
          expect(value.materials.map((material) => material.id)).toEqual([
            'm001',
            'm002',
            'm003',
            'm004'
          ])
          expect(value.materials[1].frames).toHaveLength(6)
          expect(value.artifacts).toHaveLength(7)
          for (const [path, sha] of Object.entries(value.inputHashes)) {
            expect(
              createHash('sha256')
                .update(await readFile(join(workspace, path)))
                .digest('hex')
            ).toBe(sha)
          }
          const fresh = createEaselContentOperations(options)
          const list = (await fresh.execute({ operation: 'production.list' }, agent.id)).value
          if (list.kind !== 'production_records' || !list.items[0]) {
            throw new Error('Inventory record missing')
          }
          const id = list.items[0].id
          const recovered = (await fresh.execute({ operation: 'production.get', id }, agent.id))
            .value
          if (recovered.kind !== 'production_record') {
            throw new Error('Inventory cold record missing')
          }
          expect(recovered.record.value).toEqual(value)
          await expect(fresh.openProductionArtifact({ id, index: 0 }, agent.id)).resolves.toEqual({
            accepted: true
          })
          await expect(fresh.openProductionArtifact({ id, index: 1 }, agent.id)).resolves.toEqual({
            accepted: true
          })
          expect(openFile).toHaveBeenCalledWith(expect.stringMatching(/materials\.json$/))
          expect(openFile).toHaveBeenCalledWith(expect.stringMatching(/source_f01\.jpg$/))
        } finally {
          factory.dispose()
        }
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }, 180_000)
  }
)
