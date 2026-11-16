import { easelOpenProductionArtifactSchema } from '../media/easel-production-records'
import { z } from 'zod'
import { easelContentReadSchema, easelContentWriteSchema } from '../media/easel-content-requests'
import { easelContentResultSchema } from '../media/easel-content-results'
import type { PluginHostMethodSpec } from './plugin-host-api'
import { easelOpenTrendSourceSchema } from '../media/easel-trends'
import { easelOpenRssSourceSchema } from '../media/easel-rss'
import { easelOpenNewsSourceSchema } from '../media/easel-news'

export const PLUGIN_CONTENT_METHOD_SPECS: readonly PluginHostMethodSpec[] = [
  {
    name: 'content.openProductionArtifact',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: easelOpenProductionArtifactSchema,
    result: z.object({ accepted: z.literal(true) }).strict()
  },
  {
    name: 'content.openNewsSource',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: easelOpenNewsSourceSchema,
    result: z.object({ accepted: z.literal(true) }).strict()
  },
  {
    name: 'content.openRssSource',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: easelOpenRssSourceSchema,
    result: z.object({ accepted: z.literal(true) }).strict()
  },
  {
    name: 'content.openTrendSource',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: easelOpenTrendSourceSchema,
    result: z.object({ accepted: z.literal(true) }).strict()
  },
  {
    name: 'content.importLegacy',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: z.object({}).strict(),
    result: easelContentResultSchema
  },
  {
    name: 'content.read',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: false,
    panel: true,
    params: easelContentReadSchema,
    result: easelContentResultSchema
  },
  {
    name: 'content.write',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: easelContentWriteSchema,
    result: easelContentResultSchema
  },
  {
    name: 'content.importFiles',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'content:manage',
    mutation: true,
    panel: true,
    params: z.object({}).strict(),
    result: easelContentResultSchema
  }
]
