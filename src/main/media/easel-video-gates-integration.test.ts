import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelVideoGatesResultSchema } from '../../shared/media/easel-video-gates'
import { createEaselContentOperations } from './easel-content-operations'
import { EaselNativeExportTools } from './easel-native-export-tools'
import { fixture } from './easel-native-export-tools.fixture'
import type { EaselExecutionOptions } from './easel-module-execution'

it.skipIf(process.env.ORCA_EASEL_VIDEO_GATES_SMOKE !== '1')(
  'preserves real rejected audio and restores the native check record through a fresh public owner',
  async () => {
    const f = fixture()
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    const setup = await runProcess({
      program: python,
      args: [
        '-B',
        '-c',
        'import runpy,sys;from pathlib import Path;runpy.run_path(sys.argv[1])["fixture"](Path(sys.argv[2]))',
        resolve('tests/tools/easel-video-gates-smoke.py'),
        f.root
      ],
      timeoutMs: 30_000
    })
    expect(setup.code, setup.stderr).toBe(0)
    const options: EaselExecutionOptions = {
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python,
      resolveContext: async () => ({ path: f.root, executionHostId: 'local' })
    }
    const content = createEaselContentOperations({ ...options, chooseFiles: async () => [] })
    const factory = new EaselNativeExportTools({
      available: () => true,
      getAgent: () => f.agent,
      resolveContext: options.resolveContext,
      convert: async (request, selector) => ({
        ok: true,
        value: await content.execute(easelContentWriteSchema.parse(request), selector)
      })
    })
    const tools = factory.resolve(f.binding)
    if (!tools) {
      throw new Error('Video quality native tool unavailable')
    }
    try {
      const result = await tools.execute({
        ...f.call,
        tool: 'easel_video_check',
        arguments: {
          audioPath: 'quiet.wav',
          manifestPath: 'project.json',
          outputPath: 'outputs/native-check.json'
        }
      })
      expect(result.success, result.text).toBe(true)
      const value = easelVideoGatesResultSchema.parse(JSON.parse(result.text).value)
      expect(value.gatesPassed).toBe(false)
      expect(value.checks.map((check) => check.passed)).toEqual([true, false])
      expect(value.backend.sourceHashes).toHaveProperty(
        'skills/video-production/vendor/video-pipeline-sdk/gates/check_audio.py'
      )
      if (!value.recordPath) {
        throw new Error('Quality record missing')
      }
      const fresh = createEaselContentOperations({ ...options, chooseFiles: async () => [] })
      const recovered = await fresh.execute(
        {
          operation: 'production.get',
          id: value.recordPath.split('/').at(-1)?.replace('.json', '') ?? ''
        },
        f.agent.id
      )
      if (recovered.value.kind !== 'production_record') {
        throw new Error('Quality record not recovered')
      }
      expect(recovered.value.record.value).toEqual(value)
      const declaredSetup = await runProcess({
        program: python,
        args: [
          '-B',
          '-c',
          'import runpy,sys;from pathlib import Path;runpy.run_path(sys.argv[1])["fixture"](Path(sys.argv[2]))',
          resolve('tests/tools/easel-video-declaration-gates-smoke.py'),
          f.root
        ],
        timeoutMs: 30_000
      })
      expect(declaredSetup.code, declaredSetup.stderr).toBe(0)
      const declared = await tools.execute({
        ...f.call,
        tool: 'easel_video_check',
        arguments: {
          timelinePath: 'scenes.json',
          layoutPath: 'layout.json',
          duplicationPath: 'scenes.json',
          referencePath: 'reference.json',
          matchPath: 'match.json',
          matchSheet: true,
          transitionPairs: [['before.png', 'after.png']],
          outputPath: 'outputs/declared.json'
        }
      })
      expect(declared.success, declared.text).toBe(true)
      const declaredValue = easelVideoGatesResultSchema.parse(JSON.parse(declared.text).value)
      expect(declaredValue.gatesPassed).toBe(true)
      expect(declaredValue.artifacts).toHaveLength(6)
      expect(declaredValue.backend.sourceHashes).toHaveProperty(
        'skills/video-production/vendor/video-pipeline-sdk/gates/check_match.py'
      )
      if (!declaredValue.recordPath) {
        throw new Error('Declared gate record missing')
      }
      const declaredRecord = await fresh.execute(
        {
          operation: 'production.get',
          id: declaredValue.recordPath.split('/').at(-1)?.replace('.json', '') ?? ''
        },
        f.agent.id
      )
      if (declaredRecord.value.kind !== 'production_record') {
        throw new Error('Declared gate record not recovered')
      }
      expect(declaredRecord.value.record.value).toEqual(declaredValue)
      const syncSetup = await runProcess({
        program: python,
        args: [
          '-B',
          '-c',
          'import runpy,sys;from pathlib import Path;runpy.run_path(sys.argv[1])["fixture"](Path(sys.argv[2]))',
          resolve('tests/tools/easel-video-sync-smoke.py'),
          f.root
        ],
        timeoutMs: 30_000
      })
      expect(syncSetup.code, syncSetup.stderr).toBe(0)
      const syncResult = await tools.execute({
        ...f.call,
        tool: 'easel_video_check',
        arguments: {
          audioSync: {
            referencePath: 'reference.wav',
            testPath: 'late.wav',
            windows: [[0.5, 1.5]]
          },
          outputPath: 'outputs/native-sync.json'
        }
      })
      expect(syncResult.success, syncResult.text).toBe(true)
      const syncValue = easelVideoGatesResultSchema.parse(JSON.parse(syncResult.text).value)
      expect(syncValue.gatesPassed).toBe(false)
      expect(syncValue.checks[0]).toMatchObject({ gate: 'sync', passed: false })
      expect(syncValue.checks[0].report).toContain('+80.0 ms')
      const syncRecord = await fresh.execute(
        {
          operation: 'production.get',
          id: syncValue.recordPath?.split('/').at(-1)?.replace('.json', '') ?? ''
        },
        f.agent.id
      )
      if (syncRecord.value.kind !== 'production_record') {
        throw new Error('Sync gate record not recovered')
      }
      expect(syncRecord.value.record.value).toEqual(syncValue)
    } finally {
      factory.dispose()
    }
  },
  90_000
)
