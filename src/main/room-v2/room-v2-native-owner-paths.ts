import { lstatSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'

export function canonicalDirectory(path: string): string {
  if (!isAbsolute(path) || !statSync(path).isDirectory()) {
    throw new Error('room_native_directory_invalid')
  }
  return realpathSync(path)
}

export function containedFile(root: string, path: string): string {
  const canonical = realpathSync(path)
  const within = relative(root, canonical)
  if (
    !within ||
    within === '..' ||
    within.startsWith(`..${sep}`) ||
    isAbsolute(within) ||
    !statSync(canonical).isFile()
  ) {
    throw new Error('room_native_source_outside_owner')
  }
  return canonical
}

export function isRegularFile(path: string): boolean {
  try {
    const info = lstatSync(path)
    return info.isFile() && !info.isSymbolicLink()
  } catch {
    return false
  }
}
