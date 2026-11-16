import type { CollaborationDatabase } from './collaboration-kernel-database'

export function withImmediateTransaction<T>(db: CollaborationDatabase, operation: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
