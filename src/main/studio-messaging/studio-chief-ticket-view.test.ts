import { describe, expect, it } from 'vitest'
import { chiefTicketView, isChiefAgent } from './studio-chief-ticket-view'

const snapshot = {
  organizationUnits: [
    { kind: 'group', parentId: null, leadRoleId: 'chief' },
    { kind: 'department', parentId: 'root', leadRoleId: 'dev' }
  ],
  roles: [
    { id: 'chief', holders: [{ agentId: 'ceo' }] },
    { id: 'dev', holders: [{ agentId: 'dev1' }] }
  ]
}

const routine = { id: 'routine', kind: 'routine', requester: { kind: 'operator' } }
const other = { id: 'other', kind: 'work', requester: { kind: 'operator' } }
const mine = { id: 'mine', kind: 'work', requester: { kind: 'agent', agentId: 'ceo' } }
const all = [routine, other, mine]

describe('chief ticket view', () => {
  it('shows the 总管 routine runs besides its own tickets', () => {
    expect(isChiefAgent(snapshot, 'ceo')).toBe(true)
    expect(chiefTicketView(all, snapshot, 'ceo').map((t) => t.id)).toEqual(['routine', 'mine'])
  })

  it('leaves other Agents with only the tickets they own', () => {
    expect(isChiefAgent(snapshot, 'dev1')).toBe(false)
    expect(chiefTicketView(all, snapshot, 'dev1')).toEqual([])
  })
})
