import { useMemo, useRef, useState } from 'react'
import {
  EditorRenderer,
  FreeLayoutEditorProvider,
  WorkflowNodeRenderer,
  type FreeLayoutProps,
  type WorkflowNodeProps,
  type WorkflowJSON
} from '@flowgram.ai/free-layout-editor'
import '@flowgram.ai/free-layout-editor/index.css'
import { createFixture, fromCanvas, NODE_TYPES, toCanvas } from './adapter'
import { lifecycle } from './lifecycle'

type FlowgramContext = {
  document: { toJSON: () => WorkflowJSON }
  tools: { fitView: (animate?: boolean) => void }
}

function NodeView({ node }: WorkflowNodeProps) {
  return (
    <WorkflowNodeRenderer node={node} className="spike-node">
      <span>{node.id}</span>
    </WorkflowNodeRenderer>
  )
}

export function Canvas({ count }: { count: number; dark?: boolean }) {
  const context = useRef<FlowgramContext | null>(null)
  const definition = useMemo(() => createFixture(count), [count])
  const [message, setMessage] = useState('画布初始化')
  const props = useMemo<FreeLayoutProps>(
    () => ({
      initialData: toCanvas(definition),
      background: false,
      readonly: false,
      nodeEngine: { enable: false },
      history: { enable: true },
      nodeRegistries: NODE_TYPES.map((type) => ({
        type,
        meta: {
          defaultPorts: [
            { type: 'input', portID: 'in' },
            { type: 'output', portID: 'out' }
          ]
        }
      })),
      materials: { renderDefaultNode: NodeView },
      onInit(ctx) {
        context.current = ctx
        lifecycle.initialized++
      },
      onAllLayersRendered() {
        setMessage(`${count} 个节点已加载`)
      },
      onDispose() {
        context.current = null
        lifecycle.disposed++
      }
    }),
    [definition, count]
  )

  return (
    <section className="spike-workspace">
      <div className="spike-toolbar">
        <button
          onClick={() => {
            const started = performance.now()
            try {
              const restored = fromCanvas(definition, context.current!.document.toJSON())
              setMessage(
                `验证 ${restored.nodes.length} 节点 / ${restored.edges.length} 连线，${Math.round(performance.now() - started)} ms`
              )
            } catch (error) {
              setMessage(`校验失败：${String(error)}`)
            }
          }}
        >
          验证往返
        </button>
        <button onClick={() => context.current?.tools.fitView(false)}>适应画布</button>
        <output role="status">{message}</output>
      </div>
      <FreeLayoutEditorProvider {...props}>
        <EditorRenderer className="spike-canvas" />
      </FreeLayoutEditorProvider>
    </section>
  )
}
