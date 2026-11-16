import { createHash } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { imageOperationRequestSchema } from '../../shared/media/image-operations'
import { createEaselImageOperations } from './easel-image-operations'
import type { EaselExecutionOptions } from './easel-module-execution'

it.runIf(process.env.ORCA_EASEL_PHOTO_COLLAGE_SMOKE === '1')(
  'exports real original photo layout pixels through the public owner and reopens them',
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-photo-public-')))
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    try {
      const made = await runProcess({
        program: python,
        args: [
          '-c',
          'from PIL import Image; import pathlib,sys; p=pathlib.Path(sys.argv[1]); [Image.new("RGB",(60,90),color).save(p/(str(i)+".png")) for i,color in enumerate(["red","blue","lime"])]',
          workspace
        ],
        timeoutMs: 30_000
      })
      expect(made.code, made.stderr).toBe(0)
      const options: EaselExecutionOptions = {
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
        python
      }
      const request = imageOperationRequestSchema.parse({
        operation: 'photo-collage',
        layout: '3',
        inputPaths: ['0.png', '1.png', '2.png'],
        outputPath: 'outputs/collage.png',
        width: 120,
        height: 160,
        gap: 4
      })
      const result = await createEaselImageOperations(options)(request, 'path:photo-fixture')
      const output = await readFile(join(workspace, result.path))
      expect(result).toMatchObject({
        width: 120,
        height: 160,
        format: 'PNG',
        generated: true,
        sha256: `sha256:${createHash('sha256').update(output).digest('hex')}`
      })
      const original = await readFile(
        resolve(
          'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/xhs-note-creator/scripts/collage_3x4.py'
        )
      )
      expect(result.moduleHash).toBe(createHash('sha256').update(original).digest('hex'))
      const restored = await createEaselImageOperations(options)(
        imageOperationRequestSchema.parse({
          operation: 'info',
          inputPath: result.path
        }),
        'path:photo-fixture'
      )
      expect(restored.sha256).toBe(result.sha256)
      await expect(
        createEaselImageOperations(options)(request, 'path:photo-fixture')
      ).rejects.toThrow()
      expect(await readFile(join(workspace, result.path))).toEqual(output)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  },
  60_000
)
