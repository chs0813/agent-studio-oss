import { isWslUncPath } from '../../shared/wsl-paths'
import SyncDatabase from './sync-database'

/** Windows cannot acquire SQLite locks over WSL shares; waiting there cannot help. */
export function sqliteReadBusyTimeoutMs(dbPath: string): number {
  return isWslUncPath(dbPath) ? 0 : 1_500
}

/** Read one provider-owned database without creating or writing it. */
export function readSqliteDatabase<T>(args: { dbPath: string; read: (db: SyncDatabase) => T }): T {
  const db = new SyncDatabase(args.dbPath, {
    readonly: true,
    fileMustExist: true,
    timeout: sqliteReadBusyTimeoutMs(args.dbPath)
  })
  try {
    db.pragma('query_only = ON')
  } catch (error) {
    try {
      db.close()
    } catch {
      // Cleanup must not hide the original setup failure.
    }
    throw error
  }
  try {
    return args.read(db)
  } finally {
    db.close()
  }
}
