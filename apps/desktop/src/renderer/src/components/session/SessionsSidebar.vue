<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch, type Directive } from 'vue'
import { ChevronDown, ChevronRight, Folder, FolderOpen, ListTodo, MoreHorizontal, Pencil, Plus, Settings, Trash2 } from '@/components/icons/app-icons'
import { TreeItem, TreeRoot } from 'reka-ui'
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine'
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter'
import { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview'
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview'
import { attachInstruction, extractInstruction } from '@atlaskit/pragmatic-drag-and-drop-hitbox/list-item'
import { useRouter } from 'vue-router'
import { Button } from '@/components/ui/button'
import { StatusDot, type StatusDotVariants } from '@/components/ui/status-dot'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import EditProjectDialog from '@/components/project/EditProjectDialog.vue'
import ProjectHoverTooltip from '@/components/project/ProjectHoverTooltip.vue'
import SessionManagerDialog from '@/components/session/SessionManagerDialog.vue'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useUnifiedSessions, type UnifiedSession } from '@/composables/useUnifiedSessions'
import { usePendingApprovals } from '@/composables/useApprovals'
import { formatRelativeTime } from '@/lib/format'
import { t } from '@/i18n'
import type { LiveSessionStatus, RecentProject } from '@shared/ipc-contract'

const props = defineProps<{ collapsed: boolean; activeId: string }>()
defineEmits<{ collapse: []; expand: [] }>()

type SessionNode = { type: 'session'; key: string; session: UnifiedSession }
type ShowMoreNode = { type: 'show-more'; key: string; projectPath: string }
type EmptyNode = { type: 'empty'; key: string }
type ProjectNode = { type: 'project'; key: string; path: string; name: string; registered: boolean; sessionCount: number; children: (SessionNode | ShowMoreNode)[] }
type SectionNode = { type: 'section'; key: string; name: string; children: ProjectNode[] }
type TreeNode = SectionNode | ProjectNode | SessionNode | ShowMoreNode | EmptyNode

const EXPANDED_PROJECTS_STORAGE_KEY = 'agentkeeper:sessions-sidebar:expanded-projects'
const PROJECT_SESSION_BATCH_SIZE = 5

function readExpandedProjects(): string[] | null {
  try {
    const stored = localStorage.getItem(EXPANDED_PROJECTS_STORAGE_KEY)
    if (stored === null) return null
    const parsed = JSON.parse(stored) as unknown
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : null
  } catch {
    return null
  }
}

const router = useRouter()
const { countBySession: approvalCounts } = usePendingApprovals()
const { projects, reorder, remove: removeProject } = useProjectsQuery()
const { unifiedSessions, open, remove, createNewSession } = useUnifiedSessions()
const sessionToDelete = ref<UnifiedSession | null>(null)
const projectToEdit = ref<RecentProject | null>(null)
const projectToRemove = ref<RecentProject | null>(null)
const actionMenuPath = ref<string | null>(null)
const isRemovingProject = ref(false)
const isDeletingSession = ref(false)
const sessionManagerOpen = ref(false)
const restoredExpandedProjects = readExpandedProjects()
const expandedProjects = ref<string[]>(restoredExpandedProjects ?? [])
const visibleProjectSessionCounts = ref<Record<string, number>>({})
let projectExpansionHydrated = false
const draggedProjectPath = ref<string | null>(null)
const dropTarget = ref<{ path: string; position: 'before' | 'after' } | null>(null)
let stopProjectMonitor: (() => void) | null = null

const sortedSessions = computed(() =>
  unifiedSessions.value.slice().sort((a, b) => b.lastActivityAt - a.lastActivityAt),
)

function toSessionNode(session: UnifiedSession): SessionNode {
  return { type: 'session', key: `session:${session.localId}`, session }
}

