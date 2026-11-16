import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselImageRuntimeEnvironment } from './easel-image-runtime-environment'

describe.runIf(process.env.ORCA_EASEL_GATEWAY_SMOKE === '1')(
  'real Gateway image production',
  () => {
    it('produces a real image through the common facade and persists a recoverable receipt', async () => {
      const workspace = resolve('node_modules/.cache/easel-package-a/gateway-production-workspace')
      await mkdir(workspace, { recursive: true })
      const content = createEaselContentOperations({
        bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
        python: process.env.ORCA_MEDIA_PYTHON,
        resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
        resolveEnvironment: createEaselImageRuntimeEnvironment({
          readSetting: () => '',
          readSecret: () => ''
        }),
        chooseFiles: async () => []
      })
      const topic = `gateway-verification-${Date.now()}`
      const result = await content.execute({
        operation: 'image.generate',
        mode: 'text2img',
        topic,
        prompt:
          'A simple blue ceramic cup on a plain cream background, studio product photo, no text.'
      })
      expect(result.value.kind).toBe('image_generation')
      if (result.value.kind !== 'image_generation') {
        throw new Error('Wrong production result')
      }
      expect(result.value.artifacts).toHaveLength(1)
      expect(result.value.outputInfo?.[0].dimensionsVerified).toBe(true)
      const recordId = result.value.recordPath?.split('/').at(-1)?.replace('.json', '')
      if (!recordId) {
        throw new Error('Missing production receipt')
      }
      const recovered = await content.execute({ operation: 'production.get', id: recordId })
      expect(recovered.value.kind).toBe('production_record')
      if (recovered.value.kind !== 'production_record') {
        throw new Error('Wrong recovered result')
      }
      expect(recovered.value.record.value).toEqual(result.value)
      console.log(
        'Verified Gateway image:',
        JSON.stringify({
          workspace,
          host: result.value.provider.host,
          model: result.value.provider.model,
          artifact: result.value.artifacts[0],
          recordId
        })
      )
    }, 410_000)
  }
)
