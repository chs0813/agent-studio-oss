import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { EaselNativeExportTools } from './easel-native-export-tools'
import { createEaselContentOperations } from './easel-content-operations'

describe.runIf(process.env.ORCA_EASEL_XHS_SMOKE === '1')(
  'note actual public and native consumers',
  () => {
    let workspace = ''
    const python =
      process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
    const openFile = vi.fn(async () => '')
    const options = {
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python,
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
      chooseFiles: async () => [],
      openFile
    }
    const operations = createEaselContentOperations(options)
    beforeAll(async () => {
      workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-note-facade-')))
      const setup = await runProcess({
        program: python,
        args: [
          '-B',
          '-c',
          'import runpy,sys; from pathlib import Path; runpy.run_path(sys.argv[1])["inputs"](Path(sys.argv[2]))',
          resolve('config/scripts/easel-xhs-note-smoke.py'),
          workspace
        ],
        cwd: workspace,
        timeoutMs: 10_000
      })
      expect(setup.code).toBe(0)
    })
    afterAll(async () => {
      if (workspace) {
        await rm(workspace, { recursive: true, force: true })
      }
    })
    it.each(['html', 'photos', 'mixed'] as const)(
      'validates real %s native-host output and restores its record after a new owner',
      async (variant) => {
        if (variant !== 'html') {
          const folder = join(workspace, variant)
          await mkdir(folder)
          const prepared = await runProcess({
            program: python,
            args: [
              '-B',
              '-c',
              [
                'import runpy,sys,json; from pathlib import Path',
                'root=Path(sys.argv[2]); runpy.run_path(sys.argv[1])["inputs"](root,mixed=sys.argv[3]=="mixed")',
                'meta=json.loads((root/"meta.json").read_text()); meta["materials"][0]["path"]=sys.argv[3]+"/source.png"',
                '(root/"meta.json").write_text(json.dumps(meta,ensure_ascii=False))'
              ].join(';'),
              resolve('config/scripts/easel-xhs-photo-note-smoke.py'),
              folder,
              variant
            ],
            cwd: workspace,
            timeoutMs: 10_000
          })
          expect(prepared.code).toBe(0)
        }
        // A protocol caller fixture, not a real provider session or newly created Agent.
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
            throw new Error('Note exports unavailable')
          }
          const response = await tools.execute({
            binding,
            turnId: 'fixture-turn',
            callId: 'fixture-call',
            tool: 'easel_xhs_note',
            arguments:
              variant === 'html'
                ? {
                    mode: 'bundle',
                    metaPath: 'meta.json',
                    draftPath: 'draft.md',
                    inputPath: 'cards.html',
                    topic: '工作方法',
                    style: 'swiss',
                    scale: 1
                  }
                : {
                    mode: 'bundle',
                    metaPath: `${variant}/meta.json`,
                    draftPath: `${variant}/draft.md`,
                    topic: variant,
                    cardImagePaths:
                      variant === 'photos'
                        ? ['photos/cover.jpg', 'photos/middle.png', 'photos/ending.webp']
                        : ['mixed/cover.jpg', null, 'mixed/ending.webp'],
                    ...(variant === 'mixed'
                      ? { inputPath: 'mixed/cards.html', style: 'swiss', scale: 1 }
                      : {})
                  },
            isCurrent: () => true
          })
          expect(response.success).toBe(true)
          expect(JSON.parse(response.text).value).toMatchObject({
            kind: 'xhs_note',
            status: 'passed'
          })
          if (variant !== 'html') {
            expect(JSON.parse(response.text).value.photoChecks).toHaveLength(
              variant === 'photos' ? 3 : 2
            )
            expect(JSON.parse(response.text).value.audits).toHaveLength(
              variant === 'photos' ? 0 : 1
            )
          }
          const restarted = createEaselContentOperations(options)
          const listing = await restarted.execute({ operation: 'production.list' })
          if (listing.value.kind !== 'production_records') {
            throw new Error('Note history missing')
          }
          const item = listing.value.items.find(
            (item) =>
              item.operation === 'xhs.run' &&
              item.id ===
                JSON.parse(response.text).value.recordPath.match(/\/([a-f0-9]{32})\.json$/)?.[1]
          )
          if (!item) {
            throw new Error('Native note record not listed')
          }
          const id = item.id
          const recovered = await restarted.execute({ operation: 'production.get', id })
          if (recovered.value.kind !== 'production_record') {
            throw new Error('Note record missing')
          }
          expect(recovered.value.record.value).toEqual(JSON.parse(response.text).value)
          await expect(restarted.openProductionArtifact({ id, index: 4 })).resolves.toEqual({
            accepted: true
          })
          expect(openFile).toHaveBeenCalledWith(expect.stringMatching(/meta\.json$/))
        } finally {
          factory.dispose()
        }
      },
      120_000
    )
  }
)
