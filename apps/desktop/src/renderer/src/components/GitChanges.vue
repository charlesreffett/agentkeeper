<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, computed } from 'vue'
import GitCommitPanel from '@/components/GitCommitPanel.vue'
import { t } from '@/i18n'

const props = defineProps<{ projectPath: string; autoAnalyze?: number }>()
const emit = defineEmits<{ open: [file: string] }>()

interface Change {
  path: string
  status: string
}

interface GitStatus {
  staged: Change[]
  unstaged: Change[]
  untracked: string[]
}

interface DirNode {
  type: 'dir'
  name: string
  children: (DirNode | FileNode)[]
}

interface FileNode {
  type: 'file'
  name: string
  fullPath: string
  status: string
}

interface FlatNode {
  key: string
  type: 'dir' | 'file'
  name: string
  depth: number
  status: string
  /** Set for files: the path in the repository. */
  path?: string
}

const gitStatus = ref<GitStatus>({ staged: [], unstaged: [], untracked: [] })
const loading = ref(false)

async function load() {
  if (!props.projectPath) return
  loading.value = true
  try {
    const result = await (window.agentkeeper as any).git?.getStatus(props.projectPath)
    if (result) gitStatus.value = result
  } finally {
    loading.value = false
  }
}

const statusColor: Record<string, string> = {
  M: 'text-info',
  A: 'text-diff-added',
  D: 'text-diff-removed',
  R: 'text-warning',
}

function buildTrie(files: Change[]): (DirNode | FileNode)[] {
  const root: DirNode = { type: 'dir', name: '', children: [] }

  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const parts = file.path.split('/')
    const fileName = parts.pop()!
    let node = root
    for (const part of parts) {
      let child = node.children.find((c): c is DirNode => c.type === 'dir' && c.name === part)
      if (!child) {
        child = { type: 'dir', name: part, children: [] }
        node.children.push(child)
      }
      node = child
    }
    node.children.push({ type: 'file', name: fileName, fullPath: file.path, status: file.status })
  }

  return root.children
}

function flatten(nodes: (DirNode | FileNode)[], depth = 0): FlatNode[] {
  const out: FlatNode[] = []
  for (const n of nodes) {
    if (n.type === 'dir') {
      out.push({ key: `d:${depth}:${n.name}`, type: 'dir', name: n.name, depth, status: '' })
      out.push(...flatten(n.children, depth + 1))
    } else {
      out.push({ key: `f:${n.fullPath}`, type: 'file', name: n.name, depth, status: n.status, path: n.fullPath })
    }
  }
  return out
}

const staged = computed(() => flatten(buildTrie(gitStatus.value.staged)))
const unstaged = computed(() => flatten(buildTrie(gitStatus.value.unstaged)))
const untracked = computed(() =>
  flatten(buildTrie(gitStatus.value.untracked.map((p) => ({ path: p, status: '?' })))),
)

const empty = computed(
  () =>
    gitStatus.value.staged.length === 0 &&
    gitStatus.value.unstaged.length === 0 &&
    gitStatus.value.untracked.length === 0,
)

let unsubscribeGitStatus: (() => void) | null = null
let watchedPath: string | null = null

async function startWatch(projectPath: string): Promise<void> {
  await window.agentkeeper.fs.watchStart(projectPath)
  unsubscribeGitStatus = window.agentkeeper.git.onStatusChanged((event) => {
    if (event.projectPath === projectPath) {
      load()
    }
  })
  watchedPath = projectPath
}

async function stopWatch(): Promise<void> {
  unsubscribeGitStatus?.()
  unsubscribeGitStatus = null
  if (watchedPath) {
    await window.agentkeeper.fs.watchStop(watchedPath)
    watchedPath = null
  }
}

onMounted(async () => {
  await load()
  if (props.projectPath) await startWatch(props.projectPath)
})

watch(() => props.projectPath, async (newPath, oldPath) => {
  if (oldPath) await stopWatch()
  await load()
  if (newPath) await startWatch(newPath)
})

onUnmounted(async () => {
  await stopWatch()
})

function onCommitted() {
  // Refresh status after Claude finishes committing
  load()
}
</script>

