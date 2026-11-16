import { z } from 'zod'
import { easelContentReadSchema, easelContentWriteSchema } from '../media/easel-content-requests'
import { imageOperationRequestSchema } from '../media/image-operations'

/** The bundled plugin whose host methods implement the factory capability modules. */
export const FACTORY_PROVIDER_PLUGIN_KEY = 'agent-studio.easel'

export type FactoryHostMethod = 'content.read' | 'content.write' | 'images.process'

export type FactoryOperation = {
  operation: string
  access: 'read' | 'write'
  hostMethod: FactoryHostMethod
}

// Image host operations predate the namespaced content operations; the factory
// exposes them under `image.` and strips the prefix before the host call.
const IMAGE_PREFIX = 'image.'

function discriminatorValues(schema: { _zod: { propValues?: Record<string, Set<unknown>> } }) {
  return [...(schema._zod.propValues?.operation ?? [])].filter(
    (value): value is string => typeof value === 'string'
  )
}

/** Every callable factory operation, derived from the host schemas so the list cannot drift. */
export const FACTORY_OPERATIONS: readonly FactoryOperation[] = [
  ...discriminatorValues(easelContentReadSchema).map((operation) => ({
    operation,
    access: 'read' as const,
    hostMethod: 'content.read' as const
  })),
  ...discriminatorValues(easelContentWriteSchema).map((operation) => ({
    operation,
    access: 'write' as const,
    hostMethod: 'content.write' as const
  })),
  ...discriminatorValues(imageOperationRequestSchema).map((operation) => ({
    operation: `${IMAGE_PREFIX}${operation}`,
    access: 'write' as const,
    hostMethod: 'images.process' as const
  }))
]

const byOperation = new Map(FACTORY_OPERATIONS.map((entry) => [entry.operation, entry]))

export function findFactoryOperation(operation: string): FactoryOperation | undefined {
  return byOperation.get(operation)
}

/** Builds the host call for one factory request; the host method re-validates its schema. */
export function toFactoryHostCall(request: { operation: string } & Record<string, unknown>): {
  entry: FactoryOperation
  params: Record<string, unknown>
} {
  const entry = findFactoryOperation(request.operation)
  if (!entry) {
    throw new Error(`Unknown factory operation: ${request.operation}`)
  }
  return {
    entry,
    params:
      entry.hostMethod === 'images.process'
        ? { ...request, operation: request.operation.slice(IMAGE_PREFIX.length) }
        : request
  }
}

export const factoryRequestSchema = z.looseObject({
  operation: z.string().trim().min(1).max(200)
})

export const FactoryCallParams = z
  .object({
    workspace: z.string().trim().min(1).max(4096),
    request: factoryRequestSchema
  })
  .strict()

export const FactoryOperationsParams = z
  .object({ access: z.enum(['read', 'write']).optional(), prefix: z.string().max(200).optional() })
  .strict()
  .nullish()
