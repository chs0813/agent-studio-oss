import { resolve, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelMotionResultSchema } from '../../shared/media/easel-motion'
import { createEaselContentOperations } from './easel-content-operations'
import { EaselNativeExportTools } from './easel-native-export-tools'
import { fixture } from './easel-native-export-tools.fixture'
import type { EaselExecutionOptions } from './easel-module-execution'

it.skipIf(process.env.ORCA_EASEL_MOTION_SMOKE !== '1')(
  'selects Remotion from the same native tool and restores both actual exports',
  async () => {
    const f = fixture()
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    const setup = await runProcess({
      program: python,
      args: [
        '-B',
        '-c',
        'import runpy,sys;from pathlib import Path;runpy.run_path(sys.argv[1])["fixture"](Path(sys.argv[2]))',
        resolve('tests/tools/easel-remotion-smoke.py'),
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
      throw new Error('Motion native tool unavailable')
    }
    try {
      const result = await tools.execute({
        ...f.call,
        tool: 'easel_motion',
        arguments: {
          renderer: 'remotion',
          projectPath: 'react',
          compositionId: 'CardA',
          outputPath: 'outputs/card-a.mp4',
          quality: 'draft'
        }
      })
      expect(result.success, result.text).toBe(true)
      const value = easelMotionResultSchema.parse(JSON.parse(result.text).value)
      expect(value.artifacts).toHaveLength(2)
      expect(value.backend.id).toBe('remotion-motion')
      for (const artifact of value.artifacts) {
        const bytes = await readFile(join(f.root, artifact.path))
        expect(artifact.sha256).toBe(`sha256:${createHash('sha256').update(bytes).digest('hex')}`)
      }
      if (!value.recordPath) {
        throw new Error('Remotion production record unavailable')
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
        throw new Error('Remotion record was not recovered')
      }
      expect(recovered.value.record.value).toEqual(value)
    } finally {
      factory.dispose()
    }
  },
  180_000
)

it.skipIf(process.env.ORCA_EASEL_MOTION_SMOKE !== '1')(
  'renders from the native role tool and recovers through the public production owner',
  async () => {
    const f = fixture()
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    const setup = await runProcess({
      program: python,
      args: [
        '-B',
        '-c',
        'import runpy,sys;from pathlib import Path;runpy.run_path(sys.argv[1])["fixture"](Path(sys.argv[2]))',
        resolve('tests/tools/easel-motion-smoke.py'),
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
      throw new Error('Motion native tools unavailable')
    }
    try {
      const result = await tools.execute({
        ...f.call,
        tool: 'easel_motion',
        arguments: {
          projectPath: 'motion',
          outputPath: 'outputs/native-motion.mp4',
          fps: 15,
          quality: 'draft'
        }
      })
      expect(result.success, result.text).toBe(true)
      const envelope = JSON.parse(result.text)
      const value = easelMotionResultSchema.parse(envelope.value)
      const bytes = await readFile(join(f.root, value.artifacts[0].path))
      expect(value.artifacts[0].sha256).toBe(
        `sha256:${createHash('sha256').update(bytes).digest('hex')}`
      )
      const fresh = createEaselContentOperations({ ...options, chooseFiles: async () => [] })
      const listed = await fresh.execute({ operation: 'production.list' }, f.agent.id)
      if (listed.value.kind !== 'production_records') {
        throw new Error('Motion production listing unavailable')
      }
      const recovered = await fresh.execute(
        { operation: 'production.get', id: listed.value.items[0].id },
        f.agent.id
      )
      if (recovered.value.kind !== 'production_record') {
        throw new Error('Motion production record unavailable')
      }
      expect(recovered.value.record.value).toEqual(value)
      expect(value.backend.id).toBe('hyperframes-motion')
    } finally {
      factory.dispose()
    }
  },
  180_000
)
