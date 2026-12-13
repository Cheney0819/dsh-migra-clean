/**
 * 客户端模块装载冒烟：不需要浏览器，也能证明 client.js 在宿主模块表里能被
 * 解析、工厂能跑完、`apply(ctx)` 能把三个插槽注册上去。
 *
 *   node test/client-load.mjs
 *
 * 为什么单独存在：本仓库的深度 UI 回归（test/run.mjs + test/drag.test.html）
 * 需要一个真 Chromium；CI 或干净机器上经常只有 Edge/无浏览器，于是「客户端
 * 半边到底有没有挂上」就没人守了。而历史上升级最容易悄悄坏掉的正是这一层
 * （`dsh.client.inject` 里的包改名、插槽改名、slots.register 签名变化），
 * 坏了的表现是「右键菜单不出现」，不会抛任何错误。
 *
 * 这里用一个最小的 DOM/模块表替身，断言：
 *   1. 模块 id / name / inject 与包清单一致；
 *   2. apply() 注册了 shell.overlay、两个侧边栏菜单项、会话头部按钮；
 *   3. 全程没有 console.error / console.warn（注册失败在插件里是 warn 降级）；
 *   4. 卸载时所有 effect 都能干净 dispose，且不抛。
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'client.js'), 'utf8')

let failures = 0
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures += 1
}

// ---------------------------------------------------------------------------
// 最小 DOM / 模块表替身
// ---------------------------------------------------------------------------

const noop = () => {}
const element = () => ({
  style: {},
  dataset: {},
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  setAttribute: noop,
  removeAttribute: noop,
  hasAttribute: () => false,
  getAttribute: () => null,
  appendChild: noop,
  removeChild: noop,
  remove: noop,
  querySelector: () => null,
  querySelectorAll: () => [],
  textContent: '',
})
const fakeReact = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, noop],
  useEffect: noop,
  useLayoutEffect: noop,
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  Fragment: 'Fragment',
}

const documentStub = {
  head: element(),
  body: element(),
  documentElement: { style: {} },
  createElement: () => element(),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  activeElement: null,
  elementFromPoint: () => null,
  addEventListener: noop,
  removeEventListener: noop,
  elementsFromPoint: () => [],
}

let loaded = null
const windowStub = {
  document: documentStub,
  addEventListener: noop,
  removeEventListener: noop,
  innerWidth: 1280,
  innerHeight: 800,
  location: { reload: noop },
  navigator: { userAgent: 'node' },
  __ModuleLoader__: {
    load: ({ id, factory }) => {
      loaded = { id, exports: factory((name) => {
        if (name === 'react') return fakeReact
        throw new Error(`unknown module ${name}`)
      }) }
    },
  },
}

const errors = []
const warnings = []
const sandbox = {
  document: documentStub,
  window: windowStub,
  navigator: windowStub.navigator,
  location: windowStub.location,
  fetch: async () => ({ ok: true, json: async () => ({ ok: true, workspaces: [] }) }),
  setTimeout,
  clearTimeout,
  setImmediate,
  queueMicrotask,
  HTMLElement: class {},
  Node: class {},
  Event: class {},
  console: {
    log: noop,
    warn: (...args) => warnings.push(args.join(' ')),
    error: (...args) => errors.push(args.join(' ')),
    info: noop,
    debug: noop,
  },
}
sandbox.globalThis = sandbox
sandbox.window.window = windowStub

vm.runInContext(source, vm.createContext(sandbox), { filename: 'client.js' })

check('模块表里注册了自己', loaded !== null && loaded.id === 'dsh-migra-clean', String(loaded?.id))
const clientExports = loaded?.exports ?? {}
check('导出 name', clientExports.name === 'dsh-migra-clean', String(clientExports.name))
check('导出 inject 含 slots', Array.isArray(clientExports.inject) && clientExports.inject.includes('slots'), JSON.stringify(clientExports.inject))
check('导出 apply 函数', typeof clientExports.apply === 'function')
check('装载过程没有报错', errors.length === 0, errors.join(' | '))

// ---------------------------------------------------------------------------
// apply(ctx)：插槽注册必须真的发生
// ---------------------------------------------------------------------------

const registrations = []
const effects = []
const ctx = {
  effect(fn, label) {
    const dispose = fn()
    effects.push({ label, dispose })
    return () => dispose?.()
  },
  get: () => undefined,
  on: () => () => {},
  slots: {
    inject(name, callback) {
      registrations.push({ kind: 'inject', name })
      callback()
    },
    register(options, component) {
      registrations.push({
        kind: 'register',
        name: options.name,
        id: options.id,
        order: options.order,
        component: typeof component,
      })
      return () => {}
    },
  },
}

let applyError = null
try {
  clientExports.apply(ctx)
} catch (err) {
  applyError = err
}
check('apply 不抛异常', applyError === null, applyError ? String(applyError.message) : '')
check('apply 期间没有 warn（插槽降级会走 warn）', warnings.length === 0, warnings.join(' | '))

const registered = (name, id) => registrations.some((entry) => entry.kind === 'register' && entry.name === name && entry.id === id)
check('注册 shell.overlay 浮层', registered('shell.overlay', 'dsh-migra-clean-overlay'))
check('注册侧边栏「移动到工作区」菜单项', registered('sidebar.workspaces.session.menu.item', 'dsh-migra-clean-move-item'))
check('注册侧边栏「删除会话」菜单项', registered('sidebar.workspaces.session.menu.item', 'dsh-migra-clean-session-item'))
check('注册会话头部「移动」按钮', registered('conversation.session.header.actions', 'dsh-migra-clean-header-move-btn'))
check(
  '每个注册项都带组件',
  registrations.filter((entry) => entry.kind === 'register').every((entry) => entry.component === 'function'),
  registrations.map((entry) => `${entry.id}:${entry.component}`).join(','),
)
check('三条 effect 都拿到了 disposer', effects.length >= 3 && effects.every((entry) => typeof entry.dispose === 'function'), `${effects.length} effects: ${effects.map((entry) => entry.label).join(', ')}`)

// ---------------------------------------------------------------------------
// 卸载：所有 effect 干净 dispose
// ---------------------------------------------------------------------------

let disposeError = null
try {
  for (const entry of [...effects].reverse()) entry.dispose()
} catch (err) {
  disposeError = err
}
check('卸载不抛异常', disposeError === null, disposeError ? String(disposeError.message) : '')
check('卸载期间没有 error 日志', errors.length === 0, errors.join(' | '))

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
