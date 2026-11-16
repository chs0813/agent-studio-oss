import { stat } from 'node:fs/promises'

/** Whether a chat's working folder still exists; any read failure counts as missing. */
export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** A deleted or cleaned-up folder makes the provider fail with a bare spawn ENOENT; name it. */
export async function assertWorkingFolder(
  folder: string | null | undefined,
  exists: ((path: string) => Promise<boolean>) | undefined
): Promise<void> {
  if (folder && exists && !(await exists(folder))) {
    throw new Error('native_working_folder_missing')
  }
}
