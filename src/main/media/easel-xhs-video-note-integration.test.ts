import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelXhsNoteResultSchema } from '../../shared/media/easel-xhs-note'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { createEaselContentOperations } from './easel-content-operations'
import { EaselNativeExportTools } from './easel-native-export-tools'

describe.runIf(process.env.ORCA_EASEL_XHS_SMOKE === '1')(
  'original video storyboard note actual shared and native consumers',
  () => {
    const python =
      process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
    for (const variant of ['photos', 'html', 'rejected', 'intake']) {
      it(`${variant}: retains original shots and source bytes through the native tool and recreated owner`, async () => {
        const workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-video-note-')))
        try {
          const prepared = await runProcess({
            program: python,
            args: [
              '-B',
              '-c',
              [
                'import runpy,sys,json; from pathlib import Path',
                'helpers=runpy.run_path(sys.argv[1]); root=Path(sys.argv[2]); variant=sys.argv[3]',
                'meta=helpers["inputs"](root,html=True) if variant=="html" else helpers["intake_inputs"](root) if variant=="intake" else helpers["media_inputs"](root)',
                'meta["shots"][0]["index"]=2 if variant=="rejected" else 1',
                '(root/"meta.json").write_text(json.dumps(meta,ensure_ascii=False))'
              ].join(';'),
              resolve('tests/tools/easel-xhs-video-note-smoke.py'),
              workspace,
              variant
            ],
            cwd: workspace,
            timeoutMs: 30_000
          })
          expect(prepared.code, prepared.stderr).toBe(0)
          const metaBefore = await readFile(join(workspace, 'meta.json'))
          const options = {
            bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
            python,
            resolveContext: async () => ({ path: workspace, executionHostId: 'local' as const }),
            chooseFiles: async () => [],
            openFile: async () => ''
          }
          const operations = createEaselContentOperations(options)
          // Protocol fixture using the existing test identity; no actual provider session or Agent creation.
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
              throw new Error('Note exports unavailable')
            }
            const response = await tools.execute({
              binding,
              turnId: 'fixture-turn',
              callId: 'fixture-call',
              tool: 'easel_xhs_note',
              arguments: {
                mode: 'bundle',
                metaPath: 'meta.json',
                draftPath: 'draft.md',
                topic: '原视频分镜',
                ...(variant === 'html'
                  ? { inputPath: 'cards.html', style: 'swiss', scale: 1 }
                  : { cardImagePaths: ['cover.png'] })
              },
              isCurrent: () => true
            })
            expect(response.success, response.text).toBe(true)
            const result = easelXhsNoteResultSchema.parse(JSON.parse(response.text).value)
            expect(result.postFormat).toBe('video')
            expect(result.status).toBe(variant === 'rejected' ? 'rejected' : 'passed')
            expect(await readFile(join(workspace, 'meta.json'))).toEqual(metaBefore)
            const fresh = createEaselContentOperations(options)
            const list = (await fresh.execute({ operation: 'production.list' }, agent.id)).value
            if (list.kind !== 'production_records' || !list.items[0]) {
              throw new Error('Missing note record')
            }
            const restored = (
              await fresh.execute({ operation: 'production.get', id: list.items[0].id }, agent.id)
            ).value
            if (restored.kind !== 'production_record') {
              throw new Error('Missing recovered note')
            }
            expect(restored.record.value).toEqual(result)
            if (variant === 'rejected') {
              expect(result.artifacts).toEqual([])
              expect(result.storyboardCheck).toBeUndefined()
            } else {
              expect(result.storyboardCheck).toEqual({
                shotCount: 6,
                durationSeconds: 18,
                semanticReview: 'unverified'
              })
              const meta = JSON.parse(
                await readFile(join(workspace, result.outputDirectory ?? '', 'meta.json'), 'utf8')
              )
              expect(meta.shots).toEqual(JSON.parse(metaBefore.toString()).shots)
              for (const artifact of result.artifacts) {
                expect(
                  createHash('sha256')
                    .update(await readFile(join(workspace, artifact.path)))
                    .digest('hex')
                ).toBe(artifact.sha256.slice(7))
              }
              for (const [path, sha] of Object.entries(result.inputHashes)) {
                expect(
                  createHash('sha256')
                    .update(await readFile(join(workspace, path)))
                    .digest('hex')
                ).toBe(sha)
              }
              expect(result.audits).toHaveLength(variant === 'html' ? 1 : 0)
              expect(result.artifacts).toHaveLength(
                variant === 'html' ? 4 : variant === 'intake' ? 14 : 8
              )
              if (variant === 'intake') {
                const material = meta.materials.find(
                  (item: { kind: string }) => item.kind === 'video'
                )
                expect(material.frames).toHaveLength(6)
                for (const frame of material.frames) {
                  expect(frame).toMatch(/^reference\//)
                  expect(
                    (await readFile(join(workspace, result.outputDirectory ?? '', frame))).length
                  ).toBeGreaterThan(0)
                }
              }
            }
          } finally {
            factory.dispose()
          }
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      }, 180_000)
    }
  }
)
