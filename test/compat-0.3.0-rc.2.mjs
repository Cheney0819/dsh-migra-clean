/**
 * 宿主版本对齐回归：DeepSeek Harness 0.3.0-rc.2。
 *
 *   node test/compat-0.3.0-rc.2.mjs
 *
 * rc.1 → rc.2 的官方升级指南只有一条（CUA 从可选组合包移入内置设置），与本插件
 * 零交集。但 rc.2 在 workspace 注册表里**新增了一个索引集合**：
 *
 *   private readonly missingSessionPaths = new Set<SessionId>()
 *
 * 语义是「cwd 是合法路径，但目标目录当前不存在（ENOENT）」——这类会话在工作区
 * 里不会掉进「未分组」，因为 `candidateMatches(id, path)` 对它们仍返回 true：
 *
 *   candidateMatches: (id, path) =>
 *     this.sessionPaths.get(id) === path || this.missingSessionPaths.has(id)
 *
 * 插件原来的删除/迁移只清 `sessionPaths` + `invalidSessionPaths`，漏了这个新集合。
 * 后果不是数据损坏，而是「已删除的会话 ID 继续被工作区认领」，直到宿主下次全量
 * 重扫（`replaceHeaderIndex` 里的 `missingSessionPaths.clear()`）才自愈。
 *
 * 本套件钉死：删除与迁移都会把该集合里的 ID 一并摘掉。
 *
 * 全程只碰临时 DSH_HOME，不读不写真实 ~/.dsh。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { __test } from '../lib/index.js'

const CHECKSUM = { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } }

let failures = 0
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}

const realLog = console.log
const realWarn = console.warn
const quiet = () => {
  console.log = () => {}
  console.warn = () => {}
}
const loud = () => {
  console.log = realLog
  console.warn = realWarn
}

const headerLine = (id, cwd) =>
  JSON.stringify({
    type: 'session',
    version: 4,
    id,
    createdAt: 1,
    delegationDepth: 0,
    isSeeded: false,
    cwd,
  })

function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'migra-rc2-'))
  fs.mkdirSync(path.join(home, 'sessions'), { recursive: true })
  fs.mkdirSync(path.join(home, 'storages'), { recursive: true })
  const projA = path.join(home, 'proj-a')
  const projB = path.join(home, 'proj-b')
  fs.mkdirSync(projA, { recursive: true })
  fs.mkdirSync(projB, { recursive: true })
  return { home, projA, projB }
}

function writeSession(sessionsRoot, projectKey, dirName, line) {
  const dir = path.join(sessionsRoot, projectKey, dirName)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(`${line}\n`), CHECKSUM))
  return dir
}

/** rc.2 形状的 workspace registry：同时具备 sessionPaths / invalidSessionPaths / missingSessionPaths。 */
function makeRegistry({ missing = [], workspaces }) {
  const headers = new Map()
  const sessionPaths = new Map()
  const invalidSessionPaths = new Map()
  const missingSessionPaths = new Set(missing)
  const entities = workspaces.map((ws) => ({
    record: { path: ws.path, sessionIds: [...ws.sessionIds] },
    detachSession: async (id) => {
      ws.sessionIds = ws.sessionIds.filter((entry) => entry !== id)
      entities.find((e) => e.record.path === ws.path).record.sessionIds = [...ws.sessionIds]
    },
    attachSession: async (id) => {
      if (!ws.sessionIds.includes(id)) {
        ws.sessionIds.unshift(id)
        entities.find((e) => e.record.path === ws.path).record.sessionIds = [...ws.sessionIds]
      }
    },
  }))
  const registry = {
    list: () => entities,
    get: (id) => entities.find((e) => e.record.path === workspaces.find((w) => w.id === id)?.path),
    headers,
    sessionPaths,
    invalidSessionPaths,
    missingSessionPaths,
    indexHeader: async (header, cwd) => {
      headers.set(header.id, header)
      sessionPaths.delete(header.id)
      missingSessionPaths.delete(header.id)
      if (cwd && cwd.status === 'directory') {
        sessionPaths.set(header.id, cwd.path)
        invalidSessionPaths.delete(header.id)
      } else if (cwd && cwd.missing) {
        missingSessionPaths.add(header.id)
        invalidSessionPaths.set(header.id, cwd.reason)
      }
    },
    replaceHeaderIndex: async () => {
      headers.clear()
      sessionPaths.clear()
      missingSessionPaths.clear()
      invalidSessionPaths.clear()
    },
    listStoredHeaders: async () => [],
  }
  return { registry, entities, sessionPaths, invalidSessionPaths, missingSessionPaths, headers }
}

// ---------------------------------------------------------------------------
// 1) 删除：missingSessionPaths 里的 ID 必须被摘掉
// ---------------------------------------------------------------------------

