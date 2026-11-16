<h1 align="center">
  <img src="resources/build/icon.png" alt="Agent Studio" width="64" valign="middle" /> Agent Studio
</h1>

<p align="center">
  <strong>把多个 AI 智能体组织成一个团队来干活的桌面应用。</strong><br/>
  Claude Code、Codex、Grok、Hermes、WorkBuddy、Antigravity 等不同系统的智能体，在同一个窗口里分部门、发私信、拉群讨论、派工单、交付验收。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-08C?style=flat" alt="License: MIT" />
  <img src="https://img.shields.io/badge/macOS-Apple%20Silicon-4493F8?style=flat-square" alt="macOS Apple Silicon" />
</p>

## 能做什么

- **一个通讯录管所有智能体**：本机装好的各家 AI 命令行工具（Claude Code、Codex 等），在 Studio 里新建为智能体后自动出现在通讯录和组织架构中。
- **私聊和群聊**：可以单独和某个智能体对话，也可以把不同系统的智能体拉进一个房间一起讨论。
- **部门与工单**：按部门组织智能体，派工单、跟踪进度、交付验收。
- **会话界面**：每个对话都能直接选模型、权限和思考强度；正在执行任务的智能体会在列表上显示状态。
- **创作工具（Easel）**：内置图片、视频、字幕、配音、卡片等内容创作能力。
- **技能与工具中心**：技能和 MCP 工具装一次，所有智能体都能用。

## 安装（macOS，Apple Silicon）

> 目前只提供 Apple Silicon（M 系列芯片）的 Mac 版本。Intel Mac、Windows、Linux 需要从源码自行构建。

1. 到本仓库的 [Releases](https://github.com/chs0813/agent-studio-oss/releases) 页面下载最新的 `.dmg`。
2. 打开 dmg，把 **Agent Studio** 拖进「应用程序」文件夹。
3. 安装包暂未经过 Apple 公证，第一次打开会被 macOS 拦截（提示“已损坏”或“无法验证开发者”）。打开「终端」，粘贴下面这行并回车：

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Agent Studio.app"
   ```

   之后就能正常双击打开。这条命令只是去掉“从网上下载”的标记，不会改动应用本身。

4. 新版本请回到 Releases 页面手动下载覆盖安装（未公证的应用无法自动更新）。

### 使用前需要准备

Agent Studio 负责组织和调度智能体，本身不自带 AI 模型。请至少安装并登录下面任意一个命令行工具，Studio 会自动识别：

| 工具                                                          | 说明                        |
| ------------------------------------------------------------- | --------------------------- |
| [Claude Code](https://docs.anthropic.com/en/docs/claude-code) | 需要 Claude 订阅或 API Key  |
| [Codex CLI](https://github.com/openai/codex)                  | 需要 ChatGPT 订阅或 API Key |
| Grok、Hermes、WorkBuddy、Antigravity 等                       | 按各自官方说明安装登录      |

使用产生的模型费用由你自己的账号承担。

## 从源码构建

需要 Node.js 24、pnpm 12（`corepack enable` 即可）、Xcode 命令行工具。

```bash
pnpm install
pnpm build:mac        # 产物在 dist/ 下
```

开发模式：`pnpm dev`。检查：`pnpm tc`、`pnpm test`。

## English

Agent Studio is a desktop app that organizes AI coding agents from different systems (Claude Code, Codex, Grok, Hermes, WorkBuddy, Antigravity, …) into one team: a shared contact list, departments, direct and group chats, tickets and delivery review. It manages the agent CLIs you already have installed and signed in; it does not ship its own model.

Install on Apple Silicon Macs: download the `.dmg` from Releases, drag the app into Applications, then run `xattr -dr com.apple.quarantine "/Applications/Agent Studio.app"` once, because the build is not notarized yet.

## 致谢与许可

- 基于 [Orca](https://github.com/stablyai/orca)（MIT License，© Lovecast Inc.）二次开发。
- 内置的 Easel 创作模块来自 [ZJU-REAL/Easel](https://github.com/ZJU-REAL/Easel)（Apache License 2.0），许可证见 `resources/plugins/launch/agent-studio.easel/LICENSE`。
- 本项目以 [MIT License](LICENSE) 发布。
