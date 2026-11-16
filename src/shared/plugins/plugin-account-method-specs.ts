import {
  easelAccountReadSchema,
  easelAccountWriteSchema,
  easelAccountResultSchema
} from '../media/easel-platform-accounts'
import type { PluginHostMethodSpec } from './plugin-host-api'

export const PLUGIN_ACCOUNT_METHOD_SPECS: readonly PluginHostMethodSpec[] = [
  {
    name: 'easel.accounts.read',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'accounts:manage',
    mutation: false,
    panel: true,
    params: easelAccountReadSchema,
    result: easelAccountResultSchema
  },
  {
    name: 'easel.accounts.write',
    since: '1.2',
    scope: 'active-worktree',
    stability: 'experimental',
    capability: 'accounts:manage',
    mutation: true,
    panel: true,
    params: easelAccountWriteSchema,
    result: easelAccountResultSchema
  }
]
