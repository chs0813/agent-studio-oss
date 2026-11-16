import { easelVideoStages, easelSourceVideoPipelineSchema } from './easel-source-video-pipeline'

export function sourceVideoPipelineFixture() {
  return easelSourceVideoPipelineSchema.parse({
    sourceSha256: `sha256:${'a'.repeat(64)}`,
    stages: easelVideoStages.map((id) => ({
      id,
      title: id,
      prompt: `Only execute ${id} using verified original resources.`,
      ...(id === 'design-table' || id === 'preview'
        ? {
            approvalAfter: {
              id: id === 'design-table' ? 'checkpoint-1' : 'checkpoint-2',
              prompt: `Human confirmation for ${id} is required.`
            }
          }
        : {})
    }))
  })
}