const projectNodes = computed<ProjectNode[]>(() => {
  const sessionsByPath = new Map<string, UnifiedSession[]>()
  for (const session of sortedSessions.value) {
    if (!session.projectPath) continue
    const sessions = sessionsByPath.get(session.projectPath) ?? []
    sessions.push(session)
    sessionsByPath.set(session.projectPath, sessions)
  }

  const knownPaths = new Set(projects.value.map((project) => project.path))
  const toProjectNode = (path: string, name: string, registered: boolean, sessions: UnifiedSession[]): ProjectNode => {
    const visibleCount = visibleProjectSessionCounts.value[path] ?? PROJECT_SESSION_BATCH_SIZE
    const visibleSessions = sessions.slice(0, visibleCount).map(toSessionNode)
    return {
      type: 'project',
      key: `project:${path}`,
      path,
      name,
      registered,
      sessionCount: sessions.length,
      children: sessions.length > visibleCount
        ? [...visibleSessions, { type: 'show-more', key: `show-more:${path}`, projectPath: path }]
        : visibleSessions,
    }
  }

  const nodes = projects.value.map((project) =>
    toProjectNode(project.path, project.name, true, sessionsByPath.get(project.path) ?? []),
  )

  for (const [path, sessions] of sessionsByPath) {
    if (knownPaths.has(path)) continue
    nodes.push(toProjectNode(
      path,
      sessions[0]?.projectName || path.split('/').at(-1) || path,
      false,
      sessions,
    ))
  }
  return nodes
})

const projectTree = computed<SectionNode[]>(() => [{
  type: 'section',
  key: 'section:projects',
  name: t('sessions.sidebar.projects'),
  children: projectNodes.value,
}])
const lastRegisteredProject = computed(() =>
  projectNodes.value.slice().reverse().find((project) => project.registered) ?? null,
)

watch(projectNodes, (nodes, previous) => {
  if (!projectExpansionHydrated) {
    if (nodes.length === 0) return
    if (restoredExpandedProjects === null) {
      expandedProjects.value = ['section:projects', ...nodes.map((node) => node.key)]
    }
    projectExpansionHydrated = true
    return
  }
  const previousKeys = new Set(previous?.map((node) => node.key) ?? [])
  const added = nodes.filter((node) => !previousKeys.has(node.key)).map((node) => node.key)
  if (added.length) expandedProjects.value = [...new Set(['section:projects', ...expandedProjects.value, ...added])]
}, { immediate: true })

watch(expandedProjects, (keys, previousKeys) => {
  try {
    localStorage.setItem(EXPANDED_PROJECTS_STORAGE_KEY, JSON.stringify(keys))
  } catch {
    // Expansion persistence is optional when storage is unavailable.
  }

  if (!previousKeys) return
  const expanded = new Set(keys)
  const collapsedPaths = previousKeys
    .filter((key) => key.startsWith('project:') && !expanded.has(key))
    .map((key) => key.slice('project:'.length))
  if (!collapsedPaths.length) return

  const nextCounts = { ...visibleProjectSessionCounts.value }
  for (const path of collapsedPaths) delete nextCounts[path]
  visibleProjectSessionCounts.value = nextCounts
})

const recentSessions = computed(() => sortedSessions.value.filter((session) => !session.projectPath))

function treeChildren(node: TreeNode): TreeNode[] | undefined {
  if (node.type === 'section') return node.children
  if (node.type === 'project') {
    return node.children.length ? node.children : [{ type: 'empty', key: `empty:${node.path}` }]
  }
  return undefined
}

function showMoreProjectSessions(projectPath: string) {
  visibleProjectSessionCounts.value = {
    ...visibleProjectSessionCounts.value,
    [projectPath]: (visibleProjectSessionCounts.value[projectPath] ?? PROJECT_SESSION_BATCH_SIZE) + PROJECT_SESSION_BATCH_SIZE,
  }
}

function statusDotVariant(status: LiveSessionStatus | 'inactive'): StatusDotVariants['variant'] {
  switch (status) {
    case 'running':
    case 'starting': return 'running'
    case 'idle':
    case 'inactive': return 'idle'
    case 'suspended': return 'suspended'
    case 'blocked': return 'blocked'
    case 'error': return 'error'
    default: return 'idle'
  }
}

async function handleNew(projectPath: string | null = null) {
  const localId = await createNewSession(projectPath)
  if (!localId) void router.push('/')
}

async function confirmDeleteSession() {
  const session = sessionToDelete.value
  if (!session || isDeletingSession.value) return
  isDeletingSession.value = true
  try {
    await remove(session)
    if (session.localId === props.activeId) void router.push('/')
    sessionToDelete.value = null
  } finally {
    isDeletingSession.value = false
  }
}

function registeredProject(path: string): RecentProject | null {
  return projects.value.find((project) => project.path === path) ?? null
}

