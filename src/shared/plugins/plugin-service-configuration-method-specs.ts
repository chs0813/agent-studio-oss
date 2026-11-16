import { z } from 'zod'
import {
  easelServiceConfigurationSchema,
  easelServiceUpdateSchema
} from '../media/easel-service-configuration'
import type { PluginHostMethodSpec } from './plugin-host-api'

export const PLUGIN_SERVICE_CONFIGURATION_METHOD_SPECS: readonly PluginHostMethodSpec[] = [
  {
    name: 'easel.services.read',
    since: '1.2',
    scope: 'plugin-private',
    stability: 'experimental',
    capability: 'settings:own',
    mutation: false,
    panel: true,
    params: z.object({}).strict(),
    result: easelServiceConfigurationSchema
  },
  {
    name: 'easel.services.update',
    since: '1.2',
    scope: 'plugin-private',
    stability: 'experimental',
    capability: 'settings:own',
    mutation: true,
    panel: true,
    params: easelServiceUpdateSchema,
    result: easelServiceConfigurationSchema
  },
  {
    name: 'easel.services.secret',
    since: '1.2',
    scope: 'plugin-private',
    stability: 'experimental',
    capability: 'secrets',
    mutation: true,
    panel: true,
    params: easelServiceUpdateSchema,
    result: easelServiceConfigurationSchema
  }
]
