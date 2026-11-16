#!/usr/bin/env node
import { readFileSync } from 'node:fs'

// Emit reviewable tool calls only. This planner never modifies Studio data.
try {
  const snapshot = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const defaults = [
    { name: /中[書书]省/, system: 'claude', tier: 'strong' },
    { name: /[門门]下省/, system: 'codex', tier: 'strong' },
    { name: /[欽钦]天[監监]/, system: 'hermes', tier: 'standard' }
  ]
  const calls = defaults.map((entry) => {
    const roles = snapshot.roles.filter((role) => entry.name.test(role.name))
    if (roles.length !== 1) {
      throw new Error(`Expected one post for ${entry.system}`)
    }
    const role = roles[0]
    const holders = snapshot.agents.flatMap((agent) =>
      agent.system === entry.system && !agent.disabled
        ? agent.assignments
            .filter((assignment) => assignment.roleIds.includes(role.id))
            .map((assignment) => ({ agentId: agent.agentId, projectId: assignment.projectId }))
        : []
    )
    if (holders.length !== 1) {
      throw new Error(`Expected one holder for ${role.id}`)
    }
    return {
      tool: 'studio_set_post_tier',
      arguments: { roleId: role.id, ...holders[0], tier: entry.tier }
    }
  })
  console.log(JSON.stringify(calls, null, 2))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
