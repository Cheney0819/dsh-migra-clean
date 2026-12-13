## dsh-migra-clean v1.6.0 发布说明

这个版本把插件对齐到 **DeepSeek Harness 0.3.0-rc.1**，同时保留 0.2.2-rc.5 兼容（`engines.dsh: ">=0.2.2-rc.5 <0.4.0-0"`）。0.3 没有改插件的装配契约，但有**四处内部面悄悄换了形**——它们都不会抛异常，只会静默不生效，所以本版逐条适配并为每一处加了回归断言。

### 1. 冷会话标题改走 `getProjectionsFromCache`（BUG-032）

0.3.0-rc.1 把投影缓存的读取门面删了：

| 0.2.2-rc.5 | 0.3.0-rc.1 |
|---|---|
| `sessionProjectionCache.cachedSnapshot(header, keys)` | 已移除 |
| `sessionProjectionCache.cachedPredecessorTitle(header)` | 已移除 |
| — | `sessionProjections.getProjectionsFromCache(header, keys, { acceptLowerFormatVersion })` |

旧代码全程可选调用（`?.`），拿不到就返回 `null`，所以表现是「未打开的会话在弹窗里没标题」，而不是报错。

现在标题解析是三级：活会话 `sessionProjections.snapshot()` → 冷会话 `getProjectionsFromCache(..., { acceptLowerFormatVersion: true })` → 老宿主 `cachedSnapshot` / `cachedPredecessorTitle`。`acceptLowerFormatVersion` 必须显式给，否则升级前写下的旧缓存记录一律读不到。

### 2. 发布态字段改名（BUG-033）

`quiesceSessionForFileOps` 靠 `entry.appending || entry.announcing` 判断「宿主还在分发创建/追加事件，先别动文件」。0.3 把创建公告收进状态机 `announcement: 'pending' | 'dispatching' | …`，`announcing` 字段消失，判断恒为 false，等待与中止逻辑整段失效。

现在抽成 `sessionEntryPublishing(entry)`，同时认 `appending`、`announcing`、`announcement === 'dispatching'`（`pending` 不算发布中，此时 detach 是安全的）。

### 3. `indexHeader(header, SessionCwd)` 双参（BUG-034）

0.3 的 `workspaceRegistry.indexHeader` 变成两个参数，cwd 不再从 header 里取，而是第二个参数 `{ status: 'directory', path }`。插件只传一个参数 → 每次调用都抛 → 退回 `replaceHeaderIndex(await listStoredHeaders())` 全量重建：迁移仍然「成功」，但会话一多就明显变慢。

现在两个参数一起给：`indexHeader({ ...header, cwd }, { status: 'directory', path: cwd })`——第一参保住 0.2.x，第二参满足 0.3，O(1) 精准索引恢复生效。

### 4. 写句柄关闭要 join（BUG-035）

0.3 的 JSONL tracker 会在 `session/disposed` 上自己 `close()` 写句柄，并新增 `closeCompletion(id)` 暴露「那次关闭还没结束」。插件原先只遍历 `openHandles` 同步 `close()`；宿主先一步开始关闭时，`openHandles` 里可能已经没有该句柄，插件误以为「没句柄要关」就继续 rename——Windows 上会撞上未关闭句柄（`EPERM`/`EBUSY`），删除也可能留残目录。

现在关句柄分两路（`openHandles` 全量 + `tracker.writers.get(id)` 兜底），随后若 `closeCompletion(id)` 返回 Promise 就 `await` 它，再进入 detach/rename。

### 5. 客户端主视图清理加双路径

0.3 的 `UiWorkspaceService.clearMain()` 仍是私有方法（客户端插件运行时照样调得到），但公开目录里只剩 `openSession` / `archiveSession` 这些。`remountMainSession` 现在先走 `clearMain()`，再退到「直接清 `selection` 快照 + `mainReference`」，两条清的是同一份内部状态。

### 6. 验证

逐条核对过的宿主面（0.3.0-rc.1 实机源码）：

| 面 | 结论 |
|---|---|
| `ctx.webServer.register({kind, path, handler})` + 原生 `(req, res)` | 契约不变 |
| Client Slot：`shell.overlay`、`sidebar.workspaces.session.menu.item`、`conversation.session.header.actions` | 全部存在，且本插件三条注册在运行实例里均为 `active` |
| 侧边栏行 DOM `data-row-key="session:<id>"` | 仍由 `dsh-client-ui-workspace/Rows.tsx` 渲染 |
| `sessions`（`get`/`list`/`flush`）、`agents`（`get`/`cancel`/`status`）、`workspaceRegistry`、`sessionQuery`、`sessionPersistence`、`sessionProjectionCache.table`、`sessionController.listState` | 依赖的成员均未改名 |
| `api-session/added`、`api-session/removed`、`session/disposed`、`workspace/session-stop` | 事件名不变 |
| `storages/workspace.json`（域 `workspace` version **2**）、`session_projcache/sessions/<id>.json`、`sessions/<projectKey>/<dir>/session.vN.jsonl[.zstd]` | 布局与版本不变 |
| SQLite 索引 `persisted_sessions` / `temp.live_sessions`（含 `cwd`、`parent_session` 列） | 列名不变 |

新增两个不依赖浏览器的回归套件：

- `test/compat-0.3.0-rc.1.mjs`（31 条）：`engines.dsh` 对 0.3.0-rc.1 的接受 / 对 0.4.0 的拒绝、标题门面、发布态三种形状、`indexHeader` 双参（用「缺第二参就抛」的 registry 断言快路径真的生效、且没有退回全量重建）、`closeCompletion` 调用顺序 `close → close-completion → detach`
- `test/client-load.mjs`（15 条）：假 DOM/模块表里真实执行 `client.js`，断言模块 id / `name` / `inject`、`apply()` 注册三个插槽、注册过程零 `warn`、卸载时 effect 全部干净 dispose——**没有 Chromium 也能守住客户端半边**

`npm run test:node` 一条命令跑完全部 Node 侧套件（142 条断言）。

### 7. 升级方式

```bash
dsh plugin --profile desktop add github:Cheney0819/dsh-migra-clean#v1.6.0
```

> **必须重启宿主**：`lib/index.js` 属于 Node 半边，没有热替换；只刷新页面不够。纯网页半边（`client.js`）刷新页面即可。
