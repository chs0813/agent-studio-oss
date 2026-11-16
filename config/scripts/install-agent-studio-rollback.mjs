import { basename, dirname, join } from 'node:path'

export function isDuplicateAgentStudioApplicationName(name) {
  if (!name.endsWith('.app') || name === 'Agent Studio.app') {
    return false
  }
  return name.startsWith('Agent Studio') || name === 'Orca.app' || name === 'Orca Computer Use.app'
}

export function resolveDisabledRollbackPath(applicationPath, nowMs, exists) {
  const applicationName = basename(applicationPath)
  if (!applicationName.endsWith('.app')) {
    throw new Error(`回滚源不是 macOS App bundle：${applicationPath}`)
  }

  const stem = applicationName.slice(0, -'.app'.length)
  const baseName = `${stem}.rollback-${nowMs}.app.disabled`
  let candidate = join(dirname(applicationPath), baseName)
  let suffix = 1
  while (exists(candidate)) {
    candidate = join(dirname(applicationPath), `${baseName}-${suffix}`)
    suffix += 1
  }
  return candidate
}

/** Move an installed app to Trash without leaving a scannable `.app` rollback. */
export function moveAppBundleToDisabledTrash(applicationPath, dependencies) {
  const disabledPath = resolveDisabledRollbackPath(
    applicationPath,
    dependencies.nowMs,
    dependencies.exists
  )
  dependencies.rename(applicationPath, disabledPath)
  try {
    dependencies.trash(disabledPath)
  } catch (error) {
    // Why: a failed Trash handoff must not strand the only installed copy under
    // a hidden rollback name or let the caller continue with an unsafe cutover.
    dependencies.rename(disabledPath, applicationPath)
    throw error
  }
  return disabledPath
}

/** Keep the previous canonical bundle recoverable until the replacement rename succeeds. */
export function replaceAppBundle(applicationPath, stagingPath, dependencies) {
  const rollback = dependencies.exists(applicationPath)
    ? resolveDisabledRollbackPath(applicationPath, dependencies.nowMs, dependencies.exists)
    : null
  if (rollback) {
    dependencies.rename(applicationPath, rollback)
  }
  try {
    dependencies.rename(stagingPath, applicationPath)
  } catch (error) {
    if (rollback) {
      try {
        dependencies.rename(rollback, applicationPath)
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          `Replacement failed; previous bundle retained at ${rollback}`
        )
      }
    }
    throw error
  }
  if (rollback) {
    dependencies.trash(rollback)
  }
  return rollback
}
