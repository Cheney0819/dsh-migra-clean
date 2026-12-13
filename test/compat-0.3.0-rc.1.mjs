/**
 * 宿主版本对齐回归：DeepSeek Harness 0.3.0-rc.1。
 *
 *   node test/compat-0.3.0-rc.1.mjs
 *
 * 0.2.2-rc.5 → 0.3.0-rc.1 之间插件依赖的宿主面发生了 4 处静默变化，
 * 全部不会抛异常、只会「悄悄不生效」，所以必须逐条钉死：
 *
 *   1. `sessionProjectionCache.cachedSnapshot` / `cachedPredecessorTitle` 被移除，
 *      冷会话标题改由 `sessionProjections.getProjectionsFromCache` 提供。
 *   2. 会话条目的发布态字段 `announcing` 被收进 `announcement` 状态机，
 *      「发布中不要动文件」的保护必须继续成立。
 *   3. `workspaceRegistry.indexHeader` 改成 `(header, SessionCwd)`，
 *      只传一个参数会让精准索引静默失效、退回全量重建。
 *   4. `sessionPersistence.tracker` 新增 `closeCompletion(id)`，
 *      宿主自己关闭写句柄期间必须等它落定再 rename（Windows 上尤其致命）。
 *
 * 全程只碰临时 DSH_HOME，不读不写真实 ~/.dsh。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { __test } from '../lib/index.js'
import pkg from '../package.json' with { type: 'json' }

const CHECKSUM = { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } }

let failures = 0
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}

// ---------------------------------------------------------------------------
// 0) 声明的 dsh 范围必须真的覆盖 0.3.0-rc.1（DSH 用 includePrerelease: true 判定）
// ---------------------------------------------------------------------------

/** 逐段解析 `1.2.3-rc.1+build`；非法返回 null。 */
function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (match === null) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] === undefined ? [] : match[4].split('.'),
  }
}

/** SemVer 2.0.0 §11 的优先级比较：无 prerelease 的版本更高。 */
function compareVersion(left, right) {
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0
  if (left.pre.length === 0) return 1
  if (right.pre.length === 0) return -1
  const length = Math.max(left.pre.length, right.pre.length)
  for (let i = 0; i < length; i += 1) {
    const a = left.pre[i]
    const b = right.pre[i]
    if (a === undefined) return -1
    if (b === undefined) return 1
    const aNumeric = /^\d+$/.test(a)
    const bNumeric = /^\d+$/.test(b)
    if (aNumeric && bNumeric) {
      if (Number(a) !== Number(b)) return Number(a) < Number(b) ? -1 : 1
      continue
    }
    if (aNumeric !== bNumeric) return aNumeric ? -1 : 1
    if (a !== b) return a < b ? -1 : 1
  }
  return 0
}

/** 只支持 `>=x.y.z[-pre] <a.b.c[-pre]` 这种「下限 + 上限」写法（本插件就用这个）。 */
function satisfiesRange(versionText, range) {
  const version = parseVersion(versionText)
  if (version === null) return false
  for (const raw of range.trim().split(/\s+/)) {
    const match = /^(>=|<|<=|>)(.+)$/.exec(raw)
    if (match === null) return false
    const bound = parseVersion(match[2])
    if (bound === null) return false
    const order = compareVersion(version, bound)
    if (match[1] === '>=' && order < 0) return false
    if (match[1] === '>' && order <= 0) return false
    if (match[1] === '<' && order >= 0) return false
    if (match[1] === '<=' && order > 0) return false
  }
  return true
}

const declaredRange = pkg.engines?.dsh
check('engines.dsh 已声明', typeof declaredRange === 'string' && declaredRange.trim() !== '', String(declaredRange))
check('engines.dsh 接受 0.3.0-rc.1', satisfiesRange('0.3.0-rc.1', declaredRange), declaredRange)
check('engines.dsh 仍接受 0.2.2-rc.5', satisfiesRange('0.2.2-rc.5', declaredRange), declaredRange)
check('engines.dsh 拒绝未验证的 0.4.0', !satisfiesRange('0.4.0', declaredRange), declaredRange)
check('engines.dsh 连 0.4.0 的预发布也拒绝', !satisfiesRange('0.4.0-rc.1', declaredRange), declaredRange)
check('自检：范围解析器能拒绝越界版本', !satisfiesRange('0.1.0', '>=0.2.2-rc.5 <0.4.0'))

// ---------------------------------------------------------------------------
// 1) 冷会话标题：0.3 只剩 getProjectionsFromCache
// ---------------------------------------------------------------------------

