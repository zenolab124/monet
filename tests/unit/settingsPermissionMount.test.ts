import { readFileSync } from 'node:fs'
import { compile, createRenderer, createSSRApp, defineComponent, h, nextTick, ref } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'

const { descriptor } = parse(readFileSync(
  new URL('../../src/views/SettingsView.vue', import.meta.url),
  'utf8',
))
const section = descriptor.template?.content.match(
  /<section\b[^>]*>(?:(?!<\/section>)[\s\S])*?<PermissionsPanel\s*\/>(?:(?!<\/section>)[\s\S])*?<\/section>/,
)?.[0]
if (!section) throw new Error('Missing permission diagnostics section')

const render = compile(section)
const tabButton = descriptor.template?.content.match(
  /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?settings\.permissionsNav(?:(?!<\/button>)[\s\S])*?<\/button>/,
)?.[0]
if (!tabButton) throw new Error('Missing permissions tab button')

interface TestNode {
  type: string
  text: string
  style: { display: string }
  props: Record<string, unknown>
  children: TestNode[]
  parent: TestNode | null
}

const node = (type: string, text = ''): TestNode => ({
  type, text, style: { display: '' }, props: {}, children: [], parent: null,
})

function detach(child: TestNode) {
  if (!child.parent) return
  const siblings = child.parent.children
  const i = siblings.indexOf(child)
  if (i >= 0) siblings.splice(i, 1)
  child.parent = null
}

const renderer = createRenderer<TestNode, TestNode>({
  createElement: type => node(type),
  createText: text => node('#text', text),
  createComment: text => node('#comment', text),
  setText: (child, text) => { child.text = text },
  setElementText: (child, text) => { child.text = text; child.children = [] },
  parentNode: child => child.parent,
  nextSibling: child => child.parent?.children[child.parent.children.indexOf(child) + 1] ?? null,
  insert: (child, parent, anchor = null) => {
    detach(child)
    const i = anchor ? parent.children.indexOf(anchor) : -1
    parent.children.splice(i < 0 ? parent.children.length : i, 0, child)
    child.parent = parent
  },
  remove: detach,
  patchProp: (child, key, _prev, value) => { child.props[key] = value },
})

function find(root: TestNode, type: string): TestNode | undefined {
  return root.type === type ? root : root.children.map(child => find(child, type)).find(Boolean)
}

describe('settings permission diagnostics', () => {
  it.each([
    [true, 'general', false],
    [true, 'permissions', true],
    [false, 'permissions', false],
  ])('mounts diagnostics only on their macOS tab (%s, %s)', async (isMac, activeTab, mounts) => {
    // The real panel requests system diagnostics when mounted.
    const setup = vi.fn(() => () => h('div', 'permission diagnostics'))
    const PermissionsPanel = defineComponent({ setup })
    const app = createSSRApp({
      components: { PermissionsPanel },
      setup: () => ({ isMac, activeTab, permissionsVisited: activeTab === 'permissions' }),
      render,
    })
    app.config.globalProperties.$t = (key: string) => key
    await renderToString(app)
    expect(setup).toHaveBeenCalledTimes(mounts ? 1 : 0)
  })

  it('retains a pending diagnostic and its result across tab switches', async () => {
    const activeTab = ref('system')
    const permissionsVisited = ref(false)
    let finish!: (value: string) => void
    const pending = new Promise<string>(resolve => { finish = resolve })
    const setup = vi.fn(() => {
      const status = ref('idle')
      return () => h('output', {
        onClick: () => {
          status.value = 'checking'
          void pending.then(result => { status.value = result })
        },
      }, status.value)
    })
    const root = node('root')
    const app = renderer.createApp({
      components: { PermissionsPanel: defineComponent({ setup }) },
      setup: () => ({ isMac: true, activeTab, permissionsVisited }),
      render: compile(`<div>${tabButton}${section}</div>`),
    })
    app.config.globalProperties.$t = (key: string) => key
    const click = async (type: string) => {
      const handler = find(root, type)?.props.onClick
      if (typeof handler !== 'function') throw new Error(`Missing ${type} click handler`)
      handler()
      await nextTick()
    }
    app.mount(root)
    try {
      expect(setup).not.toHaveBeenCalled()
      await click('button')
      expect(setup).toHaveBeenCalledTimes(1)
      await click('output')
      expect(find(root, 'output')?.text).toBe('checking')
      activeTab.value = 'system'
      await nextTick()
      expect(find(root, 'section')?.style.display).toBe('none')
      await click('button')
      expect(setup).toHaveBeenCalledTimes(1)
      expect(find(root, 'section')?.style.display).toBe('')
      expect(find(root, 'output')?.text).toBe('checking')
      finish('complete')
      await pending
      await nextTick()
      expect(find(root, 'output')?.text).toBe('complete')
    } finally {
      app.unmount()
    }
  })
})
