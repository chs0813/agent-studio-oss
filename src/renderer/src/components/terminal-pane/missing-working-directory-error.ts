// Thrown by the main-process cwd validation when a recorded startup directory was deleted.
const MISSING_WORKING_DIRECTORY_PATTERN = /Working directory "([^"\r\n]+)" does not exist\./

/** The deleted startup directory a terminal error names, or null for any other error. */
export function missingWorkingDirectoryFromTerminalError(error: string | null): string | null {
  return error?.match(MISSING_WORKING_DIRECTORY_PATTERN)?.[1] ?? null
}
