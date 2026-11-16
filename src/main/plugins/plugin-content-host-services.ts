import type { z } from 'zod'
import type { EaselContentRequest } from '../../shared/media/easel-content-requests'
import type { EaselContentResult } from '../../shared/media/easel-content-results'
import type { easelOpenProductionArtifactSchema } from '../../shared/media/easel-production-records'
import type { easelOpenNewsSourceSchema } from '../../shared/media/easel-news'
import type { easelOpenRssSourceSchema } from '../../shared/media/easel-rss'
import type { easelOpenTrendSourceSchema } from '../../shared/media/easel-trends'

export type PluginContentHostServices = {
  execute(request: EaselContentRequest, workspaceSelector?: string): Promise<EaselContentResult>
  importFiles(): Promise<EaselContentResult>
  importLegacy?(): Promise<EaselContentResult>
  openNewsSource?(request: z.infer<typeof easelOpenNewsSourceSchema>): Promise<{ accepted: true }>
  openRssSource?(request: z.infer<typeof easelOpenRssSourceSchema>): Promise<{ accepted: true }>
  openTrendSource?(request: z.infer<typeof easelOpenTrendSourceSchema>): Promise<{ accepted: true }>
  openProductionArtifact?(
    request: z.infer<typeof easelOpenProductionArtifactSchema>,
    workspaceSelector?: string
  ): Promise<{ accepted: true }>
}