function editProject(path: string) {
  projectToEdit.value = registeredProject(path)
}

function askToRemoveProject(path: string) {
  projectToRemove.value = registeredProject(path)
}

async function confirmRemoveProject() {
  const project = projectToRemove.value
  if (!project || isRemovingProject.value) return
  isRemovingProject.value = true
  try {
    await removeProject(project.path)
    projectToRemove.value = null
  } finally {
    isRemovingProject.value = false
  }
}

function revealProject(path: string) {
  void window.agentkeeper.projects.reveal(path)
}

function setActionMenuOpen(open: boolean, node: TreeNode) {
  actionMenuPath.value = open && node.type === 'project' ? node.path : null
}

function createProjectDragPreview(source: HTMLElement, container: HTMLElement) {
  const content = source.querySelector<HTMLElement>('[data-project-drag-preview]')
  if (!content) return
  const preview = content.cloneNode(true) as HTMLElement
  Object.assign(preview.style, {
    display: 'inline-flex',
    width: 'max-content',
    maxWidth: '220px',
    alignItems: 'center',
    gap: '6px',
    fontSize: '0.875rem',
    lineHeight: '1.25rem',
    padding: '6px 10px',
    borderRadius: '8px',
    background: 'var(--popover)',
    color: 'var(--popover-foreground)',
    boxShadow: 'var(--shadow-popover)',
  })
  const label = preview.querySelector<HTMLElement>('[data-project-drag-label]')
  if (label) Object.assign(label.style, { flex: 'none', maxWidth: '170px' })
  container.append(preview)
}

type ProjectDndBinding = { project: ProjectNode; isExpanded: boolean }
const projectDndCleanups = new WeakMap<HTMLElement, { cleanup: () => void; isExpanded: boolean; path: string }>()

function registerProjectDnd(element: HTMLElement, binding: ProjectDndBinding) {
  const { project, isExpanded } = binding
  if (!project.registered) return
  const cleanup = combine(
    draggable({
      element,
      getInitialData: () => ({ type: 'project', path: project.path }),
      onDragStart: () => {
        draggedProjectPath.value = project.path
      },
      onDrop: handleProjectDragEnd,
      onGenerateDragPreview({ nativeSetDragImage }) {
        setCustomNativeDragPreview({
          nativeSetDragImage,
          getOffset: pointerOutsideOfPreview({ x: '16px', y: '8px' }),
          render({ container }) {
            createProjectDragPreview(element, container)
            return () => {}
          },
        })
      },
    }),
    dropTargetForElements({
      element,
      canDrop: ({ source }) => source.data.type === 'project' && source.data.path !== project.path,
      getData: ({ input, element: targetElement }) => attachInstruction(
        { type: 'project', path: project.path },
        {
          input,
          element: targetElement,
          operations: {
            'reorder-before': 'available',
            'reorder-after': isExpanded ? 'not-available' : 'available',
          },
        },
      ),
      onDrag({ self }) {
        const instruction = extractInstruction(self.data)
        dropTarget.value = instruction
          ? { path: project.path, position: instruction.operation === 'reorder-before' ? 'before' : 'after' }
          : null
      },
      onDragLeave() {
        if (dropTarget.value?.path === project.path) dropTarget.value = null
      },
      onDrop() {
        if (dropTarget.value?.path === project.path) dropTarget.value = null
      },
      getIsSticky: () => true,
    }),
  )
  projectDndCleanups.set(element, { cleanup, isExpanded, path: project.path })
}

const vProjectDnd: Directive<HTMLElement, ProjectDndBinding> = {
  mounted(element, { value }) {
    registerProjectDnd(element, value)
  },
  updated(element, { value }) {
    const current = projectDndCleanups.get(element)
    if (current?.path === value.project.path && current.isExpanded === value.isExpanded) return
    current?.cleanup()
    registerProjectDnd(element, value)
  },
  unmounted(element) {
    projectDndCleanups.get(element)?.cleanup()
    projectDndCleanups.delete(element)
  },
}

