import type Database from '../sqlite/sync-database'
import { columnExists } from '../opencode-usage/schema-helpers'

/** Mirror Hermes' picker projection: one preferred compression tip per visible conversation. */
export function hermesConversationListQuery(db: Database, visibleWhere: string): string {
  const activity = (alias: string) => `MAX(${alias}.started_at,
    COALESCE(${alias}.ended_at, ${alias}.started_at),
    COALESCE((SELECT MAX(timestamp) FROM messages WHERE session_id = ${alias}.id), ${alias}.started_at))`
  if (
    !columnExists(db, 'sessions', 'parent_session_id') ||
    !columnExists(db, 'sessions', 'end_reason')
  ) {
    return `SELECT s.id, ${activity('s')} AS updated_at FROM sessions s
      ${visibleWhere} ORDER BY updated_at DESC LIMIT ?`
  }
  const exclusions: string[] = []
  if (columnExists(db, 'sessions', 'model_config')) {
    const config = 'CASE WHEN json_valid(child.model_config) THEN child.model_config ELSE NULL END'
    for (const marker of ['_branched_from', '_delegate_from', '_reset_from']) {
      exclusions.push(`json_extract(${config}, '$.${marker}') IS NULL`)
    }
  }
  if (columnExists(db, 'sessions', 'source')) {
    exclusions.push("COALESCE(child.source, '') != 'tool'")
  }
  const childFilter = exclusions.length ? `AND ${exclusions.join(' AND ')}` : ''
  return `WITH RECURSIVE edges(parent_id, child_id) AS (
    SELECT parent.id, child.id FROM sessions parent JOIN sessions child ON child.id = (
      SELECT child.id FROM sessions child WHERE child.parent_session_id = parent.id ${childFilter}
      ORDER BY CASE WHEN child.end_reason = 'compression' THEN 0
        WHEN child.ended_at IS NULL THEN 1 ELSE 2 END,
        ${activity('child')} DESC, child.started_at DESC, child.id DESC LIMIT 1)
      WHERE parent.end_reason = 'compression'
  ), chain(root_id, id) AS (
    SELECT s.id, s.id FROM sessions s ${visibleWhere}
    UNION
    SELECT chain.root_id, edges.child_id FROM chain JOIN edges ON edges.parent_id = chain.id
  ) SELECT tip.id, ${activity('tip')} AS updated_at FROM chain
    JOIN sessions tip ON tip.id = chain.id
    WHERE NOT EXISTS (SELECT 1 FROM edges WHERE edges.parent_id = chain.id)
    ORDER BY updated_at DESC LIMIT ?`
}