{
  const calls = []
  const ctx = {
    get(name) {
      if (name === 'sessions') return undefined
      if (name === 'sessionProjections') {
        return {
          snapshot: () => undefined,
          getProjectionsFromCache: (header, keys, options) => {
            calls.push({ id: header.id, keys, options })
            return { asOfSeq: 3, values: { title: '0.3 标题' }, meta: {} }
          },
        }
      }
      // 0.3 的缓存服务已经没有 cachedSnapshot / cachedPredecessorTitle
      if (name === 'sessionProjectionCache') return { checkpointRowsForHeader: () => undefined }
      return undefined
    },
  }
  const title = __test.sessionTitleOf(ctx, { id: 's1', cwd: 'C:/x' }, undefined)
  check('标题改走 getProjectionsFromCache', title === '0.3 标题', String(title))
  check(
    '缓存读取带 acceptLowerFormatVersion',
    calls.length === 1 && calls[0].options?.acceptLowerFormatVersion === true && Array.isArray(calls[0].keys),
    JSON.stringify(calls[0] ?? null),
  )
}

{
  // 0.2 形状必须继续可用（老宿主上 cachedSnapshot 仍是唯一来源）
  const legacy = {
    get: (name) => (name === 'sessionProjectionCache'
      ? { cachedSnapshot: () => ({ values: { title: '0.2 标题' } }) }
      : undefined),
  }
  check('0.2 cachedSnapshot 仍可用', __test.sessionTitleOf(legacy, { id: 's1' }, undefined) === '0.2 标题')
  // 两种形状都没有时只能返回 null，绝不能抛
  check('无缓存来源时返回 null', __test.sessionTitleOf({ get: () => undefined }, { id: 's1' }, undefined) === null)
}

// ---------------------------------------------------------------------------
// 2) 发布态字段：announcing → announcement 状态机
// ---------------------------------------------------------------------------

check('发布态：announcement=dispatching 视为发布中', __test.sessionEntryPublishing({ announcement: 'dispatching' }) === true)
check('发布态：announcement=pending 不阻塞', __test.sessionEntryPublishing({ announcement: 'pending' }) === false)
check('发布态：announcement=done 不阻塞', __test.sessionEntryPublishing({ announcement: 'done' }) === false)
check('发布态：0.2 的 appending 仍然认', __test.sessionEntryPublishing({ appending: true }) === true)
check('发布态：0.2 的 announcing 仍然认', __test.sessionEntryPublishing({ announcing: true }) === true)
check('发布态：空条目安全', __test.sessionEntryPublishing(undefined) === false)

// ---------------------------------------------------------------------------
// 3) quiesce：关写句柄 → 等 closeCompletion → detach → 确认已释放
// ---------------------------------------------------------------------------

{
  const order = []
  const store = new Map([['s1', { id: 's1', session: { id: 's1', header: { id: 's1' } }, announcement: 'pending', appending: false }]])
  const agentStore = new Map([['s1', { agent: { id: 's1' } }]])
  const handle = {
    id: 's1',
    access: 'write',
    close: async () => {
      order.push('close')
    },
  }
  const ctx = {
    get(name) {
      if (name === 'sessions') {
        return {
          get: (id) => store.get(id)?.session,
          list: () => [...store.values()].map((entry) => entry.session),
          flush: async () => true,
          store,
          detachEntered: (entry) => {
            order.push('detach-session')
            store.delete(entry.id)
          },
        }
      }
      if (name === 'agents') {
        return {
          get: () => undefined,
          store: agentStore,
          detachEntered: () => {
            order.push('detach-agent')
          },
        }
      }
      if (name === 'sessionPersistence') {
        return {
          tracker: {
            openHandles: new Set([handle]),
            closeCompletion: (id) => {
              order.push(`close-completion:${id}`)
              return Promise.resolve()
            },
          },
        }
      }
      return undefined
    },
    parallel: async (event) => {
      order.push(event)
    },
  }

  let result = null
  let error = null
  try {
    result = await __test.quiesceSessionForFileOps(ctx, 's1')
  } catch (err) {
    error = err
  }
  check('quiesce 不抛异常', error === null, error ? String(error.message) : '')
  check('quiesce 报告曾释放活会话', result?.wasLive === true, JSON.stringify(result))
  check('quiesce 真的关掉了写句柄', order.includes('close'), order.join(' → '))
  check('quiesce 等待了 closeCompletion', order.includes('close-completion:s1'), order.join(' → '))
  check('quiesce 调用了 workspace/session-stop', order.includes('workspace/session-stop'), order.join(' → '))
  check('quiesce 把会话从 store 摘掉', !store.has('s1'), [...store.keys()].join(','))
  check(
    '顺序：关句柄 → 等关闭 → detach',
    order.indexOf('close') < order.indexOf('close-completion:s1')
      && order.indexOf('close-completion:s1') < order.indexOf('detach-session'),
    order.join(' → '),
  )
}