{
  const { home, projA } = makeHome()
  const sessionsRoot = path.join(home, 'sessions')
  const projectKey = __test.projectKey(projA)
  const SID = 'session-rc2-del'
  const sessionDir = writeSession(sessionsRoot, projectKey, SID, headerLine(SID, projA))

  fs.writeFileSync(
    path.join(home, 'storages', 'workspace.json'),
    `${JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { workspaceIds: ['wsA'], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: {
        workspaces: {
          wsA: { path: projA, title: 'A', sessionIds: [SID], createdAt: 'x', updatedAt: 'x' },
        },
      },
    }, null, 2)}\n`,
  )

  process.env.DSH_HOME = home
  __test.invalidateSessionCaches()

  // 模拟 rc.2：该会话的 cwd 目录暂时不可解析，于是落进 missingSessionPaths
  const { registry, entities, missingSessionPaths } = makeRegistry({
    missing: [SID],
    workspaces: [{ id: 'wsA', path: projA, sessionIds: [SID] }],
  })
  check('铺垫：删除前 missingSessionPaths 含该会话', missingSessionPaths.has(SID))

  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') return registry
      if (name === 'sessions') return { list: () => [], get: () => undefined }
      return undefined
    },
    on: () => () => {},
    emit: () => {},
    parallel: async () => {},
  }

  let error = null
  quiet()
  try {
    await __test.destroySession(ctx, SID)
  } catch (err) {
    error = err
  }
  loud()

  check('rc.2 删除不抛异常', error === null, error ? String(error.message) : '')
  check('物理目录已删除', !fs.existsSync(sessionDir))
  check('missingSessionPaths 已摘掉该 ID', !missingSessionPaths.has(SID), [...missingSessionPaths].join(','))
  // registry 可用时插件刻意不碰 workspace.json（整篇重写会与宿主写链竞态），
  // 归属除名走的是原生 entity.detachSession，所以这里断言内存记录。
  check(
    '工作区实体已除名',
    !entities[0].record.sessionIds.includes(SID),
    entities[0].record.sessionIds.join(','),
  )
  check(
    'registry 可用时不改写 workspace.json（避免与写链竞态）',
    JSON.parse(fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'))
      .tables.workspaces.wsA.sessionIds.includes(SID),
  )

  fs.rmSync(home, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// 2) 迁移：indexHeader 快路径 & 降级分支都不得留下 missing 残留
// ---------------------------------------------------------------------------

{
  const { home, projA, projB } = makeHome()
  const sessionsRoot = path.join(home, 'sessions')
  const SID = 'session-rc2-move'
  writeSession(sessionsRoot, __test.projectKey(projA), SID, headerLine(SID, projA))

  fs.writeFileSync(
    path.join(home, 'storages', 'workspace.json'),
    `${JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { workspaceIds: ['wsA', 'wsB'], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: {
        workspaces: {
          wsA: { path: projA, title: 'A', sessionIds: [SID], createdAt: 'x', updatedAt: 'x' },
          wsB: { path: projB, title: 'B', sessionIds: [], createdAt: 'x', updatedAt: 'x' },
        },
      },
    }, null, 2)}\n`,
  )

  process.env.DSH_HOME = home
  __test.invalidateSessionCaches()

  const { registry, missingSessionPaths } = makeRegistry({
    missing: [SID],
    workspaces: [
      { id: 'wsA', path: projA, sessionIds: [SID] },
      { id: 'wsB', path: projB, sessionIds: [] },
    ],
  })

  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') return registry
      if (name === 'sessions') return { get: () => undefined, list: () => [] }
      return undefined
    },
    on: () => () => {},
    emit: () => {},
    parallel: async () => {},
  }

  let error = null
  quiet()
  try {
    await __test.moveSession(ctx, SID, 'wsB')
  } catch (err) {
    error = err
  }
  loud()

  check('rc.2 迁移成功', error === null, error ? String(error.message) : '')
  check('迁移后 missingSessionPaths 不再含该 ID', !missingSessionPaths.has(SID), [...missingSessionPaths].join(','))
  check('目标目录已就位', fs.existsSync(path.join(sessionsRoot, __test.projectKey(projB), SID)))

  fs.rmSync(home, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// 3) 降级分支：indexHeader 不可用 / 抛错时，逐条失效同样要清 missing
// ---------------------------------------------------------------------------

{
  const { home, projA, projB } = makeHome()
  const sessionsRoot = path.join(home, 'sessions')
  const SID = 'session-rc2-fallback'
  writeSession(sessionsRoot, __test.projectKey(projA), SID, headerLine(SID, projA))

  fs.writeFileSync(
    path.join(home, 'storages', 'workspace.json'),
    `${JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { workspaceIds: ['wsA', 'wsB'], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: {
        workspaces: {
          wsA: { path: projA, title: 'A', sessionIds: [SID], createdAt: 'x', updatedAt: 'x' },
          wsB: { path: projB, title: 'B', sessionIds: [], createdAt: 'x', updatedAt: 'x' },
        },
      },
    }, null, 2)}\n`,
  )

  process.env.DSH_HOME = home
  __test.invalidateSessionCaches()

  const { registry, missingSessionPaths } = makeRegistry({
    missing: [SID],
    workspaces: [
      { id: 'wsA', path: projA, sessionIds: [SID] },
      { id: 'wsB', path: projB, sessionIds: [] },
    ],
  })
  // 让快路径必定失败，逼出「逐条失效」的兜底分支
  registry.indexHeader = async () => {
    throw new Error('indexHeader unavailable (simulated)')
  }
  registry.replaceHeaderIndex = async () => {
    throw new Error('replaceHeaderIndex unavailable (simulated)')
  }

  const ctx = {
    get(name) {
      if (name === 'workspaceRegistry') return registry
      if (name === 'sessions') return { get: () => undefined, list: () => [] }
      return undefined
    },
    on: () => () => {},
    emit: () => {},
    parallel: async () => {},
  }

  let error = null
  quiet()
  try {
    await __test.moveSession(ctx, SID, 'wsB')
  } catch (err) {
    error = err
  }
  loud()

  check('降级分支下迁移仍成功', error === null, error ? String(error.message) : '')
  check('降级分支也清掉了 missingSessionPaths', !missingSessionPaths.has(SID), [...missingSessionPaths].join(','))
  check('降级分支下目录仍到位', fs.existsSync(path.join(sessionsRoot, __test.projectKey(projB), SID)))

  fs.rmSync(home, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
