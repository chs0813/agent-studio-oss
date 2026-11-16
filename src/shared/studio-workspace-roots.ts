import { z } from 'zod'
import { parseExecutionHostId } from './execution-host'

const host = z.string().refine((value) => {
  const parsed = parseExecutionHostId(value)
  return parsed !== null && parsed.kind !== 'runtime' && parsed.id === value
}, 'studio_workspace_host_invalid')
const root = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .refine(
    (value) =>
      !value.includes('\0') &&
      (value.startsWith('/') || /^[a-z]:[\\/]/i.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value)),
    'studio_workspace_root_invalid'
  )
export const StudioWorkspaceRootsSchema = z.record(host, root)
export type StudioWorkspaceRoots = z.infer<typeof StudioWorkspaceRootsSchema>
