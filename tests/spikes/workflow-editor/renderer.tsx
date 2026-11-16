import './schema-runtime'
import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Canvas } from './flowgram-canvas'
import { lifecycle } from './lifecycle'
import './style.css'

function App() {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(6)
  const [dark, setDark] = useState(false)
  return (
    <main className={dark ? 'dark spike-shell' : 'spike-shell'}>
      <aside>
        <h1>Workflow W1 验证</h1>
        <p>独立画布；不连接 Studio 数据、Agent 或执行引擎。</p>
        <button onClick={() => setOpen(!open)}>{open ? '关闭画布' : '打开画布'}</button>
        <button disabled={open} onClick={() => setCount(count === 6 ? 500 : 6)}>
          节点规模：{count}
        </button>
        <button onClick={() => setDark(!dark)}>切换主题</button>
        <label>
          模拟聊天输入
          <input aria-label="模拟聊天输入" defaultValue="不应被画布快捷键删除" />
        </label>
        <button
          onClick={() =>
            (document.querySelector('#lifecycle')!.textContent = JSON.stringify(lifecycle))
          }
        >
          读取生命周期
        </button>
        <code id="lifecycle" />
      </aside>
      {open ? <Canvas count={count} dark={dark} /> : <p role="status">画布已关闭</p>}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
