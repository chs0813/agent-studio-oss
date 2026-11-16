import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { runProcess } from '../../src/shared/child-process/run-process'
import { createStudioOrganizationReader } from '../../src/main/organization/studio-organization-reader'
import { createBusinessFixture } from './studio-organization-business-fixture'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { closeOwnedRecoveryApp } from './studio-native-recovery-cleanup'
import { StudioDirectoryGovernanceSchema } from '../../src/shared/managed-agent-directory-types'

it.skipIf(process.env.ORCA_REAL_STUDIO_RUNTIME_RPC_CLI !== '1')(
  'reads and writes the same live organization owner through the compiled CLI and desktop API',
  async () => {
    const directory = z.string().min(1).parse(process.env.STUDIO_RUNTIME_RPC_CLI_OUTPUT)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const fixture = createBusinessFixture(directory)
    const receipt: {
      status: string
      nativeTurnsSent: number
      observations: unknown[]
      finalDirectory?: z.infer<typeof StudioDirectoryGovernanceSchema>
      persistence?: { matchesFinalDirectory: boolean }
      cleanup?: Awaited<ReturnType<typeof closeOwnedRecoveryApp>>
      error?: string
    } = { status: 'running', nativeTurnsSent: 0, observations: [] }
    const save = () =>
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
    const cli = async (method: string, params: unknown) => {
      const result = await runProcess({
        program: process.execPath,
        args: [
          join(process.cwd(), 'out/cli/index.js'),
          'rpc',
          'call',
          '--method',
          method,
          '--params',
          JSON.stringify(params),
          '--json'
        ],
        cwd: fixture.workspace,
        env: {
          ...process.env,
          ELECTRON_RUN_AS_NODE: undefined,
          ORCA_USER_DATA_PATH: fixture.profile,
          ORCA_DEV_USER_DATA_PATH: fixture.profile
        },
        timeoutMs: 30000,
        maxOutputBytes: 128000
      })
      receipt.observations.push({ method, ...result })
      save()
      expect(result.timedOut).toBe(false)
      expect(result.signal).toBeNull()
      return result
    }
    let app
    let failure: unknown
    save()
    try {
      app = await launchBackgroundBusinessApp(fixture.profile)
      const page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.managedAgents))
      await page.locator('[data-project-extension="agent-directory"]').click()
      await page.locator('[data-organization-view="graph"]').click()
      await page.locator('[data-structure-canvas]').waitFor({ state: 'visible' })
      const expected = async () => {
        const data = await page.evaluate(async () => ({
          directory: await window.api.managedAgents.getDirectory(),
          agents: await window.api.managedAgents.list()
        }))
        return createStudioOrganizationReader({
          getManagedAgentDirectory: () => data.directory,
          getManagedAgentInstances: () => data.agents
        })()
      }
      const envelope = z.object({
        ok: z.literal(true),
        result: z.object({ ok: z.literal(true), organization: z.unknown() }),
        _meta: z.object({ runtimeId: z.string().min(1) })
      })
      const first = await cli('studio.organization.read', {})
      expect(first.code).toBe(0)
      const initial = envelope.parse(JSON.parse(first.stdout))
      expect(initial.result.organization).toEqual(await expected())
      const writeEnvelope = z.object({
        ok: z.literal(true),
        result: z.object({
          ok: z.literal(true),
          directory: StudioDirectoryGovernanceSchema.strip()
        }),
        _meta: z.object({ runtimeId: z.string().min(1) })
      })
      const directoryCall = async (method: string, params: unknown) => {
        const reply = await cli(method, params)
        expect(reply.code).toBe(0)
        const parsed = writeEnvelope.parse(JSON.parse(reply.stdout))
        expect(parsed._meta.runtimeId).toBe(initial._meta.runtimeId)
        // IPC adds access observations; compare the original stored configuration only.
        expect(await page.evaluate(() => window.api.managedAgents.getDirectory())).toMatchObject(
          parsed.result.directory
        )
        return parsed.result.directory
      }
      const beforeCreate = await directoryCall('studio.organization.directory', {})
      const created = await directoryCall('studio.organization.saveRole', {
        expectedRevision: beforeCreate.revision,
        name: 'CLI live owner acceptance',
        responsibilities: 'An isolated configurable role.'
      })
      const roleId = z
        .string()
        .min(1)
        .parse(created.roles.find((entry) => entry.name === 'CLI live owner acceptance')?.id)
      await directoryCall('studio.organization.saveProfile', {
        agentId: fixture.ids[0],
        expectedRevision:
          created.profiles.find((entry) => entry.agentId === fixture.ids[0])?.revision ?? 0,
        assignments: [{ projectId: null, roleIds: [roleId], responsibilities: 'Fixture read' }]
      })
      const changed = await cli('studio.organization.read', {})
      expect(changed.code).toBe(0)
      const current = envelope.parse(JSON.parse(changed.stdout))
      expect(current._meta.runtimeId).toBe(initial._meta.runtimeId)
      expect(current.result.organization).toEqual(await expected())
      expect(current.result.organization).not.toEqual(initial.result.organization)
      const role = await cli('studio.organization.resolveRole', { roleId, projectId: null })
      expect(role.code).toBe(0)
      expect(JSON.parse(role.stdout)).toMatchObject({
        ok: true,
        result: { ok: true, agentId: fixture.ids[0] },
        _meta: { runtimeId: initial._meta.runtimeId }
      })
      const beforeWrite = await directoryCall('studio.organization.directory', {})
      const roleWrite = {
        id: roleId,
        expectedRevision: beforeWrite.revision,
        name: 'CLI configured custom role',
        responsibilities: 'A user-configurable responsibility from the original owner.'
      }
      const writtenRole = await cli('studio.organization.saveRole', roleWrite)
      expect(writtenRole.code).toBe(0)
      const roleReply = writeEnvelope.parse(JSON.parse(writtenRole.stdout))
      const afterRole = await directoryCall('studio.organization.directory', {})
      // IPC read adds the existing access projection; the persisted writer response must match it.
      expect(afterRole).toMatchObject(roleReply.result.directory)
      expect(roleReply._meta.runtimeId).toBe(initial._meta.runtimeId)
      expect(afterRole.roles.find((entry) => entry.id === roleId)).toMatchObject({
        name: roleWrite.name,
        responsibilities: roleWrite.responsibilities
      })
      const staleRole = await cli('studio.organization.saveRole', roleWrite)
      expect(staleRole.code).not.toBe(0)
      expect(JSON.parse(staleRole.stdout)).toMatchObject({
        ok: false,
        error: { message: 'managed_agent_directory_revision_conflict' }
      })
      expect(await page.evaluate(() => window.api.managedAgents.getDirectory())).toMatchObject(
        roleReply.result.directory
      )
      const agentId = fixture.ids[0]
      const profileWrite = {
        agentId,
        expectedRevision:
          afterRole.profiles.find((entry) => entry.agentId === agentId)?.revision ?? 0,
        assignments: [
          { projectId: null, roleIds: [roleId], responsibilities: 'CLI configured assignment' }
        ]
      }
      const writtenProfile = await cli('studio.organization.saveProfile', profileWrite)
      expect(writtenProfile.code).toBe(0)
      const profileReply = writeEnvelope.parse(JSON.parse(writtenProfile.stdout))
      const afterProfile = await directoryCall('studio.organization.directory', {})
      expect(afterProfile).toMatchObject(profileReply.result.directory)
      expect(profileReply._meta.runtimeId).toBe(initial._meta.runtimeId)
      expect(afterProfile.profiles.find((entry) => entry.agentId === agentId)).toMatchObject({
        assignments: profileWrite.assignments,
        revision: profileWrite.expectedRevision + 1
      })
      const staleProfile = await cli('studio.organization.saveProfile', profileWrite)
      expect(staleProfile.code).not.toBe(0)
      expect(JSON.parse(staleProfile.stdout)).toMatchObject({
        ok: false,
        error: { message: 'managed_agent_profile_revision_conflict' }
      })
      expect(await page.evaluate(() => window.api.managedAgents.getDirectory())).toMatchObject(
        profileReply.result.directory
      )
      const withWorker = await directoryCall('studio.organization.saveRole', {
        expectedRevision: afterProfile.revision,
        name: 'CLI configurable worker',
        responsibilities: 'A configurable subordinate role, independent of provider or model.'
      })
      const workerRoleId = z
        .string()
        .min(1)
        .parse(withWorker.roles.find((entry) => entry.name === 'CLI configurable worker')?.id)
      const rootUnitId =
        withWorker.organizationUnits?.find((entry) => entry.kind === 'group')?.id ??
        `group-${roleId}`
      const teamUnitId = `team-${roleId}`
      const structureWrite = {
        expectedRevision: withWorker.revision,
        organizationUnits: [
          ...(withWorker.organizationUnits?.length
            ? withWorker.organizationUnits
            : [{ id: rootUnitId, name: 'CLI acceptance group', kind: 'group', parentId: null }]),
          { id: teamUnitId, name: 'CLI configured team', kind: 'team', parentId: rootUnitId }
        ],
        roles: withWorker.roles.map((entry) =>
          entry.id === workerRoleId
            ? {
                ...entry,
                organizationUnitId: teamUnitId,
                managerRoleId: roleId,
                primaryAgentId: fixture.ids[1]
              }
            : entry
        ),
        structurePositions: [
          ...(withWorker.structurePositions ?? []),
          { kind: 'unit', id: teamUnitId, x: 80, y: 140 },
          { kind: 'role', id: workerRoleId, x: 120, y: 250 }
        ],
        appointments: [{ roleId: workerRoleId, projectId: null, agentIds: [fixture.ids[1]] }]
      }
      const structured = await directoryCall('studio.organization.saveStructure', structureWrite)
      expect(structured.roles.find((entry) => entry.id === workerRoleId)).toMatchObject({
        organizationUnitId: teamUnitId,
        managerRoleId: roleId,
        primaryAgentId: fixture.ids[1]
      })
      expect(
        structured.profiles.find((entry) => entry.agentId === fixture.ids[1])?.assignments
      ).toContainEqual({ projectId: null, roleIds: [workerRoleId], responsibilities: '' })
      await expect
        .poll(() => page.locator(`[data-structure-node="role:${workerRoleId}"]`).textContent())
        .toContain('CLI configurable worker')
      await page.screenshot({ path: join(directory, 'cli-configured-structure.png') })
      const staleStructure = await cli('studio.organization.saveStructure', structureWrite)
      expect(staleStructure.code).not.toBe(0)
      expect(JSON.parse(staleStructure.stdout)).toMatchObject({
        ok: false,
        error: { message: 'managed_agent_directory_revision_conflict' }
      })
      const relationshipWrite = {
        expectedRevision: structured.revision,
        projectId: null,
        positions: fixture.ids.map((agentId, index) => ({
          agentId,
          x: index * 120,
          y: index * 80
        })),
        relations: [
          {
            id: 'cli-reports-to',
            kind: 'reports-to',
            sourceAgentId: fixture.ids[1],
            targetAgentId: fixture.ids[0],
            active: true
          },
          {
            id: 'cli-collaboration',
            kind: 'collaborates-with',
            sourceAgentId: fixture.ids[1],
            targetAgentId: fixture.ids[2],
            active: true
          }
        ]
      }
      const related = await directoryCall('studio.organization.saveOrganization', relationshipWrite)
      expect(
        related.organizationViews?.find((entry) => entry.projectId === null)?.relations
      ).toEqual(relationshipWrite.relations)
      const staleRelationship = await cli('studio.organization.saveOrganization', relationshipWrite)
      expect(staleRelationship.code).not.toBe(0)
      expect(JSON.parse(staleRelationship.stdout)).toMatchObject({
        ok: false,
        error: { message: 'managed_agent_directory_revision_conflict' }
      })
      const invalidStructure = await cli('studio.organization.saveStructure', {
        ...structureWrite,
        expectedRevision: related.revision,
        appointments: [
          { roleId: workerRoleId, projectId: null, agentIds: ['missing-cli-fixture-agent'] }
        ]
      })
      expect(invalidStructure.code).not.toBe(0)
      expect(JSON.parse(invalidStructure.stdout)).toMatchObject({
        ok: false,
        error: { message: 'managed_agent_structure_agent_not_found' }
      })
      receipt.finalDirectory = await directoryCall('studio.organization.directory', {})
      expect(receipt.finalDirectory).toEqual(related)
      const finalRead = await cli('studio.organization.read', {})
      expect(finalRead.code).toBe(0)
      expect(envelope.parse(JSON.parse(finalRead.stdout)).result.organization).toEqual(
        await expected()
      )
      const refused = await cli('studio.unregisteredAcceptanceMethod', {})
      expect(refused.code).not.toBe(0)
      expect(JSON.parse(refused.stdout)).toMatchObject({
        ok: false,
        error: { code: expect.any(String) }
      })
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().every((window) => !window.isVisible())
        )
      ).toBe(true)
      receipt.status = 'passed'
    } catch (error) {
      failure = error
      receipt.status = 'failed'
      receipt.error = error instanceof Error ? error.message : String(error)
    } finally {
      if (app) {
        receipt.cleanup = await closeOwnedRecoveryApp(app)
        if (receipt.cleanup.exitCode !== 0 || receipt.cleanup.forced) {
          failure ??= new Error('CLI acceptance app did not exit cleanly')
          receipt.status = 'failed'
        }
      }
      if (receipt.status === 'passed' && receipt.finalDirectory) {
        const persisted = z
          .object({ studioDirectoryGovernance: StudioDirectoryGovernanceSchema })
          .parse(
            JSON.parse(
              readFileSync(join(fixture.profile, 'profiles/local-default/orca-data.json'), 'utf8')
            )
          )
        expect(persisted.studioDirectoryGovernance).toEqual(receipt.finalDirectory)
        receipt.persistence = { matchesFinalDirectory: true }
      }
      save()
    }
    if (failure) {
      throw failure
    }
  },
  150000
)
