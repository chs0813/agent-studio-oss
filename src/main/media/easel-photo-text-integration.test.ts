import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import {
  imageOperationRequestSchema,
  imageOperationResultSchema
} from '../../shared/media/image-operations'
import { createEaselImageOperations } from './easel-image-operations'
import { createEaselContentOperations } from './easel-content-operations'
import { EaselNativeExportTools } from './easel-native-export-tools'
import { fixture } from './easel-native-export-tools.fixture'
import type { EaselExecutionOptions } from './easel-module-execution'

it.runIf(process.env.ORCA_EASEL_PHOTO_TEXT_SMOKE === '1')(
  'renders three actual native photo cards and restores their complete note through a new owner',
  async () => {
    const f = fixture()
    const python = process.env.ORCA_MEDIA_PYTHON ?? 'python3'
    const setup = await runProcess({
      program: python,
      args: [
        '-B',
        '-c',
        [
          'import json,runpy,sys; from pathlib import Path; from PIL import Image',
          'root=Path(sys.argv[2]); meta=runpy.run_path(sys.argv[1])["inputs"](root)',
          'Image.new("RGB",(301,400),"#657e8c").save(root/"source.png")',
          'meta["materials"]=[{"id":"m001","kind":"image","path":"source.png","caption":"Synthetic fixture"}]',
          '[(card.update(synthesis_strategy="text_on_photo",material_refs=["m001"])) for card in meta["cards"]]',
          '(root/"meta.json").write_text(json.dumps(meta,ensure_ascii=False))'
        ].join(';'),
        resolve('config/scripts/easel-xhs-note-smoke.py'),
        f.root
      ],
      timeoutMs: 10_000
    })
    expect(setup.code, setup.stderr).toBe(0)
    const source = await readFile(join(f.root, 'source.png'))
    const options: EaselExecutionOptions = {
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python,
      resolveContext: async () => ({ path: f.root, executionHostId: 'local' })
    }
    const imageOwner = createEaselImageOperations(options)
    const factory = new EaselNativeExportTools({
      available: () => true,
      getAgent: () => f.agent,
      resolveContext: options.resolveContext,
      convert: async (request, selector) => ({
        ok: true,
        value: await imageOwner(imageOperationRequestSchema.parse(request), selector)
      })
    })
    try {
      const tools = factory.resolve(f.binding)
      if (!tools) {
        throw new Error('Photo text native tools unavailable')
      }
      const paths: string[] = []
      for (const position of ['top', 'center', 'bottom'] as const) {
        const response = await tools.execute({
          ...f.call,
          tool: 'easel_image_edit',
          arguments: {
            operation: 'photo-text',
            inputPath: 'source.png',
            outputPath: `outputs/${position}.png`,
            text: '核对真实材料',
            size: 32,
            padding: 24,
            position
          }
        })
        expect(response.success, response.text).toBe(true)
        const value = imageOperationResultSchema.parse(JSON.parse(response.text))
        expect(value).toMatchObject({ width: 300, height: 400, format: 'PNG' })
        const bytes = await readFile(join(f.root, value.path))
        expect(value.sha256).toBe(`sha256:${createHash('sha256').update(bytes).digest('hex')}`)
        paths.push(value.path)
      }
      const contentOptions = { ...options, chooseFiles: async () => [], openFile: async () => '' }
      const completed = await createEaselContentOperations(contentOptions).execute({
        operation: 'xhs.run',
        mode: 'bundle',
        metaPath: 'meta.json',
        draftPath: 'draft.md',
        topic: '照片叠字交付',
        cardImagePaths: paths,
        scale: 2
      })
      if (completed.value.kind !== 'xhs_note' || !completed.value.recordPath) {
        throw new Error('Photo note missing')
      }
      expect(completed.value.status).toBe('passed')
      expect(completed.value.audits).toEqual([])
      expect(completed.value.photoChecks?.map((p) => p.semanticReview)).toEqual([
        'unverified',
        'unverified',
        'unverified'
      ])
      const id = completed.value.recordPath.match(/\/([a-f0-9]{32})\.json$/)?.[1]
      if (!id) {
        throw new Error('Photo note record identity missing')
      }
      const reopened = await createEaselContentOperations(contentOptions).execute({
        operation: 'production.get',
        id
      })
      if (reopened.value.kind !== 'production_record') {
        throw new Error('Photo note cold record missing')
      }
      expect(reopened.value.record.value).toEqual(completed.value)
      expect(await readFile(join(f.root, 'source.png'))).toEqual(source)
    } finally {
      factory.dispose()
    }
  },
  120_000
)
