import Database from '../sqlite/sync-database'
import { migrateN8nLaunchJournal } from './n8n-launch-journal-migration'
import { migrateOrganizationTaskAdmission } from './organization-task-admission'
import { migrateStudioTickets } from './studio-ticket-store'
import { migrateStudioDirectMessages } from './studio-direct-message-store'

const SCHEMA_VERSION = 19

export type CollaborationDatabase = Database.Database

export function openCollaborationDatabase(path: string): CollaborationDatabase {
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('busy_timeout = 5000')
  migrate(db)
  return db
}

function migrate(db: CollaborationDatabase): void {
  const current = db.pragma('user_version', { simple: true }) as number
  if (current >= SCHEMA_VERSION) {
    return
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const lockedVersion = Number(db.pragma('user_version', { simple: true }))
    if (lockedVersion >= SCHEMA_VERSION) {
      db.exec('COMMIT')
      return
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS wake_requests (
        wake_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        target_agent_id TEXT NOT NULL,
        conversation_key TEXT NOT NULL,
        purpose TEXT NOT NULL,
        correlation_id TEXT NOT NULL,
        causation_id TEXT,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        state TEXT NOT NULL,
        request_json TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      DROP INDEX IF EXISTS idx_wake_single_flight;
      CREATE INDEX idx_wake_single_flight
        ON wake_requests(target_agent_id, conversation_key, state);
      CREATE INDEX IF NOT EXISTS idx_wake_correlation
        ON wake_requests(correlation_id, updated_at);

      CREATE TABLE IF NOT EXISTS collaboration_checkpoints (
        checkpoint_id TEXT PRIMARY KEY,
        stream_kind TEXT NOT NULL,
        stream_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        correlation_id TEXT NOT NULL,
        causation_id TEXT,
        idempotency_key TEXT NOT NULL,
        checkpoint_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(stream_kind, stream_id, sequence),
        UNIQUE(stream_kind, stream_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS idx_checkpoint_correlation
        ON collaboration_checkpoints(correlation_id, created_at);

      CREATE TABLE IF NOT EXISTS workflow_recovery_commands (
        command_id TEXT PRIMARY KEY,
        workflow_run_id TEXT NOT NULL,
        target_node_id TEXT NOT NULL,
        source_checkpoint_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        command_digest TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(source_checkpoint_id, target_node_id)
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_recovery_pending
        ON workflow_recovery_commands(workflow_run_id, updated_at);

      CREATE TABLE IF NOT EXISTS collaboration_references (
        ref_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        reference_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reference_scope
        ON collaboration_references(scope_kind, scope_id, ref_id);

      CREATE TABLE IF NOT EXISTS workflow_result_materializations (
        result_ref_id TEXT PRIMARY KEY,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        value_ref_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_result_materialization_scope
        ON workflow_result_materializations(scope_kind, scope_id, result_ref_id);

      CREATE TABLE IF NOT EXISTS workflow_artifact_metadata (
        artifact_id TEXT PRIMARY KEY,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        artifact_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_artifact_metadata_scope
        ON workflow_artifact_metadata(scope_kind, scope_id, artifact_id);

      CREATE TABLE IF NOT EXISTS collaboration_grants (
        grant_id TEXT PRIMARY KEY,
        subject_agent_id TEXT NOT NULL,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        status TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_grant_subject_scope
        ON collaboration_grants(subject_agent_id, scope_kind, scope_id, status);

      CREATE TABLE IF NOT EXISTS collaboration_approvals (
        approval_id TEXT PRIMARY KEY,
        scope_kind TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        action TEXT NOT NULL,
        status TEXT NOT NULL,
        envelope_json TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_approval_scope
        ON collaboration_approvals(scope_kind, scope_id, status);

      CREATE TABLE IF NOT EXISTS workflow_definition_drafts (
        workflow_id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        definition_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflow_definition_versions (
        workflow_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        definition_json TEXT NOT NULL,
        plan_hash TEXT NOT NULL,
        published_at TEXT NOT NULL,
        PRIMARY KEY(workflow_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_definition_versions_latest
        ON workflow_definition_versions(workflow_id, version DESC);

      CREATE TABLE IF NOT EXISTS workflow_regression_cases (
        case_id TEXT PRIMARY KEY,
        workflow_run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        status TEXT NOT NULL,
        case_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_regression_cases_status
        ON workflow_regression_cases(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_regression_cases_source
        ON workflow_regression_cases(workflow_run_id, node_id);

      CREATE TABLE IF NOT EXISTS workflow_review_contracts (
        contract_id TEXT PRIMARY KEY,
        workflow_run_id TEXT NOT NULL,
        status TEXT NOT NULL,
        contract_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_review_contracts_status
        ON workflow_review_contracts(status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_workflow_review_contracts_run
        ON workflow_review_contracts(workflow_run_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS workflow_review_transition_keys (
        contract_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        operation TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        ref_id TEXT,
        contract_json TEXT NOT NULL,
        PRIMARY KEY(contract_id, idempotency_key)
      );
    `)
    if (lockedVersion < 9) {
      db.exec('ALTER TABLE workflow_review_transition_keys ADD COLUMN expected_draft_ref_id TEXT')
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_review_rounds (
        contract_id TEXT NOT NULL REFERENCES workflow_review_contracts(contract_id),
        round INTEGER NOT NULL CHECK(round BETWEEN 0 AND 2),
        workflow_run_id TEXT NOT NULL UNIQUE,
        idempotency_key TEXT NOT NULL,
        reservation_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY(contract_id, round),
        UNIQUE(contract_id, idempotency_key)
      );
      CREATE TABLE IF NOT EXISTS workflow_review_intents (
        intent_id TEXT PRIMARY KEY,
        contract_id TEXT NOT NULL,
        round INTEGER NOT NULL CHECK(round BETWEEN 0 AND 2),
        status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'dispatched', 'uncertain')),
        idempotency_key TEXT NOT NULL UNIQUE,
        workflow_run_id TEXT UNIQUE,
        creation_json TEXT NOT NULL,
        claim_json TEXT,
        transition_json TEXT,
        intent_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(contract_id, round)
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_review_intents_status
        ON workflow_review_intents(status, updated_at);

      CREATE TABLE IF NOT EXISTS workflow_review_round_inputs (
        workflow_run_id TEXT PRIMARY KEY,
        round INTEGER NOT NULL CHECK(round BETWEEN 0 AND 2),
        round_input_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
    if (lockedVersion < 12) {
      // Why a rebuild: SQLite cannot relax a CHECK constraint in place, and a rework round is
      // the same durable record as round 0, so the bound moves into the row shape instead.
      db.exec(`
        CREATE TABLE workflow_review_intents_v12 (
          intent_id TEXT PRIMARY KEY,
          contract_id TEXT NOT NULL,
          round INTEGER NOT NULL CHECK(round BETWEEN 0 AND 2),
          status TEXT NOT NULL CHECK(status IN ('pending', 'claimed', 'dispatched', 'uncertain')),
          idempotency_key TEXT NOT NULL UNIQUE,
          workflow_run_id TEXT UNIQUE,
          creation_json TEXT NOT NULL,
          claim_json TEXT,
          transition_json TEXT,
          intent_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(contract_id, round)
        );
        INSERT INTO workflow_review_intents_v12
          SELECT intent_id, contract_id, round, status, idempotency_key, workflow_run_id,
                 creation_json, claim_json, transition_json, intent_json, created_at, updated_at
          FROM workflow_review_intents;
        DROP TABLE workflow_review_intents;
        ALTER TABLE workflow_review_intents_v12 RENAME TO workflow_review_intents;
      `)
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS n8n_review_native_admissions (
        request_key TEXT PRIMARY KEY,
        workflow_run_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        admission_json TEXT NOT NULL,
        UNIQUE(workflow_run_id, node_id)
      );
    `)
    db.exec(`
      CREATE TABLE IF NOT EXISTS n8n_review_launches (
        workflow_run_id TEXT PRIMARY KEY,
        intent_id TEXT NOT NULL UNIQUE,
        launch_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
    migrateN8nLaunchJournal(db)
    migrateOrganizationTaskAdmission(db)
    migrateStudioTickets(db)
    migrateStudioDirectMessages(db)
    db.pragma(`user_version = ${SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