const projectEndDndCleanups = new WeakMap<HTMLElement, () => void>()
const vProjectDndEnd: Directive<HTMLElement, string> = {
  mounted(element, { value: path }) {
    const cleanup = dropTargetForElements({
      element,
      canDrop: ({ source }) => source.data.type === 'project' && source.data.path !== path,
      getData: ({ input, element: targetElement }) => attachInstruction(
        { type: 'project', path },
        {
          input,
          element: targetElement,
          operations: { 'reorder-after': 'available' },
        },
      ),
      onDrag({ self }) {
        const instruction = extractInstruction(self.data)
        dropTarget.value = instruction ? { path, position: 'after' } : null
      },
      onDragLeave() {
        if (dropTarget.value?.path === path) dropTarget.value = null
      },
      onDrop() {
        if (dropTarget.value?.path === path) dropTarget.value = null
      },
    })
    projectEndDndCleanups.set(element, cleanup)
  },
  unmounted(element) {
    projectEndDndCleanups.get(element)?.()
    projectEndDndCleanups.delete(element)
  },
}

async function persistProjectDrop(sourcePath: string, targetPath: string, position: 'before' | 'after') {
  if (sourcePath === targetPath) return
  const paths = projects.value.map((entry) => entry.path).filter((path) => path !== sourcePath)
  const targetIndex = paths.indexOf(targetPath)
  if (targetIndex < 0) return
  paths.splice(targetIndex + (position === 'after' ? 1 : 0), 0, sourcePath)
  await reorder(paths)
}

onMounted(() => {
  stopProjectMonitor = monitorForElements({
    canMonitor: ({ source }) => source.data.type === 'project',
    onDrop({ source, location }) {
      const target = location.current.dropTargets[0]
      const instruction = target ? extractInstruction(target.data) : null
      const sourcePath = source.data.path
      const targetPath = target?.data.path
      if (typeof sourcePath !== 'string' || typeof targetPath !== 'string' || !instruction) return
      const position = instruction.operation === 'reorder-before' ? 'before' : 'after'
      void persistProjectDrop(sourcePath, targetPath, position)
    },
  })
})

onUnmounted(() => {
  stopProjectMonitor?.()
  stopProjectMonitor = null
})

function handleProjectDragEnd() {
  draggedProjectPath.value = null
  dropTarget.value = null
}
</script>

