<div align="center">

# dsh-migra-clean

**把会话当文件来管：彻底删除 · 跨工作区迁移 · 拖拽直达**

<p>
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue.svg">
  <img alt="version" src="https://img.shields.io/badge/version-1.6.1-informational.svg">
  <img alt="platform" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg">
  <img alt="plugin" src="https://img.shields.io/badge/DeepSeek%20Harness-plugin-8A2BE2.svg">
</p>

一个 [DeepSeek Harness](https://deepseek.com) 侧边栏插件：给会话补上原生缺失的两个动作——
**真正删干净**，以及**把会话搬到另一个工作区（连工作目录一起搬）**。

</div>

---

## 目录

- [为什么需要它](#为什么需要它)
- [功能](#功能)
- [安装](#安装)
- [使用](#使用)
- [行为语义](#行为语义)
- [HTTP 接口](#http-接口)
- [实现要点](#实现要点)
- [性能](#性能)
- [开发与测试](#开发与测试)
- [已知限制](#已知限制)
- [BUG 档案](BUGS.md)
- [FAQ](#faq)
- [变更日志](#变更日志)
- [许可](#许可)

## 为什么需要它

Harness 的会话天然绑定工作区（工作目录）。日常会出现两类需求：

1. **这个会话不要了，我想让它从磁盘上彻底消失** —— 只从列表里藏起来不够，日志、缓存、索引、归属全是残留。
2. **这个会话开错地方了 / 项目搬家了，我要把它挪到别的工作区继续干** —— 而且挪完之后的命令与产物应该落在新工作区。

本插件把这两件事做成了一等公民操作，并保证**磁盘一致性**：搬得动、删得掉、失败能回滚。

## 功能

| 功能 | 说明 | 入口 |
|---|---|---|
| 🗑️ 彻底删除会话 | 会话目录 `rm -rf`、投影缓存、工作区列表、归属实体、索引表一次清干净；多层级子会话级联删除 | 右键菜单 / 会话头部按钮 |
| 📁 跨工作区迁移 | 重写会话头 `cwd`、把日志目录物理搬进目标工作区的 sessions 分区、迁移归属、同步索引 | 右键菜单 / 会话头部按钮 / **拖拽** |
| 🖱️ 拖拽直达 | 会话行拖到工作区行即迁移；空白/归档会话走指针通道同样可拖 | 侧边栏 |
| 👀 迁移预览 | 弹窗底部实时显示「迁移后 cwd → 路径」，当前工作区标注「不变」，100px 绝对固定防抽搐 | 迁移弹窗 |
| 🔎 工作区搜索 | 弹窗内按名称/路径过滤，↑↓ 选择、Enter 确认、Esc 取消 | 迁移弹窗 |
| 🧯 失败回滚 | 归属挂载失败或中途异常时把目录与 `cwd` 全部原子搬回原处，支持跨盘 EXDEV，会话不会变成孤儿 | 自动 |
| 🧾 删除核验工具 | 给一个会话 id，逐项检查是否还有残留 | CLI |

## 安装

### ① 桌面端：点两下（推荐，零命令）

侧栏 **插件** → **添加插件** → 粘贴下面这段 → **安装** → **立即启用** → 重启：

```text
github:Cheney0819/dsh-migra-clean
```

宿主的安装器会自己把包装进 profile、把包名写进 `dsh.profile.bundles`（这一步手动做最容易漏），失败时还会把 `package.json` 还原。对话框接受包名、Git 地址、压缩包链接或本地绝对路径。

### ② 终端：一行脚本

```bash
curl -fsSL https://raw.githubusercontent.com/Cheney0819/dsh-migra-clean/main/install.sh | bash -s -- --profile desktop
```

脚本做三件事：`dsh plugin add github:...#v1.6.1` → 备份并把包名登记进 `dsh.profile.bundles` → 提示重启。可重复执行（幂等），支持 `--spec file:/路径`、`--no-install`、`--profile <名字>`。

### ③ 手动三条（无 UI、无脚本时）

```bash
dsh plugin --profile desktop add github:Cheney0819/dsh-migra-clean#v1.6.1
node -e 'const fs=require("fs"),p=process.env.HOME+"/.dsh/profiles/desktop/package.json";const d=JSON.parse(fs.readFileSync(p,"utf8"));d.dsh??={};d.dsh.profile??={};const b=d.dsh.profile.bundles??=[];if(!b.includes("dsh-migra-clean"))b.push("dsh-migra-clean");fs.writeFileSync(p,JSON.stringify(d,null,2)+"\n");console.log("bundles:",b.join(", "));'
# 重启 DeepSeek Harness
```

- 一句话交给 AI 也行：`帮我安装这个插件：https://github.com/Cheney0819/dsh-migra-clean`（[AGENTS.md](AGENTS.md) 是写给 AI 的安装契约）
- 完整说明 / 排障表 / 卸载：**[INSTALL.md](INSTALL.md)**
- 生效方式：改 `client.js` 刷新页面；改 `lib/index.js` 必须重启宿主

## 使用

### 右键菜单

在侧边栏任意会话行上点 `⋯`：

```text
📌 固定
✏️ 重命名
🌿 分叉
📦 归档
──────────────
📁 移动到工作区…
🗑️ 彻底删除会话
```

### 彻底删除

确认框里会先列出这个会话占多大、最后活动时间、是否还在生成，再执行：

1. 先 `quiesce`：停任务 → 取消当前轮次 → flush 落盘 → 关写句柄 → 从内存注册表摘除；
2. **再**重扫磁盘目录索引（不吃缓存）——顺序不能反：刚建的会话、刚发过消息的会话，目录要到 flush 之后才存在，先扫盘会漏删，宿主下次启动又把它索引回来；
3. `rm -rf` 会话目录（父会话 + 隐藏子智能体），搬空的项目目录一并收掉；
4. 清投影缓存（内存表 + 文件）、`workspace.json` 归属/归档/置顶、内存里的 `WorkspaceEntity`、SQLite 搜索索引；
5. 广播 `api-session/removed` 让侧边栏立刻摘掉这行（不伪造宿主的 `session/disposed`）。

重复删除同一个会话是幂等的，不会报错。附件目录 `~/.dsh/attachments` 是按内容哈希共享的对象库，不会被删（可能被其它会话引用）。

### 拖拽

```text
侧边栏
├── 工作区 A
│   └── 会话 a-1        ──┐  拖到工作区 B 的标题行
└── 工作区 B            ◀─┘  → 会话 a-1 迁移到 B，cwd 一并更新
    └── 会话 b-1
```

- 悬停目标工作区会高亮；落在当前工作区会提示「无需迁移」并跳过。
- 迁移期间左侧列表会立即反馈，不等刷新。
- **迁移完成后不会整页刷新**：只有「你正在看的那个会话」被迁移时，客户端才会把主视图原地重挂一次（先放掉引用、再重新打开），这样被宿主 `session/disposed` 打上 removed 标记的旧实例会被丢弃、换成从新 cwd 重新读历史的新实例，输入框立刻可用；其它会话的迁移完全不碰主视图。

### 迁移弹窗

```text
┌──────────────────────────────────────────────┐
│ 📁 移动到其他工作区                       ✕  │
│ 会话：「Refactor auth middleware」            │
│ [当前目录 /home/dev/projects/acme-web]        │
│ [所在工作区 acme-web]                         │
│ ┌──────────────────────────────────────────┐ │
│ │ 🔍 搜索工作区名称或路径…                 │ │
│ ├──────────────────────────────────────────┤ │
│ │ acme-web   当前   1 会话                 │ │
│ │ /home/dev/projects/acme-web              │ │
│ │ design-system     3 会话                 │ │
│ │ /home/dev/projects/design-system         │ │
│ └──────────────────────────────────────────┘ │
│ ┌─ 迁移后 cwd → /home/dev/projects/design-…┐ │
│ │ 此后命令与产物都落在上面这个目录；        │ │
│ │ 旧产物留在原处，日志会搬入该工作区。      │ │
│ └──────────────────────────────────────────┘ │
│                          [ 取消 ] [ 确认移动 ]│
└──────────────────────────────────────────────┘
```

## 行为语义

### 迁移做了什么

| 步骤 | 具体动作 |
|---|---|
| 1. 静默 | 先停会话：取消运行中的 agent、`flush` 日志、关闭打开的文件句柄 |
| 2. 校验 | 目标工作区存在且目录真实存在；`header.cwd` 用目标实体自己的 `record.path` 严格比较 |
| 3. 搬目录 | 会话目录从旧项目分区物理移动到目标项目分区（含子会话，若原本同属一个工作区） |
| 4. 改头部 | 重写会话日志第一帧的 `header.cwd`（zstd 帧头原地改写 + 往返校验） |
| 5. 迁归属 | 经原生 `WorkspaceEntity.detachSession/attachSession` 迁移；重建头索引 |
| 6. 同步索引 | 更新会话索引表里的 `cwd`；丢弃旧的日志解析缓存 |
| 7. 广播 | 补发会话事件，让侧边栏立刻显示到新分组 |

### 迁移不做什么

- ❌ 不动目标工作区里已存在的文件，也不动旧工作区里已经产生的产物
- ❌ 不改动历史消息内容（只改 `cwd` 这一项元数据）
- ❌ 不迁移正在运行的子进程的工作目录（新起的命令才用新路径）
- ❌ 不允许把会话迁进「路径已不存在」的工作区（会直接拒绝）

### 删除做了什么

| 位置 | 动作 |
|---|---|
| `~/.dsh/sessions/<project>/<id>/` | 整目录删除（`.jsonl.zstd` + `.lock`） |
| `~/.dsh/storages/session_projcache/sessions/<id>.json` | 删除 |
| 投影缓存服务表 | 移除该 id 的条目 |
| `~/.dsh/storages/workspace.json` | 从各工作区 `sessionIds` 中剔除 |
| 内存工作区实体 | `detachSession` |
| 会话索引表 | 删除 `persisted_sessions` / `temp.live_sessions` 中的行 |
| 子会话（`origin=subagent`） | 级联删除 |

**不删**：`~/.dsh/attachments/**` 是内容寻址的共享对象（多个会话可能引用同一份），删会话不动对象；第三方插件自己的账本（例如成本统计）不在本插件职责内。

### 启动时维护

插件启动时会扫一遍 `~/.dsh/sessions/` 下的项目索引目录：

- 空目录 → 删除
- 仅含 `.DS_Store` 的目录 → 删 `.DS_Store` 后删除目录
- 含任意会话/文件的目录 → 保留

这只清理宿主索引缓存，不触碰真实项目目录，也不会删除任何非空会话目录。

想自己核对？用内置核验工具：

```bash
npm run verify session-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
# ✅ 未发现残留   /   ❌ 发现 N 处残留（逐条列出位置）
```

## HTTP 接口

所有接口走宿主本地 API，需要宿主会话鉴权。

| 方法 | 路径 | 参数 | 说明 |
|---|---|---|---|
| `POST` | `/api/dsh-migra-clean` | `{ "sessionId": "session-…" }` | 彻底删除会话 |
| `GET` | `/api/dsh-migra-clean/workspaces` | `?sessionId=`（可选） | 工作区列表；带 `sessionId` 时附带该会话归属 |
| `GET` | `/api/dsh-migra-clean/info` | `?sessionId=` | 会话概要（标题、`cwd`、日志大小、最后活动时间、是否运行/落盘） |
| `POST` | `/api/dsh-migra-clean/move` | `{ "sessionId": "…", "targetWorkspaceId": "…" }` | 迁移会话到目标工作区 |

## 实现要点

| 点 | 做法 |
|---|---|
| 会话日志是 zstd 分帧流 | 自己走帧（magic `0xFD2FB528`），短路只解压首帧（`maxFrames: 1`），改写 `cwd` 后用同样的窗口参数重压并做往返校验 |
| 纯文本日志防 OOM | 对未压缩的 `.jsonl` 同样实行 64KB 探测窗口浅读，杜绝数百 MB 大日志全量加载撑爆内存 |
| 归属不能直接改数组 | 必须走 `WorkspaceEntity.detachSession/attachSession`，优先调用原生单会话 $O(1)$ `registry.indexHeader` 局部增量同步，废除全量全盘扫盘 |
| 挂载会校验 `cwd` | `attachSession` 要求 `header.cwd` 与实体 `record.path` 严格相等且目录存在，所以**先搬迁再挂载** |
| 多层 Subagent 级联 | 采用 BFS 队列树状追踪，无论子智能体派生多深，全量递归预落盘、连带迁移或彻底抹除 |
| 目录迁移原子回滚 | 搬运中途若任何一个条目出错，自动按记录反向逆序搬回并复原原 `cwd`；跨挂载点自动降级兼容 `EXDEV` |
| 事件会自相矛盾 | 停会话会触发 `session/disposed` → 宿主广播 `api-session/removed`；迁移完成后需要**补发** `api-session/added`，并在短时间内监听 `disposed` 再补一次，保证顺序 |
| 弹窗抗抖三向死锁 | 底部说明块实施 `height: 100px; min-height: 100px; max-height: 100px; overflow: hidden;` 绝对死锁，彻底杜绝居中位移抽搐 |
| 右键菜单手势保活 | 穿透 DSH 原生 `HoverCard` 浮层；改用被动 `wheel` 替代全局捕获的 `scroll`，杜绝触控板惯性与跑马灯微动误杀 |
| 原子写 | 临时文件 + `fsync` + `safeMoveDir`，崩溃不会留下半个日志 |
| 前端不碰宿主 DOM 结构 | 只通过 Slot 插入自己的 UI；样式只用主题 token，浅色/深色自适应 |

## 性能

索引扫描（`indexSessionDirs`）在 2000 条合成会话、20 个项目目录下的实测（`npm run bench` 默认夹具）：

| 场景 | 耗时 | 相对基线 |
|---|---|---|
| 全量遍历 + 逐会话读头（旧实现） | 约 30–130 ms（随磁盘缓存波动） | 1× |
| 冷路径（首次查询，建立 2s 缓存） | 约 1.1–1.8 ms | 20×–30× |
| 稳态（缓存命中） | 约 0.01 ms | 4000× 量级 |

实现：会话索引 2s TTL + header 按 `stat` 指纹缓存（单次 `statSync` 减半系统调用）、`projectKey` 零堆分配与路径直连缓存、归属查询 20s 缓存、拖拽高亮用 `requestAnimationFrame` 合帧与 $O(1)$ 局部样式标记。

> 数字来自本仓库 `npm run bench`（合成数据，不含真实磁盘 I/O 抖动），仅用于对比优化前后。

## 开发与测试

```bash
npm test        # 全套：前端拖拽通道 + 客户端装载 + Zstd多帧/纯文本 + 彻底删除 + 迁移回滚 + 宿主版本对齐（156 项 node 断言 + 16 项浏览器断言）
npm run test:node  # 只跑不需要浏览器的部分（156 项断言，CI 友好）
npm run bench   # 索引性能基准测试（2000 个会话冷热对比）
npm run verify  # 删除残留核验（需传 sessionId）
```

- `test/run.mjs`：基于无头 Chrome 驱动 `test/drag.test.html`，验证双拖拽通道、点击吞噬防误触、过期落点、归属缓存命中与主视图原地重挂（16 条断言；没有 Chromium 时用 `npm run test:node` 跑其余部分）。
- `test/client-load.mjs`：客户端模块装载冒烟（无需浏览器），在假 DOM/模块表里真实执行 `client.js`，断言模块 id / `name` / `inject`、`apply()` 注册 `shell.overlay` + 两个侧边栏菜单项 + 会话头部按钮、注册过程零 `warn`、卸载时 effect 全部干净 dispose（15 条断言）。
- `test/header.mjs`：会话日志读写边界回归，涵盖 Zstd 原地多帧改写、>64KB/>8MB 超大首帧、纯文本 jsonl 改首行与 `projectKey` 路径编码校验（26 条断言）。
- `test/delete.mjs`：彻底删除全流程验证，覆盖磁盘清空、空目录回收、投影缓存销毁、`workspace.json` 索引剔除、幂等删除与启动清扫（18 条断言）。
- `test/move.mjs`：迁移事务回归，覆盖正常迁移、rename 失败回滚、attach 失败回滚、目标目录缺失拒绝（17 条断言）。
- `test/compat-0.2.2-rc.5.mjs`：宿主版本对齐回归，覆盖 `projectKey` 与真实磁盘目录名逐字节一致、`session.jsonl`/`session.vN.jsonl[.zstd]` 全代际识别（v0–v4）、多代并存取最高代、未知未来代与非法文件名、`_no-cwd` 约定（14 条断言，无需浏览器）。
- `test/compat-0.3.0-rc.1.mjs`：0.3.0-rc.1 宿主面对齐回归，逐条钉死冷会话标题改走 `getProjectionsFromCache`、发布态字段 `announcing → announcement`、`indexHeader(header, SessionCwd)` 双参签名、`tracker.closeCompletion` 等待顺序，以及 `engines.dsh` 对 0.3.0-rc.1 的接受与对 0.4.0 的拒绝（31 条断言，无需浏览器）。
- `test/compat-0.3.0-rc.2.mjs`：0.3.0-rc.2 增量面回归，钉死 workspace 注册表新增的 `missingSessionPaths`（「cwd 合法但目录缺失」的会话仍被 `candidateMatches()` 认领）在删除、迁移快路径与降级分支里都会被摘掉（12 条断言，无需浏览器）。
- `test/host-smoke.mjs`：宿主装载冒烟，用最小 ctx 复刻 `webServer.register({kind,path,handler})` 与 `ctx.effect` 契约，起真 HTTP 服务跑通 4 条路由（含历史代会话的 `/info`），并验证卸载后路由全部注销（23 条断言，无需浏览器）。
- `scripts/verify-clean.mjs`：离线核验工具，支持 `encodeSegment` 编码路径，逐项核对指定会话在各存储位置的绝对清洁度。

## 已知限制

- **不上架 npm registry**：安装走 `github:` / Git URL / tarball / 本地目录规格（宿主插件需要 `cordis.patch.yml` 与 `dsh.client.inject` 声明才能被装配），因此包本身不发布到 npm。
- **适配版本**：本版按 DeepSeek Harness **`0.3.0-rc.2`** 的接口与磁盘布局核对，并保留对 `0.2.2-rc.5` 的兼容（`engines.dsh: ">=0.2.2-rc.5 <0.4.0-0"`，宿主用 `includePrerelease` 判定；实测 rc.2 / rc.1 / 0.3.0 均接受，0.4.0-rc.1 起拒绝）。会话日志按宿主「代际」规则发现，v0–v4 全代际可读，未来 `vN` 无需改动也能识别；`workspace.json` 存储域仍是 version 2，投影缓存仍是 `session_projcache` 域的 `sessions` 表（每会话一个 JSON），记录 identity 仍是 `formatVersion`/`createdAt`/`cwd`/`isSeeded`/`inheritedEventCount` 五项。0.3 把五处宿主面悄悄换了形（缓存读取门面、发布态字段、`indexHeader` 签名、写句柄关闭时序、rc.2 的 `missingSessionPaths`），本版已逐条适配并加回归；但若宿主继续改动 `~/.dsh` 的目录结构、存储域版本或本插件依赖的内部服务（`sessions` / `agents` / `workspaceRegistry` / `sessionQuery` / `sessionPersistence` / `sessionProjectionCache` / `sessionProjections`），仍可能出现降级——插件对这些服务全部是「取不到就跳过」的可选调用，不会因此让宿主启动失败。
- 迁移会**先停会话**，长任务跑到一半时会被中断（这是为了保证日志一致）。
- 归档会话、空白会话在原生拖拽里不可拖，本插件用指针通道兜底；但落在「当前工作区」依旧会拒绝。
- 删除不清理第三方插件自建的账本数据。
- 客户端改动的热更新依赖宿主 HMR；若加载失败过一次，浏览器会拒绝再次执行同一 bundle，需要刷新页面。

> 已修复的坑、判定为「设计取舍/宿主行为」的边界项、以及改代码前必须对照的编码红线，统一记在 [BUGS.md](BUGS.md)。

## FAQ

<details>
<summary>会话掉进「未分组」怎么办？</summary>

宿主在重启重扫时会校验会话 `header.cwd` 是否存在，不存在就把它从工作区名册里剔除（`invalidSessionPaths`），于是落到「未分组」。

修复：新增一个指向真实目录的工作区，然后用本插件把会话迁过去——`cwd` 会被重写成有效路径并重新挂载。
</details>

<details>
<summary>为什么有时候要重启、有时候只要刷新？</summary>

`client.js` 属于网页半边，HMR 能热替换；`lib/index.js` 属于 Node 半边，没有热替换，必须重启宿主。
</details>

<details>
<summary>迁移后新建的文件落在哪？</summary>

落在新工作区。工具解析工作目录用的是会话头的 `cwd`（例如 bash 工具读 `session.header.cwd`），迁移已经把这一项改成目标路径。旧工作区里已有的文件不会跟着搬。
</details>

<details>
<summary>为什么删了会话，附件目录还有东西？</summary>

`~/.dsh/attachments` 是按内容哈希寻址的共享对象库，同一张图可能被多个会话引用，删会话不能删对象。会话日志删除后，这些对象自然成为无引用垃圾，可按需自行清理。
</details>

## 变更日志

| 版本 | 变化 |
|---|---|
| **1.6.1** | 适配 DeepSeek Harness **0.3.0-rc.2**（`engines.dsh` 范围不变，实测 rc.2/rc.1/0.3.0 均接受）。rc.1 → rc.2 的官方升级指南只把 CUA 从可选包移入内置设置，与本插件零交集；但 rc.2 在 workspace 注册表新增 `missingSessionPaths: Set<SessionId>`——「cwd 是合法路径、目录当前不存在（ENOENT）」的会话靠它继续被 `candidateMatches()` 认领，不会掉进「未分组」。插件的删除与迁移只清 `sessionPaths` + `invalidSessionPaths`，漏了这个新集合，于是**已删除的会话 ID 仍被工作区认领**，直到宿主下次全量重扫才自愈。本版在 `destroySession` 与 `syncHeaderIndex` 的降级分支补上清理（快路径 `indexHeader` 内部本来就会清）。新增 `test/compat-0.3.0-rc.2.mjs`（12 条，含删除 / 迁移快路径 / 降级分支三种情形，并做了「撤掉修复必失败」的反向验证） |
| **1.6.0** | 适配 DeepSeek Harness **0.3.0-rc.1**（保留 0.2.2-rc.5 兼容，`engines.dsh: ">=0.2.2-rc.5 <0.4.0-0"`）：①冷会话标题改走 `sessionProjections.getProjectionsFromCache(header, ["title"], { acceptLowerFormatVersion: true })`——0.3 删掉了 `sessionProjectionCache.cachedSnapshot` / `cachedPredecessorTitle`，旧代码会静默拿不到标题；②会话条目的发布态从 `appending`/`announcing` 两个布尔字段收进 `announcement` 状态机，`quiesce` 的「发布中不许动文件」保护同时认两种形状（此前在 0.3 上会静默失效）；③`workspaceRegistry.indexHeader` 改成 `(header, SessionCwd)` 双参，精准 O(1) 索引恢复生效，不再退化成全量重建；④写句柄关闭后等待 `tracker.closeCompletion(id)` 落定再 rename（0.3 起宿主自己在 `session/disposed` 上关句柄，不等会让 Windows 的目录 rename 撞上未关闭句柄）；⑤客户端主视图清理加「`clearMain` → 直接清 selection/mainReference」双路径。新增 `test/compat-0.3.0-rc.1.mjs`（31 条）与 `test/client-load.mjs`（15 条，无需浏览器即可验证客户端插槽注册） |
| **1.5.0** | 适配 DeepSeek Harness **0.2.2-rc.5**：会话日志改为按宿主的「代际」规则发现（`session.jsonl` / `session.vN.jsonl`，压缩版再加 `.zstd`，取最高代），不再写死 `v4` 文件名——历史代会话不再漏读、漏删、漏搬；`projectKey` 空 cwd 对齐宿主的 `_no-cwd`；`workspace.json` 兜底写回对齐存储域 version 2；客户端 `dsh.client.inject` 里已不存在的 `@deepseek-ai/dsh-client-ui-slots` 换成实际提供 `slots` 服务的 `@deepseek-ai/dsh-client-ui-renderer`；三个浮层（右键菜单 / 全屏遮罩 / Toast）显式声明 `data-window-drag-exclude`，适配 macOS Desktop 取消全局 no-drag 排除的变更；声明 `engines.dsh`；修复 Windows 上「改写会话 cwd 必然 EPERM」的句柄顺序问题（源文件句柄未关闭就 rename），迁移在 Windows 恢复可用；新增 `test/compat-0.2.2-rc.5.mjs`、`test/host-smoke.mjs` 与 `npm run test:node` |
| **1.4.4** | 启动时自动清扫 `~/.dsh/sessions` 下的空项目索引目录（空目录或仅含 `.DS_Store`），只删缓存空壳、不碰非空会话与真实项目目录；新增启动清扫回归用例 |
| **1.4.3** | 修复删除已完成却因派生搜索索引/投影缓存清理失败而弹「尚有 1 项清理失败」：派生缓存改为 best-effort 告警，核心会话目录与 workspace 归属仍 fail-closed；新增关闭索引回归用例 |
| **1.4.2** | 修复迁移失败回滚（cwd/目录/registry 索引）、删除部分失败被吞、子会话 quiesce 失败仍删目录、quiesce 未保证 flush/agent 停止、自定义 sessionId 路径编码、拖拽过期落点、标题 projection、子智能体主视图、`ctx.on` 监听器泄漏、MoveDialog Enter 旧索引、投影缓存绕过写链、目标目录缺失自动创建；把 `rewriteSessionCwd` 改为流式读写；修正 benchmark 夹具并新增 `test/move.mjs` |
| **1.4.1** | 迁移/删除弹窗视觉升级（核心功能零改动）：去掉页脚那条贯穿弹窗的分隔线（浅色主题下像一道划痕），改为靠留白分层；卡片换细发丝边 + 柔和投影；标题图标做成淡底圆角牌；信息胶囊改淡底圆角、超长路径省略；搜索框改淡底 + 柔和聚焦环（不再甩纯黑边框）；工作区选中态从纯黑描边改为「淡色底 + 左侧主色竖条」；预览块改淡底卡片并垂直居中，固定高度锁定保留（防边界抖动不变） |
| **1.4.0** | 性能大跃升与深度排障：冷路径索引由 32ms 骤降至 1.15ms（27.5× 加速）；Zstd 单帧短路扫描 + 纯文本 jsonl 窗口轻量探头，彻底根治大日志导致的 OOM；原生单会话 O(1) indexHeader 替代全量会话全盘扫盘；多层级嵌套 Subagent 递归完整迁移与抹除；目录改写搬运增加原子级逆向回滚与跨盘 EXDEV 容灾；彻底根除触控板惯性微滚动与 HoverCard 遮挡导致的右键不弹菜单/需连点多次；迁移弹窗预览块 104px 绝对高度死锁彻底消除滑过当前行时的边界抽搐抖动；删除主视图会话自动解绑释放引用。 |
| **1.3.9** | 修「删了又复活」：删除改为先 quiesce（flush 落盘）再强制重扫目录，旧实现先扫盘后 quiesce，刚建/刚写过的会话目录不在索引里会被静默漏删，宿主下次启动又把它索引回来；迁移同样改为绕过 TTL 缓存，并对未落盘的活会话先预落盘一次再重扫（此前直接报「未找到磁盘日志」）；删空的项目目录一并收掉；投影缓存文件改用单次 `rmSync(force)`；新增 `test/delete.mjs`（删除全流程 + 索引新鲜度回归） |
| **1.3.8** | 去掉「迁移后整页刷新」：改为原地重挂主视图（只对被迁移且正在看的会话生效，其它会话不再被抢视图）；修首帧超过 64KB 时会话头读不出导致子会话漏搬、回滚拿不到原 cwd；修改写 cwd 会吃掉首帧里打包的其它事件；修回滚只挂回父会话、子会话变孤儿；迁移不再手写 workspace.json（整篇重写竞态），删除仅在拿不到 registry 时才兜底写；`cachedHeader` 命中路径省掉 2~3 次系统调用；子会话反查用 Set；拖拽归属补全不再重扫整棵 DOM；新增 `test/header.mjs`（zstd 多帧/大首帧/纯文本/projectKey 回归） |
| **1.3.7** | 修宿主 HMR 样式连坐删除：样式表打 `data-plugin` 归属，改其他插件不再被认领回收；修迁移弹窗两行交界 hover 抖动（预览块固定高度 + 悬停不切当前行） |
| **1.3.6** | 性能优化：ensureStyles 幂等化（不再重复插入样式表）、CSS 合并去冗余、projectKey 字符码比较替代正则、sessionLogFiles 一次 accessSync 替代两次 existsSync、writeFileAtomic 加 fsync 保障、workspace.json 两处改原子写、moveSession 用 Set 查找、拖拽点击吞噬只限会话行 |
| **1.3.5** | 修 HMR 热重载竞态：改其他插件导致样式全丢，改为按随机 uid 隔离样式表实例 |
| **1.3.4** | 安装再简化：新增 `install.sh` 一行脚本；文档改为「桌面插件页 → 脚本 → 手动」三级，说明宿主安装器会自动登记 bundle |
| **1.3.3** | 安装体验：新增 `AGENTS.md`（AI 安装契约）与 `INSTALL.md`（三种方式+排障），README 安装章节压缩为一句话 + 三条命令 |
| **1.3.2** | 安装文档重写：AI 一条指令 / 命令行三条命令 / 手动拷目录三种方式，修正 bundle 登记路径为 `dsh.profile.bundles` |
| 1.3.1 | 内部命名收官：插件名、临时文件前缀、CSS 类名、`data-*`、插槽 id 全部统一；样式表版本化避免旧规则残留 |
| 1.3.0 | 更名 `dsh-migra-clean`，包名/路由/前缀/文档同步 |
| 1.2.9 | 去掉弹窗顶部色条 |
| 1.2.8 | 浅色主题下灰底块改为透明发丝边框 |
| 1.2.7 | 弹窗标题三级兜底，不再出现「未命名」 |
| 1.2.6 | 性能：索引/归属缓存、拖拽合帧；补齐测试与基准 |
| 1.2.4 | 迁移预览（cwd 目标路径）、修悬停抖动 |
| 1.2.3 | 客户端初始化异常自保，异常时降级为空壳而不是让宿主启动失败 |
| 1.2.2 | 拖拽直达（HTML5 通道 + 指针通道） |
| 1.2.1 | 修复「移动后会话从侧边栏消失」与「迁移弹窗无样式」 |
| 1.0.0 | 首个版本：彻底删除 + 跨工作区迁移 |

## 许可

[MIT](LICENSE)
