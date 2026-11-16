import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { localPathsEqual } from '../local-path-identity'
import { z } from 'zod'
import { runProcess } from '../../shared/child-process/run-process'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  getWorkBuddyDesktopSession,
  type WorkBuddyDesktopSession
} from './workbuddy-desktop-sessions'
import type { WorkBuddyRuntime } from './workbuddy-runtime'
import { workBuddyOriginalRegistrationScript } from './workbuddy-original-registration-script'
import { moveWorkBuddyWorkspaceHistory } from './workbuddy-workspace-history'
import {
  canRecoverWorkBuddyMissingWorkspace,
  workBuddyWorkspaceRecoveryPreservesIdentity
} from './workbuddy-missing-workspace'

const receiptSchema = z.object({
  studioWorkBuddyOwner: z.literal(true),
  sessionId: z.string().min(1),
  ok: z.boolean(),
  error: z.string().optional()
})
const owners = new Map<
  string,
  {
    cwd: string
    archived: boolean | undefined
    model: string | undefined
    operation: Promise<void>
  }
>()

export type WorkBuddyRegistrationOptions = {
  run?: typeof runProcess
  readSession?: typeof getWorkBuddyDesktopSession
  databaseExists?: (dbPath: string) => Promise<boolean>
  timeoutMs?: number
}

/** SDK creation and original App indexing share an ID, but are separate original owners. */
export function ensureWorkBuddyDesktopSession(
  runtime: WorkBuddyRuntime,
  binding: NativeSessionBinding,
  options: WorkBuddyRegistrationOptions = {}
): Promise<void> {
  return runOriginalOwner(runtime, binding, undefined, options)
}

export function setWorkBuddyDesktopSessionArchived(
  runtime: WorkBuddyRuntime,
  binding: NativeSessionBinding,
  archived: boolean,
  options: WorkBuddyRegistrationOptions = {}
): Promise<void> {
  return runOriginalOwner(runtime, binding, archived, options)
}

export function setWorkBuddyDesktopSessionModel(
  runtime: WorkBuddyRuntime,
  binding: NativeSessionBinding,
  model: string,
  options: WorkBuddyRegistrationOptions = {}
): Promise<void> {
  z.string().min(1).max(2000).parse(model)
  return runOriginalOwner(runtime, binding, undefined, options, model)
}

function runOriginalOwner(
  runtime: WorkBuddyRuntime,
  binding: NativeSessionBinding,
  archived: boolean | undefined,
  options: WorkBuddyRegistrationOptions,
  model?: string
): Promise<void> {
  if (
    binding.agent !== 'workbuddy' ||
    !binding.sessionId.trim() ||
    !binding.cwd ||
    !isAbsolute(binding.cwd)
  ) {
    return Promise.reject(new Error('workbuddy_session_binding_invalid'))
  }
  const key = JSON.stringify([runtime.providerHome, binding.sessionId])
  const pending = owners.get(key)
  if (pending) {
    return localPathsEqual(pending.cwd, binding.cwd) &&
      pending.archived === archived &&
      pending.model === model
      ? pending.operation
      : Promise.reject(new Error('workbuddy_original_owner_busy'))
  }
  let exited = false
  let spawned = false
  const operation = register(
    runtime,
    binding,
    archived,
    options,
    () => {
      spawned = true
    },
    () => {
      exited = true
    },
    model
  ).finally(() => {
    // An unverified original owner may still be writing; never start another one after that failure.
    if (!spawned || exited) {
      owners.delete(key)
    }
  })
  owners.set(key, { cwd: resolve(binding.cwd), archived, model, operation })
  return operation
}

