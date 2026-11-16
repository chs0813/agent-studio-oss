import { resolve, join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { easelMotionFramesResultSchema } from '../../shared/media/easel-motion-frames'
import { easelVideoGatesResultSchema } from '../../shared/media/easel-video-gates'
import { createEaselContentOperations } from './easel-content-operations'
import { EaselNativeExportTools } from './easel-native-export-tools'
import { parseEaselProductionNativeRequest } from './easel-production-native-request'
import { fixture } from './easel-native-export-tools.fixture'
import type { EaselExecutionOptions } from './easel-module-execution'

it('uses the public exact-frame schema for the native tool and rejects caller identity/runtime settings', () => {
  const input = {
    projectPath: 'react',
    compositionId: 'Exact',
    outputPath: 'outputs/frames.json',
    frames: [0]
  }
  expect(parseEaselProductionNativeRequest('easel_motion_frames', input)).toMatchObject({
    operation: 'motion.frames',
    renderer: 'remotion',
    span: 4
  })
  expect(() =>
    parseEaselProductionNativeRequest('easel_motion_frames', {
      ...input,
      managedAgentId: 'caller-owner'
    })
  ).toThrow()
  expect(() =>
    parseEaselProductionNativeRequest('easel_motion_frames', {
      ...input,
      browser: 'caller-browser'
    })
  ).toThrow()
})

it.skipIf(process.env.ORCA_EASEL_MOTION_FRAMES_SMOKE !== '1')(
  'exports actual cut frames through the existing native owner and cold public facade',
  async () => {
    const f = fixture()
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    const setup = await runProcess({
      program: python,
      args: [
        '-B',
        '-c',
        'import runpy,sys;from pathlib import Path;runpy.run_path(sys.argv[1])["fixture"](Path(sys.argv[2]))',
        resolve('tests/tools/easel-remotion-frames-smoke.py'),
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
    let conversionError = 'native converter was not called'
    const factory = new EaselNativeExportTools({
      available: () => true,
      getAgent: () => f.agent,
      resolveContext: options.resolveContext,
      convert: async (request, selector) => {
        try {
          return {
            ok: true,
            value: await content.execute(easelContentWriteSchema.parse(request), selector)
          }
        } catch (error) {
          conversionError = error instanceof Error ? error.message : String(error)
          throw error
        }
      }
    })
    const tools = factory.resolve(f.binding)
    if (!tools) {
      throw new Error('Native exact-frame tool unavailable')
    }
    try {
      const reply = await tools.execute({
        ...f.call,
        tool: 'easel_motion_frames',
        arguments: {
          projectPath: 'react',
          compositionId: 'Exact',
          frames: [0],
          cuts: [15],
          outputPath: 'outputs/native-frames.json'
        }
      })
      expect(reply.success, `${conversionError}\n${reply.text}`).toBe(true)
      const value = easelMotionFramesResultSchema.parse(JSON.parse(reply.text).value)
      expect(value.audits.renderedFrames).toEqual([0, 11, 19])
      expect(value.audits.composition.fps).toBe(15)
      expect(value.backend.id).toBe('remotion-frames')
      expect(value.artifacts).toHaveLength(4)
      for (const artifact of value.artifacts) {
        expect(artifact.sha256).toBe(
          `sha256:${createHash('sha256')
            .update(await readFile(join(f.root, artifact.path)))
            .digest('hex')}`
        )
      }
      const openFile = vi.fn().mockResolvedValue('')
      const fresh = createEaselContentOperations({
        ...options,
        chooseFiles: async () => [],
        openFile
      })
      const listing = await fresh.execute({ operation: 'production.list' }, f.agent.id)
      if (listing.value.kind !== 'production_records') {
        throw new Error('Production list unavailable')
      }
      expect(listing.value.items[0].operation).toBe('motion.frames')
      const recovered = await fresh.execute(
        { operation: 'production.get', id: listing.value.items[0].id },
        f.agent.id
      )
      if (recovered.value.kind !== 'production_record') {
        throw new Error('Cold record unavailable')
      }
      expect(recovered.value.record.value).toEqual(value)
      await fresh.openProductionArtifact({ id: listing.value.items[0].id, index: 0 }, f.agent.id)
      expect(openFile).toHaveBeenCalledWith(join(f.root, value.artifacts[0].path))
      await expect(
        fresh.openProductionArtifact({ id: listing.value.items[0].id, index: 241 }, f.agent.id)
      ).rejects.toThrow('was not found')
      const checked = await fresh.execute(
        {
          operation: 'videogates.run',
          transitionPairs: value.transitionPairs,
          outputPath: 'outputs/native-cut-check.json'
        },
        f.agent.id
      )
      if (checked.value.kind !== 'video_quality_check') {
        throw new Error('Cut quality report unavailable')
      }
      expect(checked.value.gatesPassed).toBe(true)
      await writeFile(
        join(f.root, 'original-checks.json'),
        JSON.stringify([
          {
            frame: 19,
            name: 'blue source frame',
            type: 'color',
            target: [0, 0, 255],
            dist: 1,
            region: [100, 100, 200, 150],
            min: 5000
          }
        ])
      )
      const configured = await tools.execute({
        ...f.call,
        tool: 'easel_video_check',
        arguments: {
          frameRecordId: listing.value.items[0].id,
          frameChecksPath: 'original-checks.json',
          transitionPairs: value.transitionPairs,
          transitionThreshold: 0.06,
          outputPath: 'outputs/original-checks.json'
        }
      })
      expect(configured.success, `${conversionError}\n${configured.text}`).toBe(true)
      const configuredValue = easelVideoGatesResultSchema.parse(JSON.parse(configured.text).value)
      expect(configuredValue.gatesPassed).toBe(true)
      expect(configuredValue.inputHashes).toHaveProperty('original-checks.json')
    } finally {
      factory.dispose()
    }
  },
  180_000
)
