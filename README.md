# dsh-session-dispose

**English**: [README.en.md](README.en.md) | **中文**: [README.md](README.md)

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）加一个「删除会话」动作：在会话右键菜单里单独删掉某一条对话，不必把整个工作区一起删。

## 功能

- **会话右键菜单**（侧边栏会话行、对话页头部）→「删除会话」
- 删除前弹出确认框，写明要删的会话标题；删除按钮为危险样式
- 会话正在运行任务时，确认框会提示并提供「先停止正在运行的任务」勾选项
- 真正删除：退出活跃 Agent → 删磁盘日志目录 → 清工作区账本 / 归档 / 置顶 → 清投影缓存
- 删完列表行立刻消失，不需要重启

> ⚠️ 删除**不可撤销**：会话日志会从磁盘上移除，没有回收站。

## 安装

### 从 GitHub 安装（推荐）

**设置 → 插件 → 添加插件**，在「包名或地址」里填入：

```
github:Tanlok/dsh-session-dispose
```

也可以直接给完整的仓库地址：

```
https://github.com/Tanlok/dsh-session-dispose
```

### 从本地目录安装

**设置 → 插件 → 添加插件**，选择本目录；或用插件管理器的 `install_bundle` 指向此目录。

装好后重启/重载插件，在会话右键菜单就能看到「删除会话」。

## 兼容性

- 适配 DSH `0.3.0-rc.2`（`engines.dsh: ^0.3.0-rc.2`）
- 只支持安装自带的 JSONL 会话存储后端
- 仅桌面端 / 本机 Web GUI 的同源路由可用

## 测试

```sh
node test/host.test.mjs           # 删除流程、拒绝分支、路径防护
node test/retire.test.mjs         # 活跃 Agent 退休
node test/service-access.test.mjs # 真实 Cordis 上下文下的服务查找与活跃会话删除
node test/client.test.mjs         # 菜单与确认框接线
```

四套共 61 项，全部通过。

## 文档

- [docs/DETAIL.zh.md](docs/DETAIL.zh.md) — 中文详情（功能、限制、接口）
- [docs/DETAIL.md](docs/DETAIL.md) — English details

## 许可

[MIT](LICENSE)
