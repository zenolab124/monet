import { readFileSync } from 'node:fs'
import { effectScope, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { useArchiveSearch } from '@/composables/useArchiveSearch'
import { useProjects } from '@/composables/useProjects'
import type { Project, SessionSummary } from '@/types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(null) }))

const claude = { engineId: 'claude', instanceId: 'local' }
const codex = { engineId: 'codex', instanceId: 'local' }
const remote = { engineId: 'codex', instanceId: 'mirror' }

function session(id: string, engine: typeof claude, nativeId = id, host?: string): SessionSummary {
  return {
    id, title: id, engine, engine_name: engine.engineId,
    reference: { engine, nativeId },
    source_meta: host ? { remoteHost: host } : {},
  } as SessionSummary
}

function project(id: string, source_path: string, sessions: SessionSummary[]): Project {
  return {
    id, source_path, sessions, engine: sessions[0]?.engine,
    display_path: source_path, session_count: sessions.length, last_active: null,
  }
}

function hit(value: SessionSummary) {
  return { session: value.reference, title: null, snippet: value.id }
}

const a = session('claude-a', claude, 'shared-id')
const b = session('codex-a', codex, 'shared-id')
const c = session('codex-b', codex)
const mirrored = session('remote-a', remote, 'shared-id', 'other-host')
const outside = session('outside', codex)
const archive = useProjects()
const ipc = vi.mocked(invoke)
const tick = () => vi.advanceTimersByTimeAsync(300)
let scope = effectScope()

function archiveSearch() {
  return scope.run(() => useArchiveSearch(archive.filteredSessions, ref(true)))!
}

beforeEach(() => {
  scope = effectScope()
  vi.useFakeTimers()
  ipc.mockReset()
  archive.selectedProjectIds.value = new Set()
  archive.selectedEngineIds.value = new Set()
  archive.projects.value = [
    project('raw-claude', '/work/a', [a]),
    project('raw-codex', '/work/a', [b]),
    project('raw-codex-b', '/work/b', [c]),
    project('raw-mirror', '/work/a', [mirrored]),
    project('raw-outside', '/outside', [outside]),
  ]
})

afterEach(() => {
  scope.stop()
  archive.projects.value = []
  vi.useRealTimers()
})

describe('Archive keyword search', () => {
  it('uses actual local membership across selected buckets and engine instances', async () => {
    archive.selectedProjectIds.value = new Set(['archive.path:/work/a', 'archive.path:/work/b'])
    const ownSearch = archiveSearch()
    ipc.mockResolvedValueOnce([hit(a)]).mockResolvedValueOnce([hit(b), hit(c), hit(outside), hit(mirrored)])
    ownSearch.query.value = ' term '
    await tick()
    expect(ipc.mock.calls).toEqual([
      ['engine_search', { query: { text: 'term', instance: claude, limit: 100, sessionIds: ['shared-id'] } }],
      ['engine_search', { query: { text: 'term', instance: codex, limit: 100, sessionIds: ['shared-id', 'codex-b'] } }],
    ])
    expect(ownSearch.hits.value.map(result => result.id)).toEqual(['claude-a', 'codex-a', 'codex-b'])
  })

  it('never broadens explicit empty or same-path remote selections', async () => {
    const ownSearch = archiveSearch()
    for (const id of ['archive.host:other-host|path:/work/a', 'archive.path:/missing']) {
      archive.selectedProjectIds.value = new Set([id])
      ownSearch.query.value += 'term'
      await tick()
      expect(ownSearch.noSearchableSessions.value).toBe(true)
      expect(ownSearch.hits.value).toEqual([])
    }
    expect(ipc).not.toHaveBeenCalled()
  })

  it('drops stale responses after a bucket switch or clear, with no hidden view requests', async () => {
    const enabled = ref(true)
    archive.selectedProjectIds.value = new Set(['archive.path:/work/b'])
    const ownSearch = scope.run(() => useArchiveSearch(archive.filteredSessions, enabled))!
    let initial!: (hits: unknown[]) => void
    ipc.mockReturnValueOnce(new Promise(resolve => { initial = resolve }))
    ownSearch.query.value = 'initial'
    await tick()
    archive.selectedProjectIds.value = new Set(['archive.path:/outside'])
    let next!: (hits: unknown[]) => void
    ipc.mockReturnValueOnce(new Promise(resolve => { next = resolve }))
    await tick()
    initial([hit(c)])
    await vi.advanceTimersByTimeAsync(0)
    expect(ownSearch.hits.value).toEqual([])
    expect(ownSearch.searching.value).toBe(true)
    ownSearch.query.value = ''
    next([hit(outside)])
    await vi.advanceTimersByTimeAsync(0)
    expect(ownSearch.active.value).toBe(false)
    expect(ownSearch.searching.value).toBe(false)
    expect(ownSearch.hits.value).toEqual([])
    enabled.value = false
    ownSearch.query.value = 'hidden'
    await tick()
    expect(ipc).toHaveBeenCalledTimes(2)
  })

  it('communicates partial engine failures without showing unrelated returns', async () => {
    archive.selectedProjectIds.value = new Set(['archive.path:/work/a'])
    const ownSearch = archiveSearch()
    ipc.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce([hit(b), hit(outside)])
    ownSearch.query.value = 'term'
    await tick()
    expect(ownSearch.hits.value.map(result => result.id)).toEqual(['codex-a'])
    expect(ownSearch.partial.value).toBe(true)
    expect(ownSearch.failed.value).toBe(false)
  })

  it('uses the existing session detail selection path and preserves the list on clear', () => {
    const view = readFileSync('src/views/SessionsView.vue', 'utf8')
    expect(view).toContain('@click="openSearchResult(hit.id)"')
    expect(view).toMatch(/function openSearchResult\(id: string\) \{[\s\S]+?selectSession\(id\)/)
    expect(view).toContain('v-show="!active"')
    expect(view).toContain(':session="selectedSession" :session-id="selectedSessionId" mode="archive"')
  })
})
