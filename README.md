# Clawd on Desk Bridge for Hanako

将 Hanako 的 session 生命周期事件转发到 [Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk) 桌面宠物。

## 前置条件

- [Clawd on Desk](https://github.com/rullerzhou-afk/clawd-on-desk) 已安装并运行
- HanaAgent 已安装

## 安装

1. 在 HanaAgent 设置 → 插件中，将本插件目录拖入安装
2. 或使用开发模式：设置 → 插件 → 启用「Agent 插件开发工具」，然后安装源码目录

## 工作原理

插件订阅 Hanako 的 EventBus session 事件，通过 HTTP POST 发送到 Clawd 的本地端点。使用 **SVG 覆盖**精确控制动画，不依赖 Clawd 的 session 计数逻辑。

### 事件映射

| Hanako 事件 | Clawd 动画 |
|---|---|
| 用户发消息 | 💭 思考泡泡 |
| 模型输出文本 | ⌨️ 打字 → 🎧 耳机律动 → 🔨 建造 |
| 工具调用（1-10 次）| ⌨️ 打字 |
| 工具调用（11-20 次）| 🎧 耳机律动 |
| 工具调用（21+ 次）| 🔨 建造 |
| 子代理启动 | 🎧 耳机律动 / 🤹 三球杂耍 |
| 工具失败 | ❌ 报错 |
| 回复结束 | ✅ 开心 |
| 压缩上下文 | 🧹 扫地 |

### 工作负载分层

根据工具调用次数自动切换动画，通过 SVG 字段直接控制，无需伪造 session。

## 配置

无需配置。插件自动发现 Clawd 端口（23333-23337）。

## 故障排除

- **螃蟹不动**：确认 Clawd 已启动（任务栏图标）
- **动画不更新**：检查 HanaAgent 日志中是否有 `Clawd Bridge` 相关条目
- **端口冲突**：Clawd 默认监听 23333，如被占用会自动尝试 23334-23337

## 技术细节

- 零依赖，纯 Node.js stdlib
- Full-access 插件（需要 EventBus 订阅）
- SVG 覆盖绕过 Clawd 的 session 追踪，直接控制动画
- HTTP POST 超时 250ms，不阻塞 Hanako
- Clawd 不在线时静默跳过，2s 冷却期后重试

## License

MIT
