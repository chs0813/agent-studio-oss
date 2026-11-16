import { existsSync } from 'node:fs'
import { z } from 'zod'
import Database from '../sqlite/sync-database'

/** Read the original queue's retained receipts without opening its writer or resuming sessions. */
export function readNativeQueueArtifactUris(
  databasePath: string,
  uris: readonly string[],
  prefixes: readonly string[] = []
): string[] {
  if ((!uris.length && !prefixes.length) || !existsSync(databasePath)) {
    return []
  }
  const db = new Database(databasePath, { readonly: true, fileMustExist: true })
  try {
    const found = new Set<string>()
    for (let offset = 0; offset < uris.length; offset += 200) {
      const batch = uris.slice(offset, offset + 200)
      const rows = db
        .prepare(
          `SELECT DISTINCT json_extract(ref.value, '$.uri') AS uri
         FROM native_chat_queue_items item, json_each(item.item_json, '$.artifactRefs') ref
         WHERE json_extract(ref.value, '$.uri') IN (${batch.map(() => '?').join(',')})`
        )
        .all(...batch)
      for (const row of z.array(z.object({ uri: z.string() })).parse(rows)) {
        found.add(row.uri)
      }
    }
    for (let offset = 0; offset < prefixes.length; offset += 200) {
      const batch = prefixes.slice(offset, offset + 200)
      const rows = db
        .prepare(
          `SELECT DISTINCT json_extract(ref.value, '$.uri') AS uri
         FROM native_chat_queue_items item, json_each(item.item_json, '$.artifactRefs') ref
         WHERE ${batch.map(() => "instr(json_extract(ref.value, '$.uri'), ?) = 1").join(' OR ')}`
        )
        .all(...batch)
      for (const row of z.array(z.object({ uri: z.string() })).parse(rows)) {
        found.add(row.uri)
      }
    }
    return [...found]
  } finally {
    db.close()
  }
}
