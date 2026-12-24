<script setup lang="ts">
import { ref, computed, onUnmounted } from 'vue'
import ProjectSidebar from '@/components/ProjectSidebar.vue'
import SessionList from '@/components/SessionList.vue'
import TagManagerDialog from '@/components/archive/TagManagerDialog.vue'
import UnifiedSessionDetail from '@/components/session/UnifiedSessionDetail.vue'
import { useUiState } from '@/composables/useUiState'
import { useProjects } from '@/composables/useProjects'
import { useSessions } from '@/composables/useSessions'
import { useSearch } from '@/composables/useSearch'
import { useArchiveSearch } from '@/composables/useArchiveSearch'

const { sidebarsCollapsed, projectSidebarWidth, sessionListWidth, activeSection } = useUiState()
const { projects, filteredSessions } = useProjects()
const { selectedSessionId, selectSession, filterAndSort } = useSessions()
const { pendingScrollTarget } = useSearch()
const { query, hits, active, searching, failed, partial, noSearchableSessions } = useArchiveSearch(
  computed(() => filterAndSort(filteredSessions.value)),
  computed(() => activeSection.value === 'sessions'),
)

function openSearchResult(id: string) {
  if (!hits.value.some(hit => hit.id === id)) return
  pendingScrollTarget.value = null
  selectSession(id)
}
const selectedSession = computed(() => projects.value
  .flatMap(project => project.sessions)
  .find(session => session.id === selectedSessionId.value) ?? null)

const isResizing = ref(false)

const displayProjectWidth = computed(() =>
  sidebarsCollapsed.value ? '0px' : `${projectSidebarWidth.value}px`,
)
const displaySessionListWidth = computed(() =>
  sidebarsCollapsed.value ? '0px' : `${sessionListWidth.value}px`,
)

let resizeTarget: 'project' | 'sessionList' | null = null
let startX = 0
let startWidth = 0

function preventDefault(e: Event) { e.preventDefault() }

function startResize(target: 'project' | 'sessionList', e: MouseEvent) {
  e.preventDefault()
  resizeTarget = target
  startX = e.clientX
  startWidth = target === 'project' ? projectSidebarWidth.value : sessionListWidth.value
  isResizing.value = true
  document.addEventListener('mousemove', onMouseMove)
  document.addEventListener('mouseup', onMouseUp)
  document.addEventListener('selectstart', preventDefault)
  document.body.style.cursor = 'col-resize'
}

function onMouseMove(e: MouseEvent) {
  if (!resizeTarget) return
  const delta = e.clientX - startX
  const min = resizeTarget === 'project' ? 224 : 288
  const w = Math.max(min, startWidth + delta)
  if (resizeTarget === 'project') projectSidebarWidth.value = w
  else sessionListWidth.value = w
}

function onMouseUp() {
  resizeTarget = null
  isResizing.value = false
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('selectstart', preventDefault)
  document.body.style.cursor = ''
}

onUnmounted(() => {
  document.removeEventListener('mousemove', onMouseMove)
  document.removeEventListener('mouseup', onMouseUp)
  document.removeEventListener('selectstart', preventDefault)
})
</script>

<template>
  <div class="h-full flex min-h-0">
    <aside
      class="shrink-0 overflow-hidden"
      :class="{ 'sidebar-collapsible': !isResizing }"
      :style="{ width: displayProjectWidth }"
    >
      <ProjectSidebar />
    </aside>

    <div
      v-if="!sidebarsCollapsed"
      class="shrink-0 w-1 border-l border-border cursor-col-resize hover:bg-primary/10 active:bg-primary/20 transition-colors"
      @mousedown="startResize('project', $event)"
    />

    <section
      class="shrink-0 overflow-hidden flex flex-col min-h-0"
      :class="{ 'sidebar-collapsible': !isResizing }"
      :style="{ width: displaySessionListWidth }"
    >
      <div class="shrink-0 px-2 pt-2 pb-1 flex gap-1">
        <input
          v-model="query"
          type="search"
          class="w-full min-w-0 rounded border border-input bg-card p-1.5 text-xs"
          :aria-label="$t('archive.keywordSearch')"
          :placeholder="$t('archive.keywordSearch')"
        />
        <button v-if="active" type="button" class="text-xs px-1" @click="query = ''">
          {{ $t('common.clear') }}
        </button>
      </div>
      <div v-show="!active" class="flex-1 min-h-0 overflow-hidden"><SessionList /></div>
      <div v-if="active" class="flex-1 min-h-0 overflow-auto p-2">
        <div class="text-xs text-muted-foreground pb-2" aria-live="polite">
          {{ searching ? $t('archive.keywordSearching')
            : failed ? $t('archive.keywordFailed')
            : noSearchableSessions ? $t('archive.keywordNoLocal')
            : $t('archive.keywordResults', { count: hits.length }) }}
          <span v-if="partial">{{ $t('archive.keywordPartial') }}</span>
        </div>
        <button
          v-for="hit in hits" :key="hit.id" type="button"
          class="block w-full mb-1 p-2 rounded text-left border border-border text-xs hover:bg-muted"
          :aria-current="selectedSessionId === hit.id ? 'true' : undefined"
          @click="openSearchResult(hit.id)"
        >
          <span class="block truncate font-medium">{{ hit.title || hit.id }}</span>
          <span v-if="hit.engine" class="block text-muted-foreground">{{ hit.engine }}</span>
          <span class="block break-words text-muted-foreground">{{ hit.snippet }}</span>
        </button>
      </div>
    </section>

    <div
      v-if="!sidebarsCollapsed"
      class="shrink-0 w-1 border-l border-border cursor-col-resize hover:bg-primary/10 active:bg-primary/20 transition-colors"
      @mousedown="startResize('sessionList', $event)"
    />

    <main class="flex-1 min-w-0 p-2.5">
      <div class="h-full bg-card border border-border rounded shadow-paper overflow-hidden">
        <UnifiedSessionDetail :session="selectedSession" :session-id="selectedSessionId" mode="archive" />
      </div>
    </main>
    <TagManagerDialog />
  </div>
</template>

<style scoped>
.sidebar-collapsible {
  transition: width 220ms cubic-bezier(0.32, 0.72, 0, 1);
}
</style>