async function databaseExists(dbPath: string): Promise<boolean> {
  try {
    return (await stat(dbPath)).isFile()
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

async function register(
  runtime: WorkBuddyRuntime,
  binding: NativeSessionBinding,
  archived: boolean | undefined,
  options: WorkBuddyRegistrationOptions,
  started: () => void,
  terminated: () => void,
  model?: string
): Promise<void> {
  const dbPath = join(runtime.providerHome, 'workbuddy.db')
  const read = options.readSession ?? getWorkBuddyDesktopSession
  const source =
    binding.sourceSessionId && binding.sourceSessionId !== binding.sessionId
      ? read(dbPath, binding.sourceSessionId)
      : null
  if (source && source.deletedAtMs !== null) {
    throw new Error('workbuddy_source_session_unavailable')
  }
  const sourceSessionMissing =
    !!binding.sourceSessionId && binding.sourceSessionId !== binding.sessionId && !source
  const expert = source?.expertId
    ? {
        expertId: source.expertId,
        expertMarketplace: source.expertMarketplace,
        expertRuntimeIdentity: source.expertRuntimeIdentity
      }
    : undefined
  const matchesExpert = (row: WorkBuddyDesktopSession) =>
    !expert ||
    (row.expertId === expert.expertId &&
      row.expertMarketplace === expert.expertMarketplace &&
      row.expertRuntimeIdentity === expert.expertRuntimeIdentity)
  // A missing source is rejected by the original script after its release check, before any write.
  const prior =
    !sourceSessionMissing && (await (options.databaseExists ?? databaseExists)(dbPath))
      ? read(dbPath, binding.sessionId)
      : null
  if (
    !sourceSessionMissing &&
    (archived !== undefined || model !== undefined) &&
    (!prior || prior.deletedAtMs !== null)
  ) {
    throw new Error('workbuddy_original_session_unavailable')
  }
  let recoveringWorkspace = false
  if (prior) {
    if (prior.sessionId !== binding.sessionId) {
      throw new Error('native_session_binding_conflict')
    }
    if (!localPathsEqual(prior.cwd, binding.cwd)) {
      recoveringWorkspace =
        archived === undefined &&
        model === undefined &&
        (await canRecoverWorkBuddyMissingWorkspace(binding, prior))
      if (!recoveringWorkspace) {
        throw new Error('native_session_binding_conflict')
      }
    }
    if (
      !recoveringWorkspace &&
      ((archived === undefined &&
        matchesExpert(prior) &&
        (model === undefined || prior.model === model)) ||
        (prior.desktopStatus?.toLowerCase() === 'archived') === archived)
    ) {
      return
    }
  }
  if (recoveringWorkspace && prior && binding.cwd) {
    await moveWorkBuddyWorkspaceHistory(
      runtime.providerHome,
      binding.sessionId,
      prior.cwd,
      binding.cwd
    )
  }
  const asarPath = join(dirname(dirname(dirname(runtime.productConfigPath))), 'app.asar')
  const discoveryHome = await mkdtemp(join(tmpdir(), 'studio-workbuddy-registration-'))
  started()
  let verifiedExit = false
  const result = await (options.run ?? runProcess)({
    program: runtime.executablePath,
    args: ['-e', workBuddyOriginalRegistrationScript(), asarPath],
    cwd: binding.cwd ?? undefined,
    input: JSON.stringify({
      providerHome: runtime.providerHome,
      discoveryHome,
      sessionId: binding.sessionId,
      cwd: binding.cwd,
      ...(sourceSessionMissing ? { sourceSessionMissing: true } : {}),
      ...(expert ? { expert } : {}),
      ...(model === undefined ? {} : { model }),
      ...(archived === undefined ? {} : { archived })
    }),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      WORKBUDDY_FS_PROTECTION_ROLE: 'daemon',
      WORKBUDDY_CLI_PREWARM_POOL_SIZE: '0',
      WORKBUDDY_CONFIG_DIR: runtime.providerHome,
      CODEBUDDY_CONFIG_DIR: runtime.providerHome,
      WORKBUDDY_USER_DATA_DIR: join(runtime.providerHome, 'app'),
      WORKBUDDY_APP_PATH: asarPath,
      WORKBUDDY_RESOURCES_PATH: dirname(asarPath),
      ACC_PRODUCT_CONFIG_PATH: runtime.productConfigPath,
      ORCA_BACKGROUND_LAUNCH: '1'
    },
    detached: process.platform !== 'win32',
    terminationBarrier: true,
    onChildTerminated: () => {
      verifiedExit = true
      terminated()
    },
    timeoutMs: options.timeoutMs ?? 30_000,
    maxOutputBytes: 1024 * 1024
  }).finally(async () => {
    if (verifiedExit) {
      await rm(discoveryHome, { recursive: true, force: true })
    }
  })
  if (!verifiedExit) {
    throw new Error('workbuddy_original_owner_exit_unverifiable')
  }
  const frames = result.stdout.split('\n').flatMap((line) => {
    try {
      const parsed = receiptSchema.safeParse(JSON.parse(line))
      return parsed.success ? [parsed.data] : []
    } catch {
      return []
    }
  })
  const receipt = frames.length === 1 ? frames[0] : undefined
  if (
    receipt?.sessionId !== binding.sessionId ||
    result.timedOut ||
    result.code !== 0 ||
    !receipt.ok
  ) {
    throw new Error(
      receipt?.error &&
        [
          'workbuddy_original_owner_version_unsupported',
          'workbuddy_source_session_unavailable'
        ].includes(receipt.error)
        ? receipt.error
        : 'workbuddy_original_registration_failed'
    )
  }
  const row = read(dbPath, binding.sessionId)
  if (
    !row ||
    row.sessionId !== binding.sessionId ||
    !localPathsEqual(row.cwd, binding.cwd) ||
    !matchesExpert(row) ||
    (recoveringWorkspace && prior && !workBuddyWorkspaceRecoveryPreservesIdentity(prior, row)) ||
    (model !== undefined && row.model !== model) ||
    (archived !== undefined && (row.desktopStatus?.toLowerCase() === 'archived') !== archived)
  ) {
    throw new Error('workbuddy_original_registration_readback_mismatch')
  }
}
