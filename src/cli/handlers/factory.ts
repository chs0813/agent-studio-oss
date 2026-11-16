import { readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { CommandHandler } from '../dispatch'
import { getOptionalStringFlag } from '../flags'
import { RuntimeClientError } from '../runtime/types'

function readInput(source: string | undefined, cwd: string): Record<string, unknown> {
  if (!source) {
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(source === '-' ? 0 : resolve(cwd, source), 'utf8'))
  } catch {
    // Input may contain credentials; describe the flag without echoing its content.
    throw new RuntimeClientError('invalid_argument', '--input must name a readable JSON file')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RuntimeClientError('invalid_argument', '--input must contain one JSON object')
  }
  return Object.fromEntries(Object.entries(parsed))
}

function workspaceSelector(value: string | undefined, cwd: string): string {
  if (value?.includes(':') && !isAbsolute(value)) {
    return value
  }
  return `path:${resolve(cwd, value ?? '.')}`
}

/** Agents of every system reach the factory through the same authenticated runtime call. */
export const FACTORY_HANDLERS: Record<string, CommandHandler> = {
  'factory runtime status': async ({ client }) => {
    const reply = await client.call('factory.runtime.status', null)
    console.log(JSON.stringify(reply.result, null, 2))
  },
  'factory runtime install': async ({ client }) => {
    const reply = await client.call('factory.runtime.install', null)
    console.log(JSON.stringify(reply.result, null, 2))
  },
  'factory operations': async ({ client, flags }) => {
    const access = getOptionalStringFlag(flags, 'access')
    const prefix = getOptionalStringFlag(flags, 'prefix')
    const reply = await client.call('factory.operations', {
      ...(access ? { access } : {}),
      ...(prefix ? { prefix } : {})
    })
    console.log(JSON.stringify(reply.result, null, 2))
  },
  'factory call': async ({ client, cwd, flags }) => {
    const input = readInput(getOptionalStringFlag(flags, 'input'), cwd)
    const named = getOptionalStringFlag(flags, 'operation')
    const operation = named ?? (typeof input.operation === 'string' ? input.operation : undefined)
    if (!operation) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Pass --operation or an --input object with an operation field'
      )
    }
    if (input.operation !== undefined && input.operation !== operation) {
      throw new RuntimeClientError('invalid_argument', '--input names a different operation')
    }
    const reply = await client.call('factory.call', {
      workspace: workspaceSelector(getOptionalStringFlag(flags, 'workspace'), cwd),
      request: { ...input, operation }
    })
    const result: unknown = reply.result
    // Success prints the module result itself so `value.*` paths match the module contract.
    if (
      result &&
      typeof result === 'object' &&
      'ok' in result &&
      result.ok === true &&
      'value' in result
    ) {
      console.log(JSON.stringify(result.value, null, 2))
      return
    }
    console.log(JSON.stringify(result, null, 2))
    process.exitCode = 1
  }
}
