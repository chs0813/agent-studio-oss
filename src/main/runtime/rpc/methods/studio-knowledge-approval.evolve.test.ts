import { runProcess } from '../../../../shared/child-process/run-process'
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import { StudioKnowledgeApprovalSchema } from '../../../../shared/studio-knowledge-approval'
import { RoomV2Repository } from '../../../room-v2/room-v2-repository'
import { StudioApprovalQueue } from '../../../studio-messaging/studio-approval-queue'
import { readStudioKnowledgeApprovalDecision } from '../../../studio-messaging/studio-knowledge-approval'
import { OrcaRuntimeService } from '../../orca-runtime'
import { OrcaRuntimeRpcServer } from '../../runtime-rpc'

async function run(program: string, args: string[], options: { cwd?: string } = {}) {
  const result = await runProcess({
    program,
    args,
    ...options,
    timeoutMs: 15_000,
    maxOutputBytes: 1_048_576
  })
  expect(result.code).toBe(0)
  expect(result.timedOut).toBe(false)
  return result
}
const evolveRoot = process.env.EVOLVE_INTEGRATION_ROOT
const python = process.env.EVOLVE_INTEGRATION_PYTHON

// This cross-repository check needs the configured Evolve checkout and Python runtime.
it.runIf(!!evolveRoot && !!python && process.platform !== 'win32')(
  'uses the real authenticated Studio CLI and original operator event to promote only approved fixture knowledge',
  async () => {
    if (!evolveRoot || !python) {
      throw new Error('integration_configuration_missing')
    }
    const base = mkdtempSync(join(tmpdir(), 'ea-'))
    const userDataPath = base
    const wrapper = join(base, 'studio-cli')
    const repository = new RoomV2Repository(':memory:')
    const now = new Date().toISOString()
    repository.createRoom({
      schemaVersion: 2,
      id: 'room',
      idempotencyKey: 'room',
      kind: 'group',
      title: 'fixture',
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'fixture' },
      createdAt: now,
      updatedAt: now
    })
    repository.putMember({
      schemaVersion: 2,
      roomId: 'room',
      agentId: 'fixture',
      role: 'member',
      status: 'active',
      joinedAt: now
    })
    const queue = new StudioApprovalQueue({
      repository,
      describeAgent: (id) => id,
      deliver: vi.fn(async () => {})
    })
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(null),
      userDataPath,
      readStudioKnowledgeApproval: ({ roomId, attentionId }) =>
        readStudioKnowledgeApprovalDecision(repository, roomId, attentionId)
    })
    try {
      const prepared = await run(
        python,
        [
          '-c',
          `
import json,sys
from pathlib import Path
from evolve import config,index,store
cfg=config.load()
cli=cfg['studio']['cli']
cfg['paths']={k:Path(sys.argv[1])/k for k in cfg['paths']}
cfg['paths']['vault'].mkdir(parents=True)
cfg['paths']['workspace'].mkdir()
body='## 场景\\n审批接口。\\n## 做法\\n按原决定生效。\\n## 怎么验证\\n回查operator。\\n## 不适用于\\n调用者自报。'
items=[]
for n in range(3):
 identity=store.propose(cfg,{'type':'method','title':'Native fixture '+str(n),'scope':'global','systems':[],'signature':'native-approval-'+str(n),'evidence':[],'supersedes':None,'body':body})
 note,text,revision=store.find(cfg,identity,with_revision=True)
 items.append({'knowledgeId':identity,'sourceRevision':revision,'action':'active','snapshot':{'metadata':note,'body':text}})
index.update(cfg)
print(json.dumps({'cli':cli,'paths':{k:str(v) for k,v in cfg['paths'].items()},'items':items}))
`,
          base
        ],
        { cwd: evolveRoot }
      )
      const fixture = z
        .object({
          cli: z.string(),
          paths: z.record(z.string(), z.string()),
          items: z.array(StudioKnowledgeApprovalSchema).length(3)
        })
        .parse(JSON.parse(prepared.stdout))
      writeFileSync(
        wrapper,
        `#!${python}\nimport os,sys\nos.environ['ORCA_USER_DATA_PATH']=${JSON.stringify(userDataPath)}\nos.execv(${JSON.stringify(fixture.cli)},[${JSON.stringify(fixture.cli)},*sys.argv[1:]])\n`
      )
      chmodSync(wrapper, 0o700)
      await server.start()
      for (const [n, knowledge] of fixture.items.entries()) {
        const entry = queue.requestKnowledgeOperator(
          'room',
          knowledge,
          n === 1 ? 'decline' : 'approve'
        )
        queue.decide({
          roomId: 'room',
          attentionId: entry.attentionId,
          decision: n === 1 ? 'decline' : 'approve'
        })
        const ref = `studio://approval/room/${entry.attentionId}`
        const applied = await run(
          python,
          [
            '-c',
            `
import io,json,sys
from pathlib import Path
from evolve import api,config,store,events
cfg=config.load()
cfg['paths']={k:Path(v) for k,v in json.loads(sys.argv[1]).items()}
cfg['studio']['cli']=sys.argv[2]
config.load=lambda:cfg
identity,reference,scenario=sys.argv[3:6]
if scenario=='changed':
 note,text,revision=store.find(cfg,identity,with_revision=True)
 store.write(cfg,{**note,'title':note['title']+' changed'},text,expected=revision)
sys.argv=['evolve','set_status']
sys.stdin=io.TextIOWrapper(io.BytesIO(json.dumps({'knowledge_id':identity,'status':'active','approval_ref':reference,'decided_by':'user'}).encode()),encoding='utf-8')
code=api.main()
if code==0:
 sys.stdin=io.TextIOWrapper(io.BytesIO(json.dumps({'knowledge_id':identity,'status':'active','approval_ref':reference,'decided_by':'user'}).encode()),encoding='utf-8')
 assert api.main()==0
connection=events.connect(cfg,readonly=True)
count=connection.execute('SELECT count(*) FROM approvals WHERE knowledge_id=?',(identity,)).fetchone()[0]
connection.close()
print(json.dumps({'code':code,'status':store.find(cfg,identity)[0]['status'],'approval_count':count}))
`,
            JSON.stringify(fixture.paths),
            wrapper,
            knowledge.knowledgeId,
            ref,
            n === 2 ? 'changed' : 'original'
          ],
          { cwd: evolveRoot }
        )
        const lines = applied.stdout.trim().split('\n')
        expect(JSON.parse(lines.at(-1) ?? '')).toEqual(
          n === 0
            ? { code: 0, status: 'active', approval_count: 1 }
            : { code: 2, status: 'candidate', approval_count: 0 }
        )
      }
    } finally {
      await server.stop()
      repository.close()
      rmSync(base, { recursive: true, force: true })
    }
  },
  20_000
)