<template>
  <div v-if="collapsed" class="w-7 shrink-0 flex flex-col items-center pt-2 border-r border-border">
    <button class="p-0.5 text-muted-foreground hover:text-foreground transition-colors rounded" :title="t('sessions.sidebar.expand')" @click="$emit('expand')">
      <ChevronRight class="size-3.5" />
    </button>
  </div>

  <div v-else class="w-[260px] shrink-0 flex flex-col border-r border-border overflow-hidden bg-background">
    <div class="flex gap-2 p-2 shrink-0 border-b border-border">
      <Button class="min-w-0 flex-1 gap-1.5" @click="handleNew()">
        <Plus class="size-3.5" />
        {{ t('sessions.sidebar.newSession') }}
      </Button>
      <Button
        variant="outline"
        size="icon"
        class="shrink-0"
        :title="t('sessions.sidebar.manage')"
        :aria-label="t('sessions.sidebar.manage')"
        @click="sessionManagerOpen = true"
      >
        <ListTodo class="size-4" />
      </Button>
    </div>

    <div class="flex-1 overflow-y-auto px-2 py-3">
      <section v-if="projectNodes.length">
        <TreeRoot
          v-slot="{ flattenItems }"
          v-model:expanded="expandedProjects"
          class="flex flex-col gap-0.5 outline-none"
          :items="projectTree"
          :get-key="(node: TreeNode) => node.key"
          :get-children="treeChildren"
        >
          <TreeItem
            v-for="item in flattenItems"
            :key="item._id"
            v-slot="{ isExpanded }"
            v-bind="item.bind"
            class="outline-none"
            @select.prevent
          >
            <div
              v-if="item.value.type === 'section'"
              class="flex h-7 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground hover:bg-accent"
            >
              <component :is="isExpanded ? ChevronDown : ChevronRight" class="size-3.5 shrink-0" />
              <span>{{ item.value.name }}</span>
            </div>

            <ProjectHoverTooltip
              v-else-if="item.value.type === 'project'"
              :project="item.value"
              :session-count="item.value.sessionCount"
              :disabled="actionMenuPath === item.value.path"
            >
              <template #trigger>
                <div
                  data-project-row
                  class="group relative flex h-[30px] items-center gap-1 rounded-md px-1.5 text-sm text-foreground hover:bg-accent"
                  :class="[
                    item.value.registered ? 'cursor-grab active:cursor-grabbing' : '',
                    draggedProjectPath === item.value.path ? 'opacity-40' : '',
                  ]"
                  v-project-dnd="{ project: item.value, isExpanded }"
                >
              <span
                v-if="dropTarget?.path === item.value.path"
                class="pointer-events-none absolute left-1 right-1 h-0.5 rounded-full bg-primary"
                :class="dropTarget.position === 'before' ? 'top-0' : 'bottom-0'"
              />
              <div data-project-drag-preview class="flex min-w-0 flex-1 items-center gap-1">
                <component :is="isExpanded ? FolderOpen : Folder" class="size-3.5 shrink-0 text-muted-foreground" />
                <span data-project-drag-label class="min-w-0 flex-1 truncate font-normal">{{ item.value.name }}</span>
              </div>
              <div
                class="flex shrink-0 items-center transition-opacity"
                :class="actionMenuPath === item.value.path ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                @click.stop
              >
                <DropdownMenu
                  v-if="item.value.registered"
                  @update:open="(open) => setActionMenuOpen(open, item.value)"
                >
                  <DropdownMenuTrigger as-child>
                    <button class="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-background/80 hover:text-foreground" :aria-label="t('sessions.sidebar.projectActions', { name: item.value.name })">
                      <MoreHorizontal class="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="bottom" align="start" :side-offset="4" class="w-56">
                    <DropdownMenuItem @click="revealProject(item.value.path)">
                      <FolderOpen class="mr-2 size-4" />
                      {{ t('sessions.sidebar.revealInFinder') }}
                    </DropdownMenuItem>
                    <DropdownMenuItem @click="editProject(item.value.path)">
                      <Settings class="mr-2 size-4" />
                      {{ t('sessions.sidebar.editProject') }}
                    </DropdownMenuItem>
                    <DropdownMenuItem class="text-destructive focus:text-destructive" @click="askToRemoveProject(item.value.path)">
                      <Trash2 class="mr-2 size-4" />
                      {{ t('sessions.sidebar.removeProject') }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <button
                  class="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-background/80 hover:text-foreground"
                  :aria-label="t('sessions.sidebar.newSessionIn', { name: item.value.name })"
                  :title="t('sessions.sidebar.newSessionIn', { name: item.value.name })"
                  @click="handleNew(item.value.path)"
                >
                  <Pencil class="size-3.5" />
                </button>
                  </div>
                </div>
              </template>
            </ProjectHoverTooltip>

            <div
              v-else-if="item.value.type === 'session'"
              class="group relative"
            >
              <button
                class="flex w-full items-center gap-2 rounded-md py-[5px] pr-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
                :class="item.value.session.localId === activeId ? 'bg-accent text-accent-foreground' : 'text-foreground/90 hover:bg-accent hover:text-accent-foreground'"
                style="padding-left: 28px"
                @click="open(item.value.session)"
              >
                <StatusDot :variant="statusDotVariant(item.value.session.status)" />
                <span class="min-w-0 flex-1 truncate text-sm">{{ item.value.session.title }}</span>
                <span
                  v-if="approvalCounts.get(item.value.session.localId)"
                  class="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium tabular-nums text-amber-700 dark:text-amber-300"
                  :title="t('sessions.approval.awaiting')"
                  :aria-label="t('sessions.approval.awaiting')"
                >{{ approvalCounts.get(item.value.session.localId) }}</span>
                <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground/60 group-hover:invisible">{{ formatRelativeTime(item.value.session.lastActivityAt) }}</span>
              </button>
              <button
                class="absolute right-1 top-1/2 hidden size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-background/80 hover:text-destructive group-hover:flex"
                :aria-label="t('sessions.sidebar.deleteItem', { title: item.value.session.title })"
                :title="t('sessions.sidebar.deleteItem', { title: item.value.session.title })"
                @click.stop="sessionToDelete = item.value.session"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>

            <button
              v-else-if="item.value.type === 'show-more'"
              class="ml-5 inline-flex h-[30px] items-center rounded-md px-2 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
              @click.stop="showMoreProjectSessions(item.value.projectPath)"
            >
              {{ t('sessions.sidebar.showMore') }}
            </button>

            <div
              v-else
              class="flex h-[30px] items-center text-xs text-muted-foreground"
              style="padding-left: 28px"
            >
              {{ t('sessions.sidebar.noSessions') }}
            </div>
          </TreeItem>
        </TreeRoot>
        <div
          v-if="draggedProjectPath && lastRegisteredProject && draggedProjectPath !== lastRegisteredProject.path"
          v-project-dnd-end="lastRegisteredProject.path"
          class="relative h-2"
        >
          <span
            v-if="dropTarget?.path === lastRegisteredProject.path && dropTarget.position === 'after'"
            class="pointer-events-none absolute bottom-0 left-1 right-1 h-0.5 rounded-full bg-primary"
          />
        </div>
      </section>

      <section v-if="recentSessions.length" class="mt-4">
        <h2 class="px-1.5 pb-1.5 text-[11px] font-medium text-muted-foreground">{{ t('sessions.sidebar.recents') }}</h2>
        <div
          v-for="session in recentSessions"
          :key="session.localId"
          class="group relative"
        >
          <button
            class="flex w-full items-center gap-2 rounded-md px-2 py-[5px] text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            :class="session.localId === activeId ? 'bg-accent text-accent-foreground' : 'text-foreground/90 hover:bg-accent hover:text-accent-foreground'"
            @click="open(session)"
          >
            <StatusDot :variant="statusDotVariant(session.status)" />
            <span class="min-w-0 flex-1 truncate text-sm">{{ session.title }}</span>
            <span
              v-if="approvalCounts.get(session.localId)"
              class="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium tabular-nums text-amber-700 dark:text-amber-300"
              :title="t('sessions.approval.awaiting')"
              :aria-label="t('sessions.approval.awaiting')"
            >{{ approvalCounts.get(session.localId) }}</span>
            <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground/60 group-hover:invisible">{{ formatRelativeTime(session.lastActivityAt) }}</span>
          </button>
          <button
            class="absolute right-1 top-1/2 hidden size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-background/80 hover:text-destructive group-hover:flex"
            :aria-label="t('sessions.sidebar.deleteItem', { title: session.title })"
            :title="t('sessions.sidebar.deleteItem', { title: session.title })"
            @click.stop="sessionToDelete = session"
          >
            <Trash2 class="size-3.5" />
          </button>
        </div>
      </section>

      <div v-if="projectNodes.length === 0 && recentSessions.length === 0" class="px-3 py-4 text-center text-[12px] text-muted-foreground/50">{{ t('sessions.sidebar.noSessions') }}</div>
    </div>
  </div>

  <EditProjectDialog
    :open="projectToEdit !== null"
    :project="projectToEdit"
    @update:open="(open) => { if (!open) projectToEdit = null }"
    @saved="projectToEdit = null"
  />

  <SessionManagerDialog
    v-model:open="sessionManagerOpen"
    :active-id="activeId"
  />

  <AlertDialog :open="projectToRemove !== null" @update:open="(open) => { if (!open && !isRemovingProject) projectToRemove = null }">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('sessions.sidebar.removeProjectTitle') }}</AlertDialogTitle>
        <AlertDialogDescription>
          {{ t('sessions.sidebar.removeProjectBody', { name: projectToRemove?.name ?? '' }) }}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel :disabled="isRemovingProject">{{ t('sessions.sidebar.cancel') }}</AlertDialogCancel>
        <AlertDialogAction :disabled="isRemovingProject" @click="confirmRemoveProject">
          {{ isRemovingProject ? t('sessions.sidebar.removing') : t('sessions.sidebar.removeProjectAction') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>

  <AlertDialog :open="sessionToDelete !== null" @update:open="(open) => { if (!open && !isDeletingSession) sessionToDelete = null }">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ t('sessions.sidebar.deleteTitle') }}</AlertDialogTitle>
        <AlertDialogDescription>
          {{ t('sessions.sidebar.deleteBody', { title: sessionToDelete?.title ?? '' }) }}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel :disabled="isDeletingSession">{{ t('sessions.sidebar.cancel') }}</AlertDialogCancel>
        <AlertDialogAction :disabled="isDeletingSession" @click="confirmDeleteSession">
          {{ isDeletingSession ? t('sessions.sidebar.deleting') : t('sessions.sidebar.delete') }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>