<template>
  <div class="text-xs select-none">
    <!-- AI commit panel is always available when there's a project path -->
    <GitCommitPanel
      v-if="props.projectPath"
      :project-path="props.projectPath"
      :auto-analyze="props.autoAnalyze"
      @committed="onCommitted"
    />

    <div v-if="loading" class="text-muted-foreground px-1 py-2">{{ t('sessions.gitChanges.loading') }}</div>

    <template v-else>
      <div v-if="empty" class="text-muted-foreground px-1 py-2">{{ t('sessions.gitChanges.empty') }}</div>

      <template v-else>
        <!-- Staged -->
        <template v-if="staged.length > 0">
          <div
            class="flex items-center gap-1 pt-2 pb-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest"
          >
            <span class="size-1.5 rounded-full bg-success shrink-0" />
            {{ t('sessions.gitChanges.staged', { count: gitStatus.staged.length }) }}
          </div>
          <component
            :is="node.path ? 'button' : 'div'"
            v-for="node in staged"
            :key="node.key"
            :type="node.path ? 'button' : undefined"
            :title="node.path"
            class="flex w-full items-center gap-1.5 py-[3px] rounded-sm text-left"
            :class="node.path && 'hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'"
            @click="node.path && emit('open', node.path)"
            :style="{ paddingLeft: `${node.depth * 10 + 4}px` }"
          >
            <span v-if="node.type === 'dir'" class="text-muted-foreground/50 font-medium">
              {{ node.name }}/
            </span>
            <template v-else>
              <span
                class="font-mono font-bold shrink-0 w-3 text-center leading-none"
                :class="statusColor[node.status] ?? 'text-muted-foreground'"
              >{{ node.status }}</span>
              <span class="truncate text-foreground/75">{{ node.name }}</span>
            </template>
          </component>
        </template>

        <!-- Unstaged -->
        <template v-if="unstaged.length > 0">
          <div
            class="flex items-center gap-1 pt-2 pb-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest"
          >
            <span class="size-1.5 rounded-full bg-warning shrink-0" />
            {{ t('sessions.gitChanges.unstaged', { count: gitStatus.unstaged.length }) }}
          </div>
          <component
            :is="node.path ? 'button' : 'div'"
            v-for="node in unstaged"
            :key="node.key"
            :type="node.path ? 'button' : undefined"
            :title="node.path"
            class="flex w-full items-center gap-1.5 py-[3px] rounded-sm text-left"
            :class="node.path && 'hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'"
            @click="node.path && emit('open', node.path)"
            :style="{ paddingLeft: `${node.depth * 10 + 4}px` }"
          >
            <span v-if="node.type === 'dir'" class="text-muted-foreground/50 font-medium">
              {{ node.name }}/
            </span>
            <template v-else>
              <span
                class="font-mono font-bold shrink-0 w-3 text-center leading-none"
                :class="statusColor[node.status] ?? 'text-muted-foreground'"
              >{{ node.status }}</span>
              <span class="truncate text-foreground/75">{{ node.name }}</span>
            </template>
          </component>
        </template>

        <!-- Untracked -->
        <template v-if="untracked.length > 0">
          <div
            class="flex items-center gap-1 pt-2 pb-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest"
          >
            <span class="size-1.5 rounded-full bg-muted-foreground/40 shrink-0" />
            {{ t('sessions.gitChanges.untracked', { count: gitStatus.untracked.length }) }}
          </div>
          <component
            :is="node.path ? 'button' : 'div'"
            v-for="node in untracked"
            :key="node.key"
            :type="node.path ? 'button' : undefined"
            :title="node.path"
            class="flex w-full items-center gap-1.5 py-[3px] rounded-sm text-left"
            :class="node.path && 'hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'"
            @click="node.path && emit('open', node.path)"
            :style="{ paddingLeft: `${node.depth * 10 + 4}px` }"
          >
            <span v-if="node.type === 'dir'" class="text-muted-foreground/50 font-medium">
              {{ node.name }}/
            </span>
            <template v-else>
              <span class="font-mono font-bold shrink-0 w-3 text-center leading-none text-muted-foreground/60"
                >?</span>
              <span class="truncate text-foreground/60">{{ node.name }}</span>
            </template>
          </component>
        </template>
      </template>
    </template>
  </div>
</template>
