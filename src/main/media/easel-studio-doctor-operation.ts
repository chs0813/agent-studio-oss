import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { z } from 'zod'
import { easelContentResultSchema } from '../../shared/media/easel-content-results'
import {
  studioDoctorStatus,
  type easelStudioDoctorReadSchema,
  type EaselDoctorCheck,
  type EaselDoctorSystem
} from '../../shared/media/easel-studio-doctor'
import {
  executeEaselModule,
  type EaselExecutionContext,
  type EaselExecutionOptions
} from './easel-module-execution'
import { studioDoctorHostChecks, type EaselStudioDoctorSnapshot } from './easel-studio-doctor'

export type EaselStudioDoctorReader = (
  context: EaselExecutionContext,
  systems: readonly EaselDoctorSystem[]
) => Promise<EaselStudioDoctorSnapshot>

export async function executeEaselStudioDoctor(
  input: EaselExecutionOptions & { readStudioDoctor?: EaselStudioDoctorReader },
  context: EaselExecutionContext,
  request: z.infer<typeof easelStudioDoctorReadSchema>
) {
  const source = 'easel/commands/doctor.py'
  const [persona, templates, sha] = await Promise.all(
    ['persona.py', 'templates.py', source].map(async (name) =>
      createHash('sha256')
        .update(await readFile(join(input.bundleRoot, 'modules/vendor', name)))
        .digest('hex')
    )
  )
  const fallback = (checks: EaselDoctorCheck[]) =>
    easelContentResultSchema.parse({
      workspace: { name: basename(context.path) },
      module: 'easel.content' as const,
      sourceHashes: { 'persona.py': persona, 'templates.py': templates, [source]: sha },
      value: {
        kind: 'environment_doctor' as const,
        scope: 'selected_studio_dependencies' as const,
        checks,
        agentStates: [],
        taskExecutionVerified: false as const,
        status: studioDoctorStatus(checks)
      }
    })
  if (context.executionHostId !== 'local') {
    return fallback([
      {
        id: 'studio.execution-host',
        status: 'unverifiable',
        detail:
          'Remote doctor facts require the selected execution host. Local probes were skipped; disconnection does not prove process exit.'
      }
    ])
  }
  const [mediaResult, hostResult] = await Promise.allSettled([
    executeEaselModule(input, context, 'content_bridge.py', {
      operation: request.operation,
      ...(request.media ? { media: request.media } : {})
    }),
    input.readStudioDoctor
      ? input.readStudioDoctor(context, request.systems ?? [])
      : Promise.reject(new Error('studio_doctor_owner_unavailable'))
  ])
  const result =
    mediaResult.status === 'fulfilled'
      ? easelContentResultSchema.parse(mediaResult.value)
      : fallback([
          {
            id: 'media.python',
            status: 'unverifiable',
            detail:
              'Selected media Python or doctor module could not execute; media prerequisites are unverified.'
          }
        ])
  if (result.value.kind !== 'environment_doctor') {
    throw new Error('studio_doctor_result_invalid')
  }
  const host =
    hostResult.status === 'fulfilled'
      ? studioDoctorHostChecks(hostResult.value, request.systems ?? [])
      : {
          checks: [
            {
              id: 'studio.owner',
              status: 'unverifiable' as const,
              detail:
                'Current Studio host facts are unavailable; no runtime was started to fill this gap.'
            }
          ],
          agentStates: []
        }
  const checks = [...result.value.checks, ...host.checks]
  return easelContentResultSchema.parse({
    ...result,
    sourceHashes: { ...result.sourceHashes, [source]: sha },
    value: {
      ...result.value,
      checks,
      agentStates: host.agentStates,
      status: studioDoctorStatus(checks, result.value.media)
    }
  })
}
