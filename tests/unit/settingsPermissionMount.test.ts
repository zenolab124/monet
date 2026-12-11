import { readFileSync } from 'node:fs'
import { compile, createSSRApp, defineComponent, h } from 'vue'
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
      setup: () => ({ isMac, activeTab }),
      render,
    })
    app.config.globalProperties.$t = (key: string) => key
    await renderToString(app)
    expect(setup).toHaveBeenCalledTimes(mounts ? 1 : 0)
  })
})
