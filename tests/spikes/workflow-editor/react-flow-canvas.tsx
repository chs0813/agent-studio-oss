import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  Handle,
  Position,
  useNodesState,
  useEdgesState,
  useReactFlow,
  addEdge,
  type NodeProps,
  type Connection
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { createFixture, fromCanvas, toCanvas } from './adapter'
import { lifecycle } from './lifecycle'

function NodeView({ id, data }: NodeProps) {
  return (
    <div className="spike-node">
      {(data.inputs as string[]).map((port) => (
        <Handle key={port} id={port} type="target" position={Position.Left} />
      ))}
      <span>{id}</span>
      {(data.outputs as string[]).map((port) => (
        <Handle key={port} id={port} type="source" position={Position.Right} />
      ))}
    </div>
  )
}
const nodeTypes = { studio: NodeView }

function Editor({ count, dark }: { count: number; dark?: boolean }) {
  const definition = useMemo(() => createFixture(count), [count])
  const scene = useMemo(() => toCanvas(definition), [definition])
  const initialNodes = useMemo(
    () =>
      scene.nodes.map((node) => ({
        id: node.id,
        type: 'studio',
        position: node.meta!.position!,
        data: {
          definition: node.data.definition,
          inputs: [
            ...new Set(
              scene.edges
                .filter((edge) => edge.targetNodeID === node.id)
                .map((edge) => String(edge.targetPortID))
            )
          ],
          outputs: [
            ...new Set(
              scene.edges
                .filter((edge) => edge.sourceNodeID === node.id)
                .map((edge) => String(edge.sourcePortID))
            )
          ]
        }
      })),
    [scene]
  )
  const initialEdges = useMemo(
    () =>
      scene.edges.map((edge) => ({
        id: edge.data.studioEdgeId as string,
        source: edge.sourceNodeID,
        target: edge.targetNodeID,
        sourceHandle: String(edge.sourcePortID),
        targetHandle: String(edge.targetPortID)
      })),
    [scene]
  )
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)
  const { fitView } = useReactFlow()
  const [message, setMessage] = useState(`${count} 个节点已加载`)
  const [exported, setExported] = useState('')
  useEffect(() => {
    lifecycle.initialized++
    return () => {
      lifecycle.disposed++
    }
  }, [])
  const connect = useCallback(
    (connection: Connection) =>
      setEdges((current) => addEdge({ ...connection, id: crypto.randomUUID() }, current)),
    [setEdges]
  )
  return (
    <section className="spike-workspace">
      <div className="spike-toolbar">
        <button
          onClick={() => {
            const start = performance.now()
            try {
              const restored = fromCanvas(definition, {
                nodes: nodes.map((node) => ({
                  id: node.id,
                  type: node.data.definition.type,
                  data: { definition: node.data.definition },
                  meta: { position: node.position }
                })),
                edges: edges.map((edge) => ({
                  sourceNodeID: edge.source,
                  targetNodeID: edge.target,
                  sourcePortID: edge.sourceHandle ?? undefined,
                  targetPortID: edge.targetHandle ?? undefined,
                  data: { studioEdgeId: edge.id }
                }))
              })
              const json = JSON.stringify(restored)
              if (JSON.stringify(fromCanvas(restored, toCanvas(restored))) !== json) {
                throw new Error('Edited definition did not round-trip')
              }
              setExported(json)
              setMessage(
                `验证 ${restored.nodes.length} 节点 / ${restored.edges.length} 连线，${Math.round(performance.now() - start)} ms`
              )
            } catch (error) {
              setMessage(`校验失败：${String(error)}`)
            }
          }}
        >
          验证往返
        </button>
        <button onClick={() => fitView({ duration: 0 })}>适应画布</button>
        <button
          onClick={() => {
            setNodes(initialNodes)
            setEdges(initialEdges)
          }}
        >
          恢复样例
        </button>
        <span aria-label="连线数量">{edges.length} 条连线</span>
        <output role="status">{message}</output>
      </div>
      <details>
        <summary>查看导出定义</summary>
        <textarea aria-label="导出的图定义" readOnly value={exported} />
      </details>
      <ReactFlow
        className="spike-canvas"
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={connect}
        colorMode={dark ? 'dark' : 'light'}
        onlyRenderVisibleElements
        deleteKeyCode={null}
      />
    </section>
  )
}
export function Canvas(props: { count: number; dark?: boolean }) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  )
}
