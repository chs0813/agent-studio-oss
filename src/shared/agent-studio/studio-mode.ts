/** Studio product boot flags; provider credential writes remain owned by their account services. */
export const STUDIO_MODE_ENV = 'ORCA_STUDIO_MODE'

export function isStudioMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[STUDIO_MODE_ENV] === '1'
}

/**
 * Finder launches do not inherit a shell's feature flags. The Studio desktop
 * product therefore enables its own bounded control-plane surfaces at boot;
 * dispatch remains constrained by the Task Bus identity, binding and receipt
 * checks rather than by an operator-only shell environment.
 */
export function configureStudioRuntimeEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  env[STUDIO_MODE_ENV] = '1'
  env.ORCA_TASK_BUS_READ_MODEL = '1'
  env.ORCA_TASK_BUS_DISPATCH = '1'
}