{
  // 发布中的会话必须被挡住，不能去动文件
  const store = new Map([['s2', { id: 's2', session: { id: 's2' }, announcement: 'dispatching' }]])
  const ctx = {
    get(name) {
      if (name === 'sessions') {
        return {
          get: (id) => store.get(id)?.session,
          list: () => [],
          flush: async () => true,
          store,
          detachEntered: () => store.delete('s2'),
        }
      }
      return undefined
    },
    parallel: async () => {},
  }
  let error = null
  try {
    await __test.quiesceSessionForFileOps(ctx, 's2')
  } catch (err) {
    error = err
  }
  check('发布中的会话会被安全中止', error !== null && /发布中/.test(error.message), error ? error.message : 'no error')
  check('发布中的会话没有被 detach', store.has('s2'))
}

// ---------------------------------------------------------------------------
// 4) indexHeader(header, SessionCwd)：精准索引在 0.3 上必须真的生效
// ---------------------------------------------------------------------------

{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'migra-030-'))
  const sessionsRoot = path.join(home, 'sessions')
  const projA = path.join(home, 'proj-a')
  const projB = path.join(home, 'proj-b')
  fs.mkdirSync(projA, { recursive: true })
  fs.mkdirSync(projB, { recursive: true })
  fs.mkdirSync(path.join(home, 'storages'), { recursive: true })

  const header = (id, cwd) => JSON.stringify({
    type: 'session', version: 4, id, createdAt: 1, isSeeded: false, delegationDepth: 0, cwd,
  })
  const sessionDir = path.join(sessionsRoot, __test.projectKey(projA), 's1')
  fs.mkdirSync(sessionDir, { recursive: true })
  fs.writeFileSync(path.join(sessionDir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(`${header('s1', projA)}\n`), CHECKSUM))
  fs.writeFileSync(
    path.join(home, 'storages', 'workspace.json'),
    `${JSON.stringify({
      unit: { name: 'workspace', version: 2 },
      global: { workspaceIds: ['wsA', 'wsB'], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: {
        workspaces: {
          wsA: { path: projA, title: 'A', sessionIds: ['s1'], createdAt: 'x', updatedAt: 'x' },
          wsB: { path: projB, title: 'B', sessionIds: [], createdAt: 'x', updatedAt: 'x' },
        },
      },
    }, null, 2)}\n`,
  )

  process.env.DSH_HOME = home
  __test.invalidateSessionCaches()

  const headers = new Map()
  const indexCalls = []
  let rebuilt = false
  const source = {
    record: { path: projA, sessionIds: ['s1'] },
    detachSession: async (id) => {
      source.record.sessionIds = source.record.sessionIds.filter((entry) => entry !== id)
    },
    attachSession: async (id) => {
      if (!source.record.sessionIds.includes(id)) source.record.sessionIds.push(id)
    },
  }
  const target = {
    record: { path: projB, sessionIds: [] },
    detachSession: async (id) => {
      target.record.sessionIds = target.record.sessionIds.filter((entry) => entry !== id)
    },
    attachSession: async (id) => {
      target.record.sessionIds.push(id)
    },
  }
  const registry = {
    list: () => [source, target],
    get: (id) => (id === 'wsA' ? source : id === 'wsB' ? target : undefined),
    headers,
    sessionPaths: new Map(),
    invalidSessionPaths: new Map(),
    // 0.3.0-rc.1 的真实签名：第二个参数是 SessionCwd，缺了就抛
    indexHeader: async (sessionHeader, cwd) => {
      indexCalls.push({ id: sessionHeader.id, cwd })
      if (!cwd || typeof cwd.path !== 'string' || cwd.status !== 'directory') {
        throw new Error('indexHeader 需要 (header, { status: "directory", path })')
      }
      headers.set(sessionHeader.id, { ...sessionHeader, cwd: cwd.path })
    },
    replaceHeaderIndex: async () => {
      rebuilt = true
    },
    listStoredHeaders: async () => [],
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
  try {
    await __test.moveSession(ctx, 's1', 'wsB')
  } catch (err) {
    error = err
  }
  check('0.3 形状下迁移成功', error === null, error ? String(error.message) : '')
  check('indexHeader 收到 SessionCwd 第二参', indexCalls.length > 0 && indexCalls[0].cwd?.path === projB, JSON.stringify(indexCalls[0] ?? null))
  check('没有退回全量重建索引', rebuilt === false)
  check('header 索引指向新 cwd', headers.get('s1')?.cwd === projB, String(headers.get('s1')?.cwd))
  check('归属已迁到目标工作区', target.record.sessionIds.includes('s1') && !source.record.sessionIds.includes('s1'))
  check('目录已搬到目标项目', fs.existsSync(path.join(sessionsRoot, __test.projectKey(projB), 's1')))

  fs.rmSync(home, { recursive: true, force: true })
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
