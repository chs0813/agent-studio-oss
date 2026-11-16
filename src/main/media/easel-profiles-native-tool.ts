import { z } from 'zod'
import {
  easelProfileListRequest,
  easelProfileFilesRequest,
  easelProfileReadRequest,
  easelProfileContextRequest,
  easelProfileBuildTaskRequest,
  easelProfileDiffRequest,
  easelProfileCreateRequest,
  easelProfileSelectRequest,
  easelProfileWriteRequest,
  easelProfileMemoryRequest,
  easelProfileExportRequest
} from '../../shared/media/easel-profiles'

const schema = z.discriminatedUnion('action', [
  easelProfileListRequest.omit({ operation: true }).extend({ action: z.literal('list') }),
  easelProfileFilesRequest.omit({ operation: true }).extend({ action: z.literal('files') }),
  easelProfileReadRequest.omit({ operation: true }).extend({ action: z.literal('read') }),
  easelProfileContextRequest.omit({ operation: true }).extend({ action: z.literal('context') }),
  easelProfileBuildTaskRequest
    .omit({ operation: true })
    .extend({ action: z.literal('build-task') }),
  easelProfileDiffRequest.omit({ operation: true }).extend({ action: z.literal('diff') }),
  easelProfileCreateRequest.omit({ operation: true }).extend({ action: z.literal('create') }),
  easelProfileSelectRequest.omit({ operation: true }).extend({ action: z.literal('switch') }),
  easelProfileWriteRequest.omit({ operation: true }).extend({ action: z.literal('edit') }),
  easelProfileMemoryRequest
    .omit({ operation: true })
    .extend({ action: z.literal('memory-update') }),
  easelProfileExportRequest.omit({ operation: true }).extend({ action: z.literal('export') })
])
export const easelProfilesNativeTool = {
  name: 'easel_profiles',
  description:
    'Original six-dimensional creator profiles through the sole workspace owner. These are business profiles, not ManagedAgent identities. Create accepts optional onboarding form for the original six-file baseline, otherwise original templates, and refuses overwrite; build-task prepares the existing profile-builder draft for an explicit existing profile without executing it; edit full Markdown files after reading them; memory-update appends a sourced finding and recommendation once; export writes new outputs Markdown; diff compares five dimensions without modifying inputs. Use existing profile names, filenames and source facts; mark missing links/facts as pending. No caller/workspace overrides, separate profile directory, credentials, Agent creation or external publication.',
  inputSchema: z.toJSONSchema(schema)
}
export function parseEaselProfileNativeRequest(value: unknown) {
  const { action, ...fields } = schema.parse(value)
  switch (action) {
    case 'list':
      return easelProfileListRequest.parse({ ...fields, operation: 'profiles.list' })
    case 'files':
      return easelProfileFilesRequest.parse({ ...fields, operation: 'profiles.files' })
    case 'read':
      return easelProfileReadRequest.parse({ ...fields, operation: 'profiles.readFile' })
    case 'context':
      return easelProfileContextRequest.parse({ ...fields, operation: 'profiles.context' })
    case 'build-task':
      return easelProfileBuildTaskRequest.parse({ ...fields, operation: 'profiles.buildTask' })
    case 'diff':
      return easelProfileDiffRequest.parse({ ...fields, operation: 'profiles.diff' })
    case 'create':
      return easelProfileCreateRequest.parse({ ...fields, operation: 'profiles.create' })
    case 'switch':
      return easelProfileSelectRequest.parse({ ...fields, operation: 'profiles.select' })
    case 'edit':
      return easelProfileWriteRequest.parse({ ...fields, operation: 'profiles.writeFile' })
    case 'memory-update':
      return easelProfileMemoryRequest.parse({ ...fields, operation: 'profiles.memoryUpdate' })
    case 'export':
      return easelProfileExportRequest.parse({ ...fields, operation: 'profiles.export' })
  }
}
