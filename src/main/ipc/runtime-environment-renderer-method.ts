/** This effect is admitted only by the main ticket/WP16 owner, never by a renderer-authored attempt. */
export function requirePublicRuntimeEnvironmentMethod(method: string) {
  if (method === 'studio.externalTask.mutate') {
    throw new Error('studio_external_writeback_main_owner_required')
  }
}
