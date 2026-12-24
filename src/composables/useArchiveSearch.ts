import { computed, ref, watch, type Ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { sessionHost } from '@/composables/useProjects'
import { instanceKey, sessionKey } from '@/engines/identity'
import type { EngineInstanceId, SessionRef } from '@/engines/types'
import type { SessionSummary } from '@/types'

interface WireHit { session: SessionRef; title: string | null; snippet: string }
export interface ArchiveHit { id: string; title: string | null; snippet: string; engine?: string }
const LIMIT = 100

export function scopeArchiveSearch(sessions: readonly SessionSummary[]) {
  const byRef = new Map<string, SessionSummary>()
  const requests = new Map<string, { instance: EngineInstanceId; ids: Set<string> }>()
  for (const session of sessions) {
    const reference = session.reference
    if (!reference || sessionHost(session)) continue
    byRef.set(sessionKey(reference), session)
    const key = instanceKey(reference.engine)
    const request = requests.get(key) ?? { instance: reference.engine, ids: new Set<string>() }
    request.ids.add(reference.nativeId)
    requests.set(key, request)
  }
  return { byRef, requests }
}

export function useArchiveSearch(sessions: Readonly<Ref<SessionSummary[]>>, enabled: Readonly<Ref<boolean>>) {
  const query = ref('')
  const hits = ref<ArchiveHit[]>([])
  const searching = ref(false)
  const failed = ref(false)
  const partial = ref(false)
  const scoped = computed(() => scopeArchiveSearch(sessions.value))
  const noSearchableSessions = computed(() => !scoped.value.requests.size)
  const active = computed(() => Boolean(query.value.trim()))

  watch([query, scoped, enabled], ([raw, scope, isEnabled], _, cleanup) => {
    hits.value = []
    failed.value = false
    partial.value = false
    const q = raw.trim()
    searching.value = Boolean(q && isEnabled && scope.requests.size)
    if (!searching.value) return
    let stale = false
    const timer = setTimeout(async () => {
      const responses = await Promise.allSettled([...scope.requests.values()].map(async ({ instance, ids }) =>
        invoke<WireHit[]>('engine_search', { query: { text: q, instance, limit: LIMIT, sessionIds: [...ids] } }),
      ))
      if (stale) return
      const resultById = new Map<string, ArchiveHit>()
      let failures = 0
      for (const response of responses) {
        if (response.status === 'rejected') {
          failures++
          continue
        }
        partial.value ||= response.value.length >= LIMIT
        for (const hit of response.value) {
          const session = scope.byRef.get(sessionKey(hit.session))
          if (session) resultById.set(session.id, {
            id: session.id,
            title: hit.title ?? session.title,
            snippet: hit.snippet,
            engine: session.engine_name,
          })
        }
      }
      hits.value = sessions.value.flatMap(session => {
        const hit = resultById.get(session.id)
        if (!hit) return []
        resultById.delete(session.id)
        return [hit]
      })
      failed.value = failures === responses.length
      partial.value ||= failures > 0 && !failed.value
      searching.value = false
    }, 300)
    cleanup(() => {
      stale = true
      clearTimeout(timer)
    })
  }, { flush: 'sync' })

  return { query, hits, active, searching, failed, partial, noSearchableSessions }
}
