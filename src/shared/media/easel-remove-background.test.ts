import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { easelContentWriteSchema, easelContentReadSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'
import { easelRemoveBackgroundWriteSchema } from './easel-remove-background'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

describe('shared original image segmentation contract', () => {
  it('preserves original segmentation fields through the shared facade', () => {
    const request = {
      operation: 'image.remove-bg',
      mode: 'remove',
      inputPath: 'product.jpg',
      outputPath: 'outputs/cut.png',
      model: 'u2netp',
      background: { kind: 'transparent' }
    }
    expect(easelContentWriteSchema.parse(request)).toEqual(request)
    expect(easelContentReadSchema.parse({ operation: 'production.list' }).operation).toBe(
      'production.list'
    )
  })
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
    'rejects caller identity overrides for %s',
    (agent) => {
      expect(() =>
        easelContentWriteSchema.parse({ operation: 'image.remove-bg', mode: 'check', agent })
      ).toThrow()
    }
  )
  it.each([
    { mode: 'remove', inputPath: 'product.jpg', outputPath: 'outside.png' },
    {
      mode: 'remove',
      inputPath: 'product.jpg',
      outputPath: 'outputs/cut.png',
      model: 'http://unknown/model'
    },
    {
      mode: 'remove',
      inputPath: 'product.jpg',
      outputPath: 'outputs/cut.png',
      alphaMatting: 'yes'
    },
    { mode: 'check', apiKey: 'not-accepted' },
    { mode: 'check', background: { kind: 'color', color: 'white' } },
    {
      mode: 'remove',
      inputPath: 'product.jpg',
      outputPath: 'outputs/cut.png',
      background: { kind: 'color', color: 'white', imagePath: 'scene.jpg' }
    }
  ])('rejects unsupported or ambiguous fields before execution %j', (input) => {
    expect(() =>
      easelRemoveBackgroundWriteSchema.parse({ operation: 'image.remove-bg', ...input })
    ).toThrow()
  })
  it('allows cold imports and model provisioning in both host and panel budget', () => {
    expect(easelProductionTimeoutMs({ operation: 'image.remove-bg', mode: 'check' })).toBe(120_000)
    expect(easelProductionTimeoutMs({ operation: 'image.remove-bg', mode: 'remove' })).toBe(660_000)
  })
  const realCase = process.env.EASEL_REMOVE_BG_CASE_DIR
  it.skipIf(!realCase)(
    'accepts real segmentation and cold-read receipts through the public union',
    () => {
      if (!realCase) {
        throw new Error('Provide the completed photographic case directory')
      }
      for (const name of ['transparent', 'solid', 'scene', 'jpeg-fallback']) {
        for (const label of [name, `cold-${name}`]) {
          const result: unknown = JSON.parse(
            readFileSync(join(realCase, 'qa', `${label}.json`), 'utf8')
          )
          expect(easelContentResultSchema.parse(result).module).toBe('easel.content')
        }
      }
    }
  )
})
