# Clawd on Desk × Hanako Bridge

将 Hanako 的 session 生命周期事件转发到 Clawd on Desk 桌面宠物，让螃蟹实时反映 Hanako 的工作状态。

## 背景

Clawd on Desk 是一个 Electron 桌面宠物，通过 HTTP 端点接收 AI Agent 的状态更新，驱动 12 种动画（idle、thinking、typing、building、juggling 等）。它已有 Claude Code、Codex、Hermes Agent 等 17+ 个 Agent 的集成。

Hanako 是基于 EventBus 的 Agent 平台，session 事件通过 `bus.subscribe` 暴露给插件。本插件桥接两者。

## 架构

```
Hanako EventBus                    Clawd on Desk
┌──────────────┐                  ┌──────────────┐
│ session_user │   HTTP POST      │              │
│ _message     │──────────────→   │  /state      │
│              │  + svg override  │  端点        │
│ message_     │──────────────→   │              │
│ update       │   127.0.0.1      │  动画选择    │
│ (tool_start, │   :23333         │  (svg 旁路)  │
│  text_delta) │                  │              │
│              │                  └──────────────┘
└──────────────┘
```

## 核心机制：SVG 覆盖

Clawd 的 `/state` 端点支持 `svg` 字段。提供时，Clawd **跳过 session 计数逻辑，直接使用指定的 SVG 动画**。

这意味着：
- 不需要伪造 session 来触发分层动画
- 不需要心跳保活
- 不污染 Clawd 的 Dashboard / HUD
- 动画选择完全由插件控制

```javascript
// server-route-state.js 关键逻辑
if (svg) {
  ctx.setState(state, svg);   // 绕过 session 追踪
} else {
  ctx.updateSession(sid, state, event, ...);  // 正常 session 逻辑
}
```

## 事件映射

| Hanako 事件 | 条件 | Clawd state | SVG 动画 |
|---|---|---|---|
| `session_user_message` | 用户发消息 | thinking | clawd-working-thinking.svg |
| `message_update` type=`thinking_start` | 模型开始思考 | thinking | clawd-working-thinking.svg |
| `message_update` type=`text_delta` | 模型输出文本 | working | 按负载分层 |
| `message_update` type=`tool_start` | 工具调用开始 | working/juggling | 按负载分层 / clawd-headphones-groove.svg |
| `message_update` type=`tool_end` | 工具成功 | working | 按负载分层 |
| `message_update` type=`tool_end` | success=false | error | clawd-error.svg |
| `session_status` isStreaming=false | 回复结束 | attention | clawd-happy.svg |
| `session_created` | 新会话 | idle | (Clawd 默认) |
| `session_compact` | 压缩上下文 | sweeping | clawd-working-sweeping.svg |
| 60s 无事件 | 用户离开 | — | Sleeping (Clawd 客户端超时) |

## 工作负载分层

通过 `totalToolCalls` 计数器追踪工具调用次数，跨过阈值时通过 `svg` 字段强制切换动画：

| 工具调用次数 | 工作负载 | SVG 动画 |
|---|---|---|
| 1-10 | 轻量 | clawd-working-typing.svg |
| 11-20 | 中等 | clawd-headphones-groove.svg |
| 21+ | 重度 | clawd-working-building.svg |

子代理（subagent）使用独立的 juggling 动画：
- 1 个子代理 → clawd-headphones-groove.svg
- 2+ 个子代理 → clawd-working-juggling.svg

## 插件规格

### 类型

Full-access 插件（需要 EventBus 订阅）。

### 文件结构

```
clawd-hana-bridge/
├── manifest.json      # 插件清单
├── index.js           # 生命周期 + EventBus + SVG 覆盖 + HTTP
├── package.json       # 元数据，零依赖
├── PLAN.md            # 本文件
└── README.md          # 使用说明
```

### 状态管理

```javascript
// 内部状态（无外部依赖）
let cachedPort = null;        // 上次成功的 Clawd 端口
let noServerUntil = 0;        // 冷却期截止时间
let lastPushedKey = null;     // 去重 key
let totalToolCalls = 0;       // 全局工具调用计数
let activeSubagents = 0;      // 活跃子代理计数
let currentWorkloadTier = 'typing'; // 当前负载层级
```

### 端口发现

Clawd 监听 `127.0.0.1:23333`（端口范围 23333-23337）。插件探测端口并缓存，失败后 2s 冷却。

### 不做的事

- **不做权限审批**：Hanako 的访问模式在 UI 层处理（Clawd 的 PermissionRequest 不适用）
- **不做 terminal focus**：Hanako 是桌面应用，不是 CLI
- **不做 PWA 伴侣**：Clawd 自带
- **不做声音效果**：Clawd 自带
- **不做 WorktreeCreate**：Hanako 无 worktree 概念
- **不做假 session**：用 SVG 覆盖替代，更干净

## 能力矩阵

| Clawd 状态 | 动画 | Hanako 可映射 | 事件源 |
|---|---|---|---|
| idle | 眼球跟踪 | ✅ | 默认状态 |
| thinking | 思考泡泡 | ✅ | session_user_message / thinking_start |
| working（typing）| 打字 | ✅ | text_delta / tool_start（1-10 次）|
| working（headphones）| 耳机律动 | ✅ | tool_start（11-20 次）|
| working（building）| 建造 | ✅ | tool_start（21+ 次）|
| juggling（1 子代理）| 耳机律动 | ✅ | tool_start name 含 subagent |
| juggling（2+ 子代理）| 三球杂耍 | ✅ | 累加 subagent 计数 |
| error | 报错 | ✅ | tool_end success=false |
| attention | 开心 | ✅ | session_status isStreaming=false |
| sweeping | 扫地 | ✅ | session_compact |
| notification | 警报 | ❌ | Hanako 权限走 UI |
| carrying | 搬箱子 | ❌ | Hanako 无 worktree |
| sleeping | 睡眠 | — | Clawd 客户端 60s 超时 |
| SessionEnd | 删除会话 | ⚠️ | 无显式事件，合并到 attention |

## 实施步骤

1. ✅ 写计划文档（本文件）
2. ✅ 创建 `manifest.json`
3. ✅ 写 `index.js` 核心逻辑（SVG 覆盖方案）
4. ✅ 写 `package.json` 和 `README.md`
5. ✅ 本地 `plugin.dev.install` + 激活测试
6. 🔲 实际使用验证：发消息 → 看螃蟹动画响应

## 参考

- [Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk)
- [Hermes Plugin](https://github.com/rullerzhou-afk/clawd-on-desk/tree/main/hooks/hermes-plugin)（参考实现）
- [State Mapping](https://github.com/rullerzhou-afk/clawd-on-desk/blob/main/docs/guides/state-mapping.md)
- [SVG Assets](https://github.com/rullerzhou-afk/clawd-on-desk/tree/main/assets/svg)
- [Hana Plugin SDK](../../../openhanako/PLUGIN_SDK.md)
