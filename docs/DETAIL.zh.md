# 删除会话 / Delete session

给 DeepSeek Harness 的会话列表加一个「单独删除会话」的动作，删一条对话不再需要把整个工作区一起删掉。

## 用在哪

- **会话右键菜单**（侧边栏会话行、对话页头部）→「删除会话」：只删这一条。

菜单项复用了官方「删除工作区」的那枚垃圾桶图标（`contextMenu.icon` 的 `workspace.delete` 键），所以它和旁边的官方菜单项长得一致，不额外塞一份自绘 SVG。

删除前会弹确认框，写明要删的标题，删除按钮是危险样式。会话正在跑任务时，确认框会多一行提示和「先停止正在运行的任务」勾选项；不勾选时 Host 会拒绝并说明还在跑什么。

删掉的如果是当前正在看的会话，列表行会随移除通知消失；插件不会新建会话，也不会做导航。

## 删掉的是什么

1. 正在运行的 turn / 子代理 / 后台任务 / 定时任务（勾选停止时；或本来就没在跑）。
2. 活跃的 Agent 走它自己的生命周期 effect 正常退休：退出活动注册表、释放写句柄，之后不会因为新追加而被复活。
3. 工作区账本里的归属位置、归档集合、置顶集合。
4. 磁盘上的会话日志目录 `<DSH_HOME>/sessions/<项目目录>/<sessionId>/`。
5. 该会话的投影缓存记录 `<DSH_HOME>/storages/session_projcache/sessions/<id>.json`。

**不可撤销**：对话历史确实从磁盘上消失，没有回收站。确认框里也写明了这一点。

已经不存在于磁盘的会话再次删除视为成功（幂等），不会报错。

## 限制

- 删除走 Host 的同源路由 `/_dsh/session-dispose`，只在本机 Web GUI（或带登录 Cookie 的请求）里可用。
- 如果某个会话仍被这一进程中的活 Agent 持有、且找不到它的生命周期 effect，删除会被拒绝并提示先重启 Harness 再删；这样不会出现「文件删了但内存里还挂着」的半状态。
- 只支持随安装自带的 JSONL 会话存储后端；换成其它后端时会明确报错，而不是偷偷留下垃圾文件。
- 日志目录在删除前会用会话 id 反查校验，路径不匹配时拒绝删除，避免误删相邻会话。

## 配置

无需配置。插件只用 Host 上已存在的服务（`webServer`、`sessions`、`agents`、`workspaceRegistry`、`sessionPersistence`、`configEditor`）以及 Node 内置模块，没有额外依赖，因此以本地目录方式安装即可。

## 接口

`POST /_dsh/session-dispose`

| 字段 | 说明 |
| --- | --- |
| `sessionId` | 删除单个会话 |
| `sessionIds` | 批量删除指定会话 |
| `workspaceId` | 删除该工作区账本中的全部会话（接口层能力，界面未挂入口） |
| `stopActivity` | `true` 时先停止正在运行的任务再删 |

返回 `{ ok, deleted: [...], failed: [...], results: [...] }`。每个结果含 `code`（`active` 表示还在跑，`in-use` 表示仍被活 Agent 持有，`files` 表示存储层失败）与 `reason`。
