<script setup lang="ts">
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { WorkspaceTransfer, WorktreeInfo } from '@shared/ipc-contract'
import { maskCredentials } from '@shared/redact-text'
import { useShortcut, withShortcut } from '@/composables/useShortcuts'
import { computed, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch } from 'vue'
import { useTerminalSessions } from '@/stores/terminalSessions'
import { exportConversation, forkPrompt } from '@/lib/conversationCopy'
import { readOlder } from '@/lib/transcriptPages'
import { pendingSearch } from '@/composables/useGlobalSearch'
import { visibleText } from '@shared/transcript-history'
import { useRouter } from 'vue-router'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Hammer,
  Minus,
  MoreHorizontal,
  ShieldCheck,
  Search,
} from '@/components/icons/app-icons'
import { PopoverPortal } from 'reka-ui'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import Transcript from '@/components/transcript/Transcript.vue'
import MessageInput from '@/components/MessageInput.vue'
import QueuedMessages from '@/components/QueuedMessages.vue'
import ExecutionTargetPicker from '@/components/ExecutionTargetPicker.vue'
import SessionLaunchContext from '@/components/SessionLaunchContext.vue'
import ProjectManagerDialog from '@/components/ProjectManagerDialog.vue'
import SessionControlPicker from '@/components/SessionControlPicker.vue'
import SessionLanguagePicker from '@/components/SessionLanguagePicker.vue'
import { useSessionLanguage } from '@/composables/useSessionLanguage'
import { SPEECH_LOCALE_KEY } from '@/voice/player'
import type { ResponseLanguage } from '@shared/session-language'
import EffortPicker from '@/components/EffortPicker.vue'
import { effortLabel } from '@/lib/effortLabel'
import SessionDelegation from '@/components/session/SessionDelegation.vue'
import AgentSwitcher from '@/components/session/AgentSwitcher.vue'
import SessionDetailsPopover from '@/components/session/SessionDetailsPopover.vue'
import { useLinkedPlan } from '@/composables/useSessionDetails'
import ResumeCliDialog from '@/components/session/ResumeCliDialog.vue'
import SessionContextDialog from '@/components/session/SessionContextDialog.vue'
import { dismissSessionError } from '@/composables/useAttentionInbox'
import UsageLimitBanner from '@/components/session/UsageLimitBanner.vue'
import ScopeBar from '@/components/ScopeBar.vue'
import type { ScopeOption } from '@/composables/usePageScope'
import { useRightPanelStore } from '@/stores/rightPanel'
import { useSessionStore } from '@/stores/sessions'
import { liveSessionTitle } from '@/lib/sessionTitle'
import { useAppHeaderPosition } from '@/composables/useAppHeaderPosition'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { isSubagentEvent } from '@shared/subagents'
import { provideAgentLinks } from '@/composables/useAgentLinks'
import { useProjectsQuery } from '@/composables/useProjectsQuery'
import { useSessionApprovals } from '@/composables/useApprovals'
import ApprovalCard from '@/components/transcript/ApprovalCard.vue'
import ProjectActionsBar from '@/components/project/ProjectActionsBar.vue'
import { useReportUse } from '@/composables/useReportUse'
import { ipcErrorMessage } from '@/lib/ipcError'
import { stillHere } from '@/lib/stillHere'
import { Button } from '@/components/ui/button'
import { useTaskCleanup } from '@/composables/useTaskCleanup'
import { toast } from 'vue-sonner'
import MachineLabel from '@/components/MachineLabel.vue'
import { defaultModelFor } from '@/composables/useModelMemory'
import { openDraft, projectTarget, type DraftTarget } from '@/lib/newDraft'
import { groupProjects, preferredCopy, projectCopies, rememberRunOn } from '@/lib/linkedProjects'
import { useRuntimesStore } from '@/stores/runtimes'
import { displayPath, runtimeOf, scopeRef, type RuntimeId } from '@shared/runtime-identity'
import { projectColor } from '@/lib/projectColor'
import { useModelsQuery } from '@/composables/useModelsQuery'
import { rememberModel } from '@/composables/useModelMemory'
import { resolveModelSelectionState, useHarnessCapabilities } from '@/composables/useHarnessCapabilities'
import { buildComposerPredictionRequest } from '@/lib/composerPrediction'
import { useHarnessList } from '@/composables/useHarness'
import { isGeneralProject, isOfferedPermissionMode, type Agency, type Attachment, type PermissionMode, type RoleEffort, type TranscriptEvent } from '@shared/ipc-contract'

interface UndoBuf {
  agentLocalId: string
  sessionLocalId: string
  events: TranscriptEvent[]
  count: number
  timerId: ReturnType<typeof setTimeout> | null
}

const undoBuf = ref<UndoBuf | null>(null)
const rewriteError = ref<string | null>(null)

const props = defineProps<{
  liveId: string
  /** The chat floats over the right panel, in a narrow column. */
  floating?: boolean
  midTurnDelivery?: 'queue' | 'steer'
  composerPredictionsEnabled?: boolean
  sessionOrchestrationEnabled?: boolean
}>()

const router = useRouter()
const taskCleanup = useTaskCleanup()
const store = useSessionStore()
const rightPanel = useRightPanelStore()
const { projects, pickAndAdd } = useProjectsQuery()
const runtimes = useRuntimesStore()
const runtimeId = computed(() => runtimeOf(props.liveId))
/** The server is away: the last known state stays on screen and nothing can be sent. */
const offline = computed(() => runtimes.isOffline(runtimeId.value))
useReportUse(runtimeId)
const resuming = ref(false)
async function resumeEnvironment() {
  resuming.value = true
  try {
    await window.agentkeeper.runtime.setEnabled(runtimeId.value, true)
  } catch (error) {
    toast.error(ipcErrorMessage(error))
  } finally {
    resuming.value = false
  }
}
import { feedbackComposers } from '@/lib/prFeedback'
const messageInputRef = ref<InstanceType<typeof MessageInput> | null>(null)

const { pending: pendingApprovals, decide: decideApproval } = useSessionApprovals(computed(() => props.liveId))
const decidingApproval = ref<string | null>(null)
async function onDecideApproval(id: string, optionId: string, message?: string) {
  decidingApproval.value = id
  try {
    await decideApproval.mutateAsync({ id, optionId, ...(message ? { message } : {}) })
  } catch (err) {
    toast.error(t('sessions.approval.decideFailed'), { description: err instanceof Error ? err.message : String(err) })
  } finally {
    decidingApproval.value = null
  }
}

// Root session — fixed to props.liveId. Used for header title, project name, agent list.
const rootSession = computed(() => store.getSession(props.liveId))

const { data: harnesses } = useHarnessList(runtimeId)
// Assistant author label + model resolution follow the session's harness, so an
// opencode session doesn't render as "Claude" or resolve to a Claude model.
const soloRole = computed(() => rootSession.value?.agents.find(a => a.handoff?.solo))
const selectedRole = computed(() => rootSession.value?.agents.find(a => a.localId === selectedAgentLocalId.value))
watch(() => props.liveId, (id, _, cleanup) => {
  const compose = (quote: string, task: string) => {
    const input = messageInputRef.value
    if (!input || props.liveId !== id) return false
    input.addQuote(quote, task)
    return true
  }
  feedbackComposers.set(id, compose)
  cleanup(() => { if (feedbackComposers.get(id) === compose) feedbackComposers.delete(id) })
}, { immediate: true })

const sessionHarnessId = computed(() => selectedRole.value?.harnessId ?? rootSession.value?.harnessId ?? null)
const assistantName = computed(
  () => harnesses.value?.find((h) => h.id === sessionHarnessId.value)?.name ?? null,
)

// Selected agent — switches when user clicks a row in the agent tree.
// For solo sessions agentLocalId === sessionLocalId, so getSession falls through correctly.
const selectedAgentLocalId = ref(
  rootSession.value?.agents.find(a => a.isEntryPoint)?.localId ?? props.liveId,
)
import VoiceConversationBar from '@/components/VoiceConversationBar.vue'
import { useVoiceConversation } from '@/composables/useVoiceConversation'
import { t } from '@/i18n'
const { effectiveLanguage, speechLocaleFor } = useSessionLanguage(runtimeId)
const sessionLanguage = computed(() => effectiveLanguage(rootSession.value?.responseLanguage))
const speechLanguage = computed(() => speechLocaleFor(sessionLanguage.value))
provide(SPEECH_LOCALE_KEY, speechLanguage)
const conversation = useVoiceConversation(
  () => props.liveId,
  () => selectedAgentLocalId.value,
  () => rootSession.value?.status,
  () => messageInputRef.value,
  onStop,
  () => speechLanguage.value,
)
const prevLiveId = ref(props.liveId)
const session = computed(
  // For solo sessions: getSession(agentLocalId) === rootSession.
  // For agency sessions: agentLocalId is not a session key → falls back to rootSession.
  () => store.getSession(selectedAgentLocalId.value) ?? rootSession.value,
)

watch(() => soloRole.value?.localId, id => { if (id) selectedAgentLocalId.value = id }, { immediate: true })

watch(() => rootSession.value?.agents, agents => {
  if (!agents?.some(a => a.localId === selectedAgentLocalId.value)) {
    selectedAgentLocalId.value = soloRole.value?.localId ?? agents?.find(a => a.isEntryPoint)?.localId ?? props.liveId
  }
}, { immediate: true })

const usageLimitHolds = computed(() => store.usageLimitHoldsFor(props.liveId))
const usageLimitDetail = computed(() => session.value?.error?.replace(/^Usage limit reached — /, '') ?? null)
function heldAgentLabel(agentLocalId: string): string | null {
  const agents = rootSession.value?.agents ?? []
  if (agents.length < 2) return null
  return agents.find((a) => a.localId === agentLocalId)?.roleName ?? null
}

// Events for the currently selected agent's stream.
const agentEvents = computed(() => {
  const root = rootSession.value
  if (!root) return session.value?.events ?? []
  // What a subagent did has its own tab in the right panel.
  return (root.agentEvents[selectedAgentLocalId.value] ?? root.events).filter((event) => !isSubagentEvent(event))
})
provideAgentLinks(() => selectedAgentLocalId.value)

const composerSuggestion = ref<string | null>(null)
const predictionSequence = ref(0)
const lastPredictionSource = ref<string | null>(null)
let predictionTimer: ReturnType<typeof setTimeout> | null = null

function clearPrediction(cancel = true) {
  composerSuggestion.value = null
  predictionSequence.value++
  if (predictionTimer) clearTimeout(predictionTimer)
  predictionTimer = null
  if (cancel) void window.agentkeeper.sessions.cancelPrediction(selectedAgentLocalId.value).catch(() => {})
}

function onDraftChange(value: string) {
  if (value) clearPrediction()
}

async function requestComposerPrediction() {
  if (!props.composerPredictionsEnabled || isDraft.value || messageInputRef.value?.getText()) return
  const status = session.value?.status
  if (status !== 'idle' && status !== 'blocked' && status !== 'suspended' && status !== 'inactive') return
  const request = buildComposerPredictionRequest(selectedAgentLocalId.value, agentEvents.value)
  if (!request || request.sourceEventId === lastPredictionSource.value) return

  lastPredictionSource.value = request.sourceEventId
  const sequence = ++predictionSequence.value
  try {
    const result = await window.agentkeeper.sessions.generatePrediction(request)
    if (
      sequence === predictionSequence.value &&
      result.sourceEventId === request.sourceEventId &&
      !messageInputRef.value?.getText()
    ) {
      composerSuggestion.value = result.suggestion
    }
  } catch {
    // Suggestions are opportunistic; harness/auth errors must not affect chat.
  }
}

watch(
  [
    () => props.composerPredictionsEnabled,
    selectedAgentLocalId,
    () => session.value?.status,
    () => buildComposerPredictionRequest(selectedAgentLocalId.value, agentEvents.value)?.sourceEventId,
  ],
  () => {
    clearPrediction()
    if (!props.composerPredictionsEnabled) return
    predictionTimer = setTimeout(() => { void requestComposerPrediction() }, 250)
  },
  { immediate: true },
)

// ─── Project / title ────────────────────────────────────────────────────────

// Always derived from the root session — the header always shows the top-level task.
const sessionProjectName = computed(() => {
  const path = rootSession.value?.projectPath ?? ''
  return (
    projects.value.find((p) => p.path === path)?.name ??
    displayPath(path).split('/').filter(Boolean).pop() ??
    ''
  )
})

// No-project sessions have no worktree/branch affordances.
const isNoProject = computed(() => !rootSession.value?.projectPath)

// ─── Session context (per-session project choice) ────────────────────────────

/** A choice that still waits for the other machine's defaults. A choice made meanwhile builds on it and replaces it. */
const pendingTarget = shallowRef<DraftTarget | null>(null)
const contextPath = computed(() => (pendingTarget.value ? pendingTarget.value.projectPath : rootSession.value?.projectPath ?? null))
const contextRuntimeId = computed(() => pendingTarget.value?.runtimeId ?? runtimeId.value)

const contextScopeLabel = computed(() => sessionProjectName.value || t('sessions.live.noRepository'))
const contextScopeColor = computed(() =>
  isNoProject.value ? null : projectColor(sessionProjectName.value),
)
const contextOpen = ref(false)

// Options fed to ScopeBar: the registered projects (it appends "New project…"
// itself). No All/Global/no-project — a session runs in exactly one context,
// and no-project sessions can't be reached from the picker.
const contextOptions = computed<ScopeOption[]>(() =>
  [...projects.value]
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .map((p) => ({
      value: p.path,
      label: p.name,
      kind: 'project' as const,
      color: projectColor(p.name),
      path: p.path,
      machine: runtimes.machineOf(p.path) ?? undefined,
    })),
)

const usable = (id: RuntimeId) => !runtimes.isOffline(id)
const projectAt = (path: string | null) => projects.value.find((project) => project.path === path) ?? null

const launchProjects = computed(() => groupProjects([...projects.value].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)))
  .map(({ name, members }) => ({
    path: preferredCopy(members.find(({ path }) => runtimeOf(path) === contextRuntimeId.value) ?? members[0]!, projects.value, usable).path,
    name,
    locations: members.map(({ path }) => [displayPath(path), runtimes.machineOf(path)].filter(Boolean).join(' · ')),
    members: members.map(({ path }) => path),
  })))
/** Without a project any machine will do; with one, those that have it. */
const launchCopies = computed(() => {
  const project = projectAt(contextPath.value)
  return project ? projectCopies(project, projects.value) : []
})
const launchRuntimes = computed(() => (contextPath.value
  ? [...new Set(launchCopies.value.map(({ path }) => runtimeOf(path)))]
  : runtimes.listed.map(({ id }) => id)))

// Draft → re-target. Running/terminal session → the context is fixed once
// started; changing it spawns a fresh draft in the chosen context (live
// rebinding of a running SDK session is deferred — a session's worktree/cwd is
// bound at start and can't move mid-flight).
async function openContext(target: DraftTarget): Promise<void> {
  if (promoting.value) return
  const from = props.liveId
  const here = stillHere(router)
  try {
    if (!rootIsDraft.value || rootSession.value?.worktreePath) {
      const localId = await openDraft(target)
      if (here()) void router.push(`/sessions/${localId}`)
      return
    }
    if (target.runtimeId === runtimeId.value) {
      pendingTarget.value = null
      store.setDraftProject(from, target.projectPath)
      return
    }
    pendingTarget.value = target
    const settings = await window.agentkeeper.settings.getRuntime(target.runtimeId)
    if (!here() || pendingTarget.value !== target) return
    // What is still in the composer moves with the draft.
    if (messageInputRef.value) store.setDraftMessage(from, messageInputRef.value.getText(), messageInputRef.value.getAttachments())
    const localId = store.moveDraft(from, target, {
      model: defaultModelFor(settings, settings.harnessId),
      harnessId: settings.harnessId,
      effort: settings.defaultEffort,
      useWorktree: settings.defaultUseWorktree,
    })
    // A route whose session is gone redirects to a fresh draft, so the old one goes last.
    await router.replace(`/sessions/${localId}`)
    store.dismiss(from)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
  } finally {
    if (pendingTarget.value === target) pendingTarget.value = null
  }
}

async function changeContext(path: string): Promise<void> {
  if (path !== contextPath.value) await openContext(projectTarget(path))
}

/** The project stays, on another machine. The next session of this project starts there too. */
async function changeRuntime(next: RuntimeId): Promise<void> {
  if (next === contextRuntimeId.value) return
  const project = projectAt(contextPath.value)
  const copy = launchCopies.value.find(({ path }) => runtimeOf(path) === next)
  if (project && !copy) return
  rememberRunOn(project, next)
  await openContext({ runtimeId: next, projectPath: copy?.path ?? null })
}

const manageProjectsOpen = ref(false)

async function pickContextProject(): Promise<void> {
  let added: string | null
  try {
    added = await pickAndAdd(runtimeId.value)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error))
    return
  }
  if (added) void changeContext(added)
}

// ─── Scroll tracking ────────────────────────────────────────────────────────

interface TranscriptExpose {
  prepending: boolean
  openSearch: (query?: string) => Promise<void>
  scrollToEnd: () => void
  scrollTo: (offset: number) => void
  getAnchor: () => { index: number; share: number } | null
  scrollToAnchor: (anchor: { index: number; share: number }) => void
  getScrollMetrics: () => { offset: number; scrollSize: number; viewportSize: number } | null
}

const transcriptRef = ref<TranscriptExpose | null>(null)
watch([pendingSearch, rootSession, transcriptRef, selectedAgentLocalId, agentEvents], ([target, root, transcript, agentId, events]) => {
  if (!target || target.sessionId !== root?.localId || !transcript) return
  if (target.agentId && target.agentId !== agentId && root.agents.some(a => a.localId === target.agentId)) {
    selectedAgentLocalId.value = target.agentId
    return
  }
  if (!events.length) return
  pendingSearch.value = null
  void transcript.openSearch(target.query)
}, { flush: 'post' })
const searchPanelHost = ref<HTMLElement | null>(null)
useShortcut('stop', () => {
  if (!isDraft.value && !offline.value && session.value?.status === 'running') void onStop()
})
useShortcut('composer', () => {
  if (rightPanel.chatCollapsed) rightPanel.chatCollapsed = false
  void nextTick(() => messageInputRef.value?.focus())
})

const isAtBottom = ref(true)
// From opening a conversation until the reader moves in it. Messages render in steps
// (Markdown, then highlighting), and the list stops correcting its position before slow ones finish.
let opening = true
const hasNewMessages = ref(false)
const firstNewScrollHeight = ref(0)
const firstNewEventsLength = ref(0)

const BOTTOM_THRESHOLD = 64

const newMessageCount = computed(() =>
  hasNewMessages.value
    ? Math.max(0, agentEvents.value.length - firstNewEventsLength.value)
    : 0,
)

function onTranscriptScroll(offset: number) {
  if (opening) return
  const metrics = transcriptRef.value?.getScrollMetrics()
  if (!metrics) return
  isAtBottom.value = metrics.scrollSize - offset - metrics.viewportSize < BOTTOM_THRESHOLD
  if (isAtBottom.value && hasNewMessages.value) {
    hasNewMessages.value = false
  }
}

async function scrollToBottom() {
  await nextTick()
  requestAnimationFrame(() => {
    transcriptRef.value?.scrollToEnd()
  })
}

const transcriptArea = ref<HTMLElement | null>(null)
useResizeObserver(transcriptArea, () => { if (isAtBottom.value) void scrollToBottom() })
function onTranscriptResize() { if (opening) void scrollToBottom() }
function endOpening() { opening = false }
for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const) {
  useEventListener(transcriptArea, type, endOpening, { passive: true, capture: true })
}
// Every message reflows to the other layout's width, so the same offset is a different place.
watch(() => props.floating, () => {
  const anchor = isAtBottom.value ? null : transcriptRef.value?.getAnchor()
  if (!anchor) return
  const id = selectedAgentLocalId.value
  // The list measures the new heights in the first frame.
  void nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
    if (id === selectedAgentLocalId.value) transcriptRef.value?.scrollToAnchor(anchor)
  })))
})

function goToNewMessages() {
  transcriptRef.value?.scrollTo(Math.max(0, firstNewScrollHeight.value - 40))
  hasNewMessages.value = false
}

watch(
  () => agentEvents.value.length,
  (newLen, oldLen) => {
    if (transcriptRef.value?.prepending) return
    if (isAtBottom.value) {
      void scrollToBottom()
    } else if (!hasNewMessages.value) {
      firstNewScrollHeight.value = transcriptRef.value?.getScrollMetrics()?.scrollSize ?? 0
      firstNewEventsLength.value = oldLen
      hasNewMessages.value = true
    }
  },
)

// When the route changes, sync currentLiveId so eviction/reload fires, then reset selected agent.
watch(
  () => props.liveId,
  () => {
    store.focus(props.liveId)
    const ep = store.getSession(props.liveId)?.agents.find(a => a.isEntryPoint)
    selectedAgentLocalId.value = ep?.localId ?? props.liveId
  },
  { immediate: true },
)

// ─── Processing status bar ───────────────────────────────────────────────────

const turnStartedAt = computed(() => rootSession.value?.currentTurnStartedAt ?? null)
const turnEndedAt = computed(() => rootSession.value?.currentTurnEndedAt ?? null)

// When the selected agent changes (route change OR tree click), reset UI state
// and save/restore draft messages via the root session (draft keyed by sessionLocalId).
watch(
  selectedAgentLocalId,
  (_newId, _oldId) => {
    if (_oldId) void window.agentkeeper.sessions.cancelPrediction(_oldId).catch(() => {})
    if (_oldId && messageInputRef.value) {
      store.setDraftMessage(prevLiveId.value, messageInputRef.value.getText(), messageInputRef.value.getAttachments())
    }
    prevLiveId.value = props.liveId
    void nextTick(() => {
      const s = store.getSession(props.liveId)
      messageInputRef.value?.setText(s?.draftMessage ?? '')
      messageInputRef.value?.setAttachments(s?.draftAttachments ?? [])
    })
    // Reset scroll when switching agents.
    opening = true
    isAtBottom.value = true
    hasNewMessages.value = false
    void scrollToBottom()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  clearPrediction()
  if (messageInputRef.value) {
    store.setDraftMessage(props.liveId, messageInputRef.value.getText(), messageInputRef.value.getAttachments())
  }
})

// ─── Draft / send ───────────────────────────────────────────────────────────

const isDraft = computed(() => !!session.value?.isDraft)
const promoting = ref(false)
const promoteError = ref<string | null>(null)

// Clear per-session transient errors when the user navigates to a different session.
// LiveSessionView is reused across /sessions/:id navigations without remounting,
// so these refs must be reset manually.
watch(() => props.liveId, () => {
  promoteError.value = null
  rewriteError.value = null
  pendingTarget.value = null
})

// The error text is not saved, so a session reopened after a restart only has its status.
const stoppedError = computed(() => session.value?.error || promoteError.value ||
  (session.value?.status === 'error' ? t('sessions.stopped.withError') : null))
const dismissingError = ref(false)

async function onDismissError() {
  promoteError.value = null
  if (isDraft.value) {
    if (session.value) session.value.error = null
    return
  }
  dismissingError.value = true
  try {
    await dismissSessionError(props.liveId)
  } catch (err) {
    toast.error(t('sessions.stopped.dismissFailed'), { description: ipcErrorMessage(err) })
  } finally {
    dismissingError.value = false
  }
}

/** The user may have moved to another session during the send, so `id` is where it started. */
function clearSent(id: string, text: string, attachments: Attachment[]) {
  if (props.liveId === id && messageInputRef.value) store.setDraftMessage(id, '')
  else store.clearSentDraft(id, text, attachments)
}

// A view reopened during a send restored the draft and gets no settle call of its own.
watch(
  () => ({ id: props.liveId, text: rootSession.value?.draftMessage ?? '', attachments: rootSession.value?.draftAttachments ?? [] }),
  (now, before) => {
    if (now.id !== before.id || now.text || now.attachments.length) return
    messageInputRef.value?.clearIfMatches(before.text.trim(), before.attachments)
  },
)

async function onSend(
  text: string,
  attachments: Attachment[],
  settle: (successful: boolean) => void,
) {
  const id = props.liveId
  // Until the move is done the draft is still on the previous machine, and would start there.
  if (terminalBusy.value || offline.value || pendingTarget.value) { settle(false); return }
  clearPrediction()
  if (isDraft.value) {
    if (promoting.value || (!text.trim() && attachments.length === 0)) {
      settle(false)
      return
    }
    promoting.value = true
    promoteError.value = null
    const here = stillHere(router)
    try {
      const [roles, agencies] = await Promise.all([
        window.agentkeeper.roles.list(scopeRef(runtimeId.value, session.value!.projectPath)),
        window.agentkeeper.agencies.list(scopeRef(runtimeId.value, session.value!.projectPath)),
      ])
      const focusedId = await store.promoteDraft(id, text, { roles, agencies }, attachments)
      clearSent(id, text, attachments)
      settle(true)
      if (focusedId !== id && here()) {
        void router.replace(`/sessions/${focusedId}`)
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const sent = store.getSession(id)
      if (props.liveId === id) promoteError.value = message
      else if (sent) sent.error = message
      settle(false)
    } finally {
      promoting.value = false
    }
    return
  }
  try {
    conversation.working()
    await store.send(id, text, attachments)
    clearSent(id, text, attachments)
    settle(true)
  } catch {
    conversation.exit()
    // The store surfaces the error in the session UI. Leave the composer
    // untouched so the user can retry the exact message.
    settle(false)
  }
}

async function onSteer(
  text: string,
  attachments: Attachment[],
  settle: (successful: boolean) => void,
) {
  const id = props.liveId
  if (terminalBusy.value || offline.value) { settle(false); return }
  clearPrediction()
  if (isDraft.value) {
    settle(false)
    return
  }
  try {
    await store.steer(id, text, attachments)
    clearSent(id, text, attachments)
    settle(true)
  } catch {
    conversation.exit()
    // The store surfaces the error in the session UI. Leave the composer
    // untouched so the user can retry the exact message.
    settle(false)
  }
}

async function onStop() {
  await store.interrupt(selectedAgentLocalId.value)
}

// ─── Edit / regenerate / undo ────────────────────────────────────────────────

async function onEditSubmit(uuid: string, newText: string, attachments: Attachment[]) {
  const agentLocalId = selectedAgentLocalId.value
  rewriteError.value = null
  try {
    const removed = await store.editAndRerun(agentLocalId, uuid, newText, attachments)
    if (undoBuf.value?.timerId) clearTimeout(undoBuf.value.timerId)
    undoBuf.value = {
      agentLocalId,
      sessionLocalId: props.liveId,
      events: removed,
      count: removed.length,
      timerId: setTimeout(() => { undoBuf.value = null }, 10_000),
    }
  } catch (e) {
    rewriteError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onRegenerate(assistantEventUuid: string) {
  const agentLocalId = selectedAgentLocalId.value
  const events = agentEvents.value
  const assistantIdx = events.findIndex((e) => e.uuid === assistantEventUuid)
  if (assistantIdx === -1) return
  let userEvent: TranscriptEvent | null = null
  for (let i = assistantIdx - 1; i >= 0; i--) {
    const ev = events[i]!
    if (ev.role === 'user' && ev.content.some((b) => b.type === 'text')) {
      userEvent = ev
      break
    }
  }
  if (!userEvent) return
  const textContent = userEvent.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { type: 'text'; text: string }).text)
    .join('\n')
  rewriteError.value = null
  try {
    const removed = await store.editAndRerun(agentLocalId, userEvent.uuid, textContent)
    if (undoBuf.value?.timerId) clearTimeout(undoBuf.value.timerId)
    undoBuf.value = {
      agentLocalId,
      sessionLocalId: props.liveId,
      events: removed,
      count: removed.length,
      timerId: setTimeout(() => { undoBuf.value = null }, 10_000),
    }
  } catch (e) {
    rewriteError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onUndo() {
  if (!undoBuf.value) return
  const buf = undoBuf.value
  if (buf.timerId) clearTimeout(buf.timerId)
  undoBuf.value = null
  try {
    await store.undoEditAndRerun(buf.agentLocalId, buf.sessionLocalId, buf.events)
  } catch (e) {
    rewriteError.value = e instanceof Error ? e.message : String(e)
  }
}

// ─── Session state helpers ───────────────────────────────────────────────────

const canSend = computed(
  () =>
    isDraft.value ||
    session.value?.status === 'idle' ||
    session.value?.status === 'running' ||
    session.value?.status === 'suspended' ||
    session.value?.status === 'inactive',
)

const wasInterrupted = computed(() => !!session.value?.interruptedAt)

const canReopen = computed(() => !!session.value?.historical ||
  (session.value?.status === 'completed' && !session.value.agencyId))

async function reopen() {
  const s = session.value
  if (!s || switchingTarget.value) return
  switchingTarget.value = true
  try {
    if (s.historical && supportsNative.value && !window.confirm(t('sessions.continuity.importHint'))) return
    const sdkSessionId = s.agents[0]?.sdkSessionId
    if (s.historical && (!sdkSessionId || !s.harnessId)) throw new Error(t('sessions.live.sourceHarnessUnknown'))
    const agent = await window.agentkeeper.sessions.reopen(s.localId, s.historical
      ? { native: supportsNative.value, sdkSessionId: sdkSessionId!, harnessId: s.harnessId!, projectPath: s.projectPath } : undefined)
    s.agents = [agent]
    s.historical = false
    s.status = 'idle'
    s.error = null
  } catch (err) {
    s.error = err instanceof Error ? err.message : String(err)
  } finally {
    switchingTarget.value = false
  }
}

const isTerminal = computed(
  () =>
    canReopen.value || session.value?.status === 'completed' ||
    (session.value?.status === 'error' && (!soloRole.value || soloRole.value.status === 'error')),
)

// Short label shown in the header status badge — always reflects the root session.
const statusBadgeLabel = computed(() => {
  if (rootSession.value?.isDraft) return promoting.value ? t('sessions.status.starting') : t('sessions.status.draft')
  if (offline.value) return runtimes.isSuspended(runtimeId.value) ? t('environments.state.suspended') : t('shell.machine.disconnected')
  switch (rootSession.value?.status) {
    case 'starting':  return t('sessions.status.starting')
    case 'running':   return t('sessions.status.running')
    case 'idle':      return t('sessions.status.idle')
    case 'suspended': return t('sessions.status.suspended')
    case 'completed': return t('sessions.status.completed')
    case 'inactive':  return t('sessions.status.inactive')
    case 'error':     return t('sessions.status.error')
    default:          return ''
  }
})


const statusDotClass = computed(() => {
  if (rootSession.value?.isDraft) return 'bg-muted-foreground/60'
  if (offline.value) return 'bg-warning'
  switch (rootSession.value?.status) {
    case 'running':
    case 'starting':
      return 'bg-success animate-pulse'
    case 'idle':
    case 'suspended':
      return 'bg-warning'
    case 'completed':
    case 'inactive':
      return 'bg-muted-foreground'
    case 'error':
      return 'bg-destructive'
    default:
      return 'bg-muted-foreground'
  }
})

// ─── Three-dot action menu ───────────────────────────────────────────────────

const actionsMenuOpen = ref(false)
const continuity = useTerminalSessions()
const terminalOwner = computed(() => continuity.owner(props.liveId))
const terminalBusy = computed(() => !!terminalOwner.value || continuity.pending.has(props.liveId))
const supportsNative = computed(() => ['claude-code', 'codex'].includes(sessionHarnessId.value ?? ''))
const canUseTerminal = computed(() => {
  const s = rootSession.value
  return s && !s.isDraft && !s.historical && !s.parentSessionId && !s.agencyId && !s.agencyName &&
    supportsNative.value && s.agents.length === 1 && !s.agents[0]?.roleId && !!s.agents[0]?.sdkSessionId &&
    ['idle', 'inactive', 'suspended'].includes(s.status) && !pendingApprovals.value.length &&
    !usageLimitHolds.value.length && !conversation.active.value && !switchingTarget.value
})
const canCopy = computed(() => !!rootSession.value?.older?.[selectedAgentLocalId.value] || agentEvents.value.some(event => !!visibleText(event)))

// Copy operations need all visible messages. Keep older pages out of the live
// list so exporting does not move the reader or load tool outputs.
async function conversationMessages() {
  let cursor = rootSession.value?.older?.[selectedAgentLocalId.value]
  const pages = [agentEvents.value.filter(visibleText)]
  while (cursor) {
    const page = await readOlder(cursor)
    pages.push(page.events.filter(visibleText))
    cursor = page.cursor
  }
  return pages.reverse().flat()
}

const continuation = ref<{ path: string; text: string; snapshot?: WorkspaceTransfer; prepared?: WorktreeInfo }>()
async function previewWorkspace() {
  const target = continuation.value
  const cwd = session.value?.worktreePath ?? session.value?.projectPath
  if (!target || !cwd || transferring.value) return
  transferring.value = true
  try {
    const api = window.agentkeeper.worktrees
    const history = await api.history(cwd)
    const base = await api.commonBase(target.path, history)
    target.snapshot = await api.exportWorkspace(cwd, base)
  } catch (error) { toast.error(String(error)) }
  finally { transferring.value = false }
}
const transferring = ref(false)
const destinations = computed(() => {
  const project = projectAt(session.value?.projectPath ?? null)
  return project ? projectCopies(project, projects.value).filter(copy => copy.path !== project.path && usable(runtimeOf(copy.path))) : []
})
watch(() => props.liveId, () => { continuation.value = undefined })

async function previewContinuation(path: string) {
  actionsMenuOpen.value = false
  const here = stillHere(router)
  try {
    const text = maskCredentials(forkPrompt(await conversationMessages()))
    if (text && here()) continuation.value = { path, text }
  } catch (error) { toast.error(String(error)) }
}

async function continueOnRuntime() {
  const target = continuation.value
  if (!target?.text.trim() || transferring.value || !destinations.value.some(copy => copy.path === target.path)) return
  transferring.value = true
  const here = stillHere(router)
  try {
    if (target.snapshot && !target.prepared) {
      target.prepared = await window.agentkeeper.worktrees.restoreWorkspace(target.path, { ...target.snapshot,
        bundle: target.snapshot.bundle && { ...target.snapshot.bundle }, files: [...target.snapshot.files] })
    }
    const id = await openDraft(projectTarget(target.path), { forkPrompt: target.text, preparedWorktree: target.prepared })
    continuation.value = undefined
    if (here()) await router.push('/sessions/' + id)
  } catch (error) { toast.error(String(error)) }
  finally { transferring.value = false }
}

async function forkConversation() {
  actionsMenuOpen.value = false
  const s = session.value
  if (!s || !window.confirm(t('sessions.continuity.forkHint'))) return
  const harnessId = sessionHarnessId.value
  const here = stillHere(router)
  try {
    const prompt = forkPrompt(await conversationMessages())
    if (!prompt || !here()) return
    const id = await openDraft({ runtimeId: runtimeOf(s.localId), projectPath: s.projectPath }, {
      model: s.model,
      ...(harnessId ? { harnessId } : {}),
      ...(s.effort ? { effort: s.effort } : {}),
      forkPrompt: prompt,
    })
    if (here()) await router.push('/sessions/' + id)
  } catch (error) { toast.error(String(error)) }
}

async function downloadConversation() {
  actionsMenuOpen.value = false
  try {
    const text = exportConversation(await conversationMessages())
    if (!text) return
    await window.agentkeeper.sessions.exportMarkdown(text)
  } catch (error) { toast.error(String(error)) }
}

function resumeChat() {
  actionsMenuOpen.value = false
  if (terminalOwner.value) void continuity.handoff(props.liveId, true)
  else void reopen()
}

// Guards for header menu actions — always derived from the root session so the
// menu reflects the overall task state regardless of which sub-agent is selected.
const rootIsRunning = computed(
  () => rootSession.value?.status === 'running' || rootSession.value?.status === 'starting',
)
const rootIsTerminal = computed(
  () =>
    rootSession.value?.status === 'completed' ||
    rootSession.value?.status === 'error',
)
const rootIsDraft = computed(() => !!rootSession.value?.isDraft)

async function interruptRoot() {
  actionsMenuOpen.value = false
  await store.interrupt(props.liveId)
}

async function endRoot() {
  actionsMenuOpen.value = false
  await store.terminate(props.liveId)
}

function moveChat(change: Parameters<typeof rightPanel.placeChat>[0]) {
  actionsMenuOpen.value = false
  rightPanel.placeChat(change)
}

function removeFromList() {
  actionsMenuOpen.value = false
  store.dismiss(props.liveId)
  void router.push('/sessions')
}

// ─── Model / effort / permission selectors ───────────────────────────────────

// Scope to the session's own harness — a draft on opencode must validate its
// model against opencode's catalog, not the active harness's, or the reset
// watcher below would clobber a valid cross-harness pick.
const { models: availableModels, defaultValue: defaultModel, effortLevelsFor, defaultEffortFor } = useModelsQuery(
  runtimeId,
  () => session.value?.harnessId,
)


const canEditParams = computed(() => {
  if (terminalBusy.value || offline.value) return false
  if (isDraft.value) return true
  const s = session.value?.status
  return s === 'idle' || s === 'suspended'
})

// Agency sessions: role instances set their own model/effort and always run
// bypassPermissions (see orchestrator.ts) — the session-level pills don't apply.
const isAgencySession = computed(() => {
  if (isDraft.value) return !!draftCfg.value?.agencyKey
  return !!session.value?.agencyName
})

const { agenciesCapable, permissionModes } = useHarnessCapabilities(runtimeId)
// Every choice below comes from the harness. Its plan mode, if any, is offered
// as Build/Plan rather than as a permission policy.
const harnessModes = computed(() => permissionModes(session.value?.harnessId))
const planMode = computed(() => harnessModes.value.find((m) => m.plan))
// A session already in a mode that isn't offered keeps showing it, so the
// picker reflects what runs and the user can move off it.
const permissionOptions = computed(() => harnessModes.value.filter((m) =>
  !m.plan && (isOfferedPermissionMode(m) || m.value === session.value?.permissionMode)))
const defaultPolicy = computed(() => {
  const offered = permissionOptions.value.filter(isOfferedPermissionMode)
  return (offered.find((m) => m.isDefault) ?? offered[0])?.value
})
const interactionModeOptions = computed(() => planMode.value
  ? [
      { value: 'build', label: t('sessions.live.build'), description: t('sessions.live.buildDescription'), isDefault: true },
      { value: 'plan', label: planMode.value.label, description: planMode.value.description },
    ]
  : [])
const modelSelectionState = computed(() => resolveModelSelectionState(
  isDraft.value,
  session.value?.status,
))
const switchingTarget = ref(false)
const targetPickerCapabilities = computed(() => ({
  canSwitchHarness: !offline.value && (isDraft.value || (!terminalBusy.value && !canReopen.value && modelSelectionState.value.enabled && !switchingTarget.value)),
  canSelectAgency: isDraft.value,
  canSwitchModel: !offline.value && !terminalBusy.value && !canReopen.value && modelSelectionState.value.enabled && !switchingTarget.value,
  disabledReason: modelSelectionState.value.reason,
}))
const supportsSessionPolicies = computed(() => permissionOptions.value.length > 0)

// A draft with an agency selected on a harness that can't run agencies (no MCP
// coordination / tool removal) — block send and explain why. Backstopped in the
// main process for non-UI entrypoints.
const agenciesBlocked = computed(() =>
  isDraft.value && isAgencySession.value && !agenciesCapable(session.value?.harnessId),
)

// ─── Draft config ──────────────────────────────────────────────────────────────

const draftAgencies = ref<Agency[]>([])

async function loadDraftAgencies() {
  try {
    draftAgencies.value = await window.agentkeeper.agencies.list(scopeRef(runtimeId.value, session.value?.projectPath))
  } catch {
    draftAgencies.value = []
  }
}

watch([() => session.value?.projectPath, runtimeId], () => {
  if (isDraft.value) void loadDraftAgencies()
}, { immediate: true })

watch(isDraft, (v) => { if (v) void loadDraftAgencies() })

const draftCfg = computed(() => session.value?.draftConfig ?? null)


const draftConfigSummary = computed(() => {
  const s = session.value
  if (!s) return ''
  const worktreePart = draftCfg.value?.useWorktree ? (draftCfg.value.branch || t('sessions.live.worktree')) : t('sessions.live.noWorktree')
  if (isAgencySession.value) return ['agency', s.model ?? 'claude-code', worktreePart].join(' · ')
  return [
    s.model ?? 'claude-code',
    s.effort ?? 'medium',
    harnessModes.value.find((m) => m.value === s.permissionMode)?.label ?? s.permissionMode ?? 'default',
    worktreePart,
  ].join(' · ')
})

watch([availableModels, () => session.value?.model], () => {
  if (!isDraft.value) return
  if (!availableModels.value.length) return
  const m = session.value?.model
  if (m && !availableModels.value.some(x => x.value === m)) {
    if (session.value) session.value.model = defaultModel.value
  }
}, { immediate: true })

const picker = ref<InstanceType<typeof ExecutionTargetPicker>>()
const importDialog = ref<InstanceType<typeof ResumeCliDialog>>()
const contextDialog = ref<InstanceType<typeof SessionContextDialog>>()

async function changeModel(model: string, harnessId?: string) {
  const current = session.value
  if (!current || switchingTarget.value) return
  if (isDraft.value) {
    current.model = model
  } else {
    if (harnessId && (isAgencySession.value || harnessId !== current.harnessId)) {
      contextDialog.value?.show(harnessId, model)
      return
    }
    switchingTarget.value = true
    rewriteError.value = null
    try {
      const result = await window.agentkeeper.sessions.setModel(current.localId, model, harnessId)
      if (!result.ok) {
        rewriteError.value = result.message
        return
      }
    } catch (error) {
      rewriteError.value = error instanceof Error ? error.message : String(error)
      return
    } finally {
      switchingTarget.value = false
    }
  }
  // Remember the pick per harness so future new drafts on this harness start
  // here — but never touch the global default, which would leak a model picked
  // on one harness into every other harness's next draft.
  void rememberModel(runtimeId.value, model, harnessId ?? current.harnessId).catch(() => {})
}

// Live sessions commit both choices together through setModel.
// changeModel fires right after with a model from the new harness's catalog.
// Persist as the active harness so future new sessions default to it.
function changeHarness(id: string) {
  if (!session.value || !isDraft.value) return
  session.value.harnessId = id
  void window.agentkeeper.harness.setActive(runtimeId.value, id)
}

async function changeEffort(val: string) {
  if (!val || !session.value) return
  if (isDraft.value) { session.value.effort = val as RoleEffort; return }
  await window.agentkeeper.sessions.setEffort(session.value.localId, val as RoleEffort)
  session.value.effort = val as RoleEffort
}

// Not gated on idle: a running session picks the change up with its next turn.
async function changeResponseLanguage(language: ResponseLanguage) {
  if (!rootSession.value || language === sessionLanguage.value) return
  await store.setResponseLanguage(rootSession.value.localId, language)
}

async function changePermissionMode(mode: PermissionMode) {
  if (!session.value) return
  if (isDraft.value) { session.value.permissionMode = mode; return }
  await window.agentkeeper.sessions.setPermissionMode(session.value.localId, mode)
  session.value.permissionMode = mode
}

const isPlanMode = (mode: string | null | undefined) => !!mode && (mode === planMode.value?.value || mode === 'plan')
const selectedPermissionPolicy = computed(() => {
  const mode = session.value?.permissionMode
  return mode && !isPlanMode(mode) && permissionOptions.value.some((m) => m.value === mode) ? mode : (defaultPolicy.value ?? '')
})
const selectedInteractionMode = computed<'build' | 'plan'>(() => {
  if (isDraft.value) return draftCfg.value?.interactionMode ?? 'build'
  return isPlanMode(session.value?.permissionMode) ? 'plan' : 'build'
})

// The controls live in a menu, so its button names the effort and anything that
// departs from the harness's defaults.
const effortStatus = computed(() => {
  const model = session.value?.model
  if (isAgencySession.value || !effortLevelsFor(model).length) return ''
  const effort = session.value?.effort || defaultEffortFor(model)
  return effort ? effortLabel(effort) : ''
})
const planStatus = computed(() =>
  !isAgencySession.value && planMode.value && selectedInteractionMode.value === 'plan' ? planMode.value.label : '')
const policyStatus = computed(() => {
  if (isAgencySession.value || selectedPermissionPolicy.value === defaultPolicy.value) return ''
  return permissionOptions.value.find((m) => m.value === selectedPermissionPolicy.value)?.label ?? ''
})

async function changePermissionPolicy(value: string) {
  await changePermissionMode(value)
}

async function changeInteractionMode(value: string) {
  const mode = value === 'plan' ? 'plan' : 'build'
  if (isDraft.value) {
    if (draftCfg.value) draftCfg.value.interactionMode = mode
    return
  }
  const target = mode === 'plan' ? planMode.value?.value : defaultPolicy.value
  if (target) await changePermissionMode(target)
}

const linkedPlan = useLinkedPlan(rootSession)

const streamingEventUuid = computed((): string | undefined => {
  const s = session.value
  if (!s || offline.value || (s.status !== 'running' && s.status !== 'starting')) return undefined
  const evts = agentEvents.value
  for (let i = evts.length - 1; i >= 0; i--) {
    const evt = evts[i]
    if (evt && evt.role === 'assistant') return evt.uuid
  }
  return undefined
})

const localChatHeader = computed(() => props.floating || (rightPanel.open && rightPanel.regionPanes('focus-top').length > 0))
const chatColumn = ref<HTMLElement | null>(null)
const { style: chatHeaderStyle } = useAppHeaderPosition(chatColumn, 'chat')
</script>

<template>
  <div v-if="session" class="h-full flex overflow-hidden" data-chat>

    <Dialog :open="!!continuation" @update:open="open => { if (!open && !transferring) continuation = undefined }">
      <DialogContent v-if="continuation">
        <DialogHeader>
          <DialogTitle>{{ t('sessions.continuity.continueOn', { runtime: runtimes.labelOf(runtimeOf(continuation.path)) }) }}</DialogTitle>
          <DialogDescription>{{ t('sessions.continuity.continueHint') }}</DialogDescription>
        </DialogHeader>
        <p class="break-all font-mono text-xs">{{ displayPath(continuation.path) }}</p>
        <button v-if="!continuation.snapshot" class="rounded-md border px-3 py-2 text-sm" :disabled="transferring" @click="previewWorkspace">
          {{ t('sessions.continuity.previewWorkspace') }}
        </button>
        <div v-else class="space-y-2 rounded-md border p-3 text-xs">
          <p>{{ t('sessions.continuity.transferSummary', { commits: continuation.snapshot.commits, files: continuation.snapshot.files.length }) }}</p>
          <p class="font-mono">{{ continuation.snapshot.head.slice(0, 12) }}</p>
          <ul class="max-h-24 overflow-y-auto font-mono"><li v-for="file in continuation.snapshot.files" :key="file" class="break-all">{{ file }}</li></ul>
          <button v-if="!continuation.prepared" :disabled="transferring" class="underline" @click="continuation.snapshot = undefined">{{ t('sessions.continuity.messagesOnly') }}</button>
        </div>
        <textarea v-model="continuation.text" :disabled="transferring" rows="9" class="w-full rounded-md border bg-background p-2 text-sm" :aria-label="t('sessions.continuity.fork')" />
        <button class="rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50"
          :disabled="transferring || !continuation.text.trim() || !destinations.some(copy => copy.path === continuation?.path)" @click="continueOnRuntime">
          {{ t('sessions.continuity.openDraft') }}
        </button>
      </DialogContent>
    </Dialog>

    <!-- ── Center column: Chat ────────────────────────────────────────────── -->
    <div ref="chatColumn" class="flex-1 flex flex-col min-w-0 overflow-hidden">

      <!-- Header -->
      <Teleport defer to="#workspace-header" :disabled="localChatHeader">
      <header
        class="pointer-events-auto px-3 shrink-0 flex items-center gap-2"
        :style="localChatHeader ? undefined : chatHeaderStyle"
        :class="localChatHeader ? ['h-10 border-b border-border', floating && 'cursor-grab touch-none select-none'] : 'window-drag absolute inset-y-0'"
        :data-chat-handle="floating ? '' : undefined"
      >

        <!-- Pills + actions -->
        <div class="flex min-w-0 items-center gap-1.5 overflow-hidden" :class="floating && 'flex-1'">
          <span v-if="floating" class="min-w-0 flex-1 truncate text-xs font-medium">{{ (rootSession && liveSessionTitle(rootSession)) ?? contextScopeLabel }}</span>
          <!-- Context control — colored badge, click to change the session's
               project context (draft re-targets, live starts a new session) -->
          <ScopeBar
            v-if="!isDraft && !floating"
            v-model:open="contextOpen"
            :scope="contextPath"
            :options="contextOptions"
            :label="contextScopeLabel"
            :color="contextScopeColor"
            :show-branch-switcher="!isDraft"
            @select="changeContext"
            @pick-and-add="pickContextProject"
          />

          <MachineLabel v-if="!floating && !isDraft" :of="props.liveId" class="max-w-40 shrink-0" />

          <!-- Ticket pill — always from root session -->
          <span
            v-if="rootSession?.workItem && !floating"
            class="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-[11px] font-medium bg-muted text-muted-foreground"
          >
            {{ rootSession.workItem.externalRef }}
          </span>

          <!-- Status badge — always from root session -->
          <span
            v-if="statusBadgeLabel"
            class="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[11px]"
          >
            <span class="size-1.5 rounded-full shrink-0" :class="statusDotClass" />
            {{ statusBadgeLabel }}
          </span>

          <AgentSwitcher
            v-if="rootSession && rootSession.agents.length > 1"
            v-model="selectedAgentLocalId"
            :agents="rootSession.agents"
          />

          <template v-if="terminalOwner">
            <button class="rounded border px-2 py-1 text-xs" @click="continuity.show(terminalOwner)">{{ t('sessions.continuity.show') }}</button>
            <button class="rounded border px-2 py-1 text-xs" @click="resumeChat">{{ t('sessions.continuity.chat') }}</button>
          </template>
          <button v-else-if="canReopen" class="shrink-0 rounded border px-2 py-1 text-xs" :disabled="offline || switchingTarget" @click="reopen">
            {{ session.historical && supportsNative ? t('sessions.continuity.chat') : t('sessions.live.continueConversation') }}
          </button>
          <template v-else-if="!isDraft">
            <button v-if="!floating" class="min-w-0 truncate rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              @click="contextDialog?.show()">{{ t('sessions.live.sessionContext') }}</button>
            <SessionContextDialog ref="contextDialog" :key="selectedAgentLocalId" :id="selectedRole?.localId ?? session.localId"
              @busy="switchingTarget = $event" @switched="(model, harness) => !isAgencySession && rememberModel(runtimeId, model, harness)" />
          </template>
        </div>

        <div class="ml-auto flex shrink-0 items-center gap-1.5">
          <SessionDelegation
            v-if="sessionOrchestrationEnabled && rootSession && !isDraft"
            :key="props.liveId"
            :session="rootSession"
            :pending="pendingApprovals"
          />
          <SessionDetailsPopover
            v-if="rootSession && !isDraft"
            :session="rootSession"
            :agent-id="selectedAgentLocalId"
            :plan="linkedPlan"
          />

          <ResumeCliDialog v-if="isDraft" ref="importDialog" :runtime-id="runtimeId" :project-path="session.projectPath" :harness="session.harnessId" />
          <!-- Three-dot action menu -->
          <Popover v-model:open="actionsMenuOpen">
            <PopoverTrigger as-child>
              <button
                class="p-1 rounded text-muted-foreground hover:text-foreground transition-colors"
                :title="t('sessions.live.sessionActions')"
                :aria-label="t('sessions.live.sessionActions')"
              >
                <MoreHorizontal class="size-3.5" />
              </button>
            </PopoverTrigger>
            <PopoverPortal>
            <PopoverContent align="end" :collision-padding="8" class="max-h-[75vh] w-60 overflow-auto p-1">
              <template v-if="floating">
                <button
                  class="flex w-full items-center gap-2 text-left text-sm px-3 py-1.5 rounded hover:bg-muted transition-colors"
                  @click="moveChat({ side: rightPanel.chatPlacement.side === 'left' ? 'right' : 'left' })"
                >
                  <component :is="rightPanel.chatPlacement.side === 'left' ? ArrowRight : ArrowLeft" class="size-3.5" />
                  {{ rightPanel.chatPlacement.side === 'left' ? t('sessions.floating.moveRight') : t('sessions.floating.moveLeft') }}
                </button>
                <button
                  v-if="rightPanel.chatPlacement.height < 1"
                  class="flex w-full items-center gap-2 text-left text-sm px-3 py-1.5 rounded hover:bg-muted transition-colors"
                  @click="moveChat({ edge: rightPanel.chatPlacement.edge === 'top' ? 'bottom' : 'top' })"
                >
                  <component :is="rightPanel.chatPlacement.edge === 'top' ? ArrowDown : ArrowUp" class="size-3.5" />
                  {{ rightPanel.chatPlacement.edge === 'top' ? t('sessions.floating.moveBottom') : t('sessions.floating.moveTop') }}
                </button>
                <div class="my-1 border-t border-border/50" />
              </template>
              <button v-if="isDraft" class="w-full rounded px-3 py-1.5 text-left text-sm hover:bg-muted" @click="actionsMenuOpen = false; nextTick(() => importDialog?.show())">
                {{ t('sessions.continuity.chat') }}
              </button>
              <div v-if="!isDraft" class="flex flex-col [&>button]:rounded [&>button]:px-3 [&>button]:py-1.5 [&>button]:text-left [&>button]:text-sm [&>button:hover]:bg-muted">
                <button v-if="canUseTerminal || terminalOwner" @click="actionsMenuOpen = false; continuity.handoff(props.liveId, false)">
                  {{ terminalOwner ? t('sessions.continuity.show') : t('sessions.continuity.terminal') }}
                </button>
                <button v-if="terminalOwner || canReopen" :disabled="switchingTarget" @click="resumeChat">{{ t('sessions.continuity.chat') }}</button>
                <button v-if="targetPickerCapabilities.canSwitchHarness" @click="actionsMenuOpen = false; nextTick(() => picker?.show())">{{ t('sessions.live.switchHarness') }}</button>
                <template v-if="canCopy && !terminalBusy">
                  <button v-for="copy in destinations" :key="copy.path" @click="previewContinuation(copy.path)">
                    {{ t('sessions.continuity.continueOn', { runtime: runtimes.labelOf(runtimeOf(copy.path)) }) }} · {{ displayPath(copy.path) }}
                  </button>
                </template>
                <button v-if="canCopy && !terminalBusy" @click="forkConversation">{{ t('sessions.continuity.fork') }}</button>
                <button v-if="!canReopen && !terminalBusy" @click="actionsMenuOpen = false; contextDialog?.show()">{{ t('sessions.live.sessionContext') }}</button>
                <button v-if="canCopy && !terminalBusy" @click="downloadConversation">{{ t('sessions.continuity.export') }}</button>
              </div>
              <template v-if="!terminalBusy">
              <!-- Interrupt — only when root session is actively running -->
              <button
                v-if="rootIsRunning"
                class="w-full text-left text-sm px-3 py-1.5 rounded hover:bg-muted transition-colors"
                @click="interruptRoot"
              >
                {{ t('sessions.live.interrupt') }}
              </button>

              <!-- End session — when root is live (not terminal, not draft) -->
              <button
                v-if="!rootIsDraft && !rootIsTerminal"
                class="w-full text-left text-sm px-3 py-1.5 rounded hover:bg-muted transition-colors"
                @click="endRoot"
              >
                {{ t('sessions.live.endSession') }}
              </button>

              <!-- Separator before destructive action -->
              <button
                v-if="!rootIsDraft"
                class="w-full text-left text-sm px-3 py-1.5 rounded hover:bg-muted transition-colors"
                @click="actionsMenuOpen = false; void taskCleanup.preview({ kind: isAgencySession ? 'agencyInstance' : 'session', id: props.liveId })"
              >
                {{ t('projectActions.cleanup.title') }}
              </button>
              <div
                v-if="!rootIsDraft"
                class="my-1 border-t border-border/50"
              />

              <!-- Remove — always available -->
              <button
                class="w-full text-left text-sm px-3 py-1.5 rounded hover:bg-muted transition-colors text-muted-foreground"
                @click="removeFromList"
              >
                {{ rootIsDraft ? t('sessions.live.discardDraft') : t('sessions.live.removeFromList') }}
              </button>
              </template>
            </PopoverContent>
            </PopoverPortal>
          </Popover>
          <button
            v-if="floating"
            type="button"
            class="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            :title="t('sessions.floating.collapse')"
            :aria-label="t('sessions.floating.collapse')"
            @click="rightPanel.chatCollapsed = true"
          >
            <Minus class="size-3.5" />
          </button>
        </div>
        <button v-if="!isDraft" type="button" class="rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" :title="withShortcut(t('sessions.search.inSession'), 'find')" :aria-label="t('sessions.search.inSession')" :disabled="!transcriptRef" @click="transcriptRef?.openSearch()">
          <Search class="size-3.5" />
        </button>
      </header>
      </Teleport>
      <div ref="searchPanelHost" class="relative z-30 h-0 shrink-0" />

      <!-- "Working in" strip — the session's context at a glance -->
      <div v-if="!isDraft" class="border-b border-border/50 px-4 py-1 shrink-0 flex items-center gap-2 text-[11px] text-muted-foreground" :class="floating && 'overflow-x-auto empty:hidden'">
        <span
          v-if="contextScopeColor && !floating"
          class="size-2 rounded-full shrink-0"
          :style="{ backgroundColor: contextScopeColor }"
        />
        <template v-if="isNoProject">
          <span v-if="!floating">{{ t('sessions.live.noRepositoryAttached') }}</span>
        </template>
        <template v-else>
          <template v-if="!floating">
            <span class="font-medium text-foreground">{{ contextScopeLabel }}</span>
            <span v-if="rootSession?.branch" class="font-mono shrink-0 whitespace-nowrap">· {{ rootSession.branch }}</span>
            <span class="font-mono truncate min-w-0">· {{ contextPath && displayPath(contextPath) }}</span>
          </template>
          <ProjectActionsBar
            v-if="rootSession?.projectPath && !isGeneralProject(rootSession.projectPath)"
            class="ml-auto shrink-0"
            :session-local-id="rootSession.localId"
            :project-path="rootSession.projectPath"
            :worktree-path="rootSession.worktreePath ?? rootSession.projectPath"
          />
        </template>
      </div>

      <div v-if="offline && runtimes.isSuspended(runtimeId)" role="status" class="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-xs" data-testid="session-suspended">
        <span class="flex-1">{{ t('sessions.live.suspended', { machine: runtimes.labelOf(runtimeId) }) }}</span>
        <Button size="sm" variant="outline" :disabled="resuming" data-testid="session-resume-environment" @click="resumeEnvironment">{{ resuming ? t('environments.operation.resume') : t('environments.resume') }}</Button>
      </div>
      <div v-else-if="offline" role="status" class="shrink-0 border-b border-warning/40 bg-warning/10 px-4 py-2 text-xs" data-testid="session-offline">
        {{ t('sessions.live.offline', { machine: runtimes.labelOf(runtimeId) }) }}
      </div>

      <!-- Transcript area -->
      <div ref="transcriptArea" class="flex-1 relative min-h-0">
        <div class="h-full flex flex-col overflow-hidden">
          <div v-if="soloRole" class="mx-auto flex w-full max-w-4xl items-center gap-3 border-b p-3 text-xs">
            <span class="flex-1">{{ t('sessions.live.teamPaused', { role: soloRole.roleName, harness: soloRole.harnessId }) }}</span>
            <button class="underline" @click="selectedAgentLocalId = soloRole.localId; nextTick(() => picker?.show())">{{ t('sessions.live.chooseTeamHarness') }}</button>
          </div>
          <section
            v-if="pendingApprovals.length"
            class="max-w-4xl mx-auto w-full min-h-0 space-y-3 overflow-y-auto px-6 pt-4"
            :class="floating && '!px-3'"
            :aria-label="t('sessions.approval.region')"
          >
            <ApprovalCard
              v-for="approval in pendingApprovals"
              :key="approval.id"
              :approval="approval"
              :busy="offline || decidingApproval === approval.id"
              :project-path="contextPath"
              @decide="(optionId, message) => onDecideApproval(approval.id, optionId, message)"
            />
          </section>
          <div v-if="usageLimitHolds.length" class="max-w-4xl mx-auto p-6 w-full shrink-0">
            <UsageLimitBanner
              :holds="usageLimitHolds"
              :detail="usageLimitDetail"
              :agent-label="heldAgentLabel"
            >
              <template #default="{ agentId }">
                <button v-if="targetPickerCapabilities.canSwitchHarness && (!soloRole || agentId === soloRole.localId)"
                  class="rounded border px-3 py-1 text-xs font-medium hover:bg-muted"
                  @click="selectedAgentLocalId = agentId; nextTick(() => picker?.show())">{{ t('sessions.live.switchHarness') }}</button>
              </template>
            </UsageLimitBanner>
          </div>
          <div v-else-if="stoppedError" class="max-w-4xl mx-auto p-6 w-full shrink-0">
            <div
              class="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
            >
              <p class="min-w-0 flex-1 break-words">{{ stoppedError }}</p>
              <Button size="sm" variant="ghost" :disabled="offline || dismissingError" :title="t('sessions.stopped.dismissHint')" @click="onDismissError">
                {{ t('sessions.stopped.dismiss') }}
              </Button>
            </div>
          </div>
          <div v-if="isDraft" class="flex-1 flex flex-col items-center justify-center text-center px-6 gap-3">
            <h2 class="text-lg font-semibold">
              {{ isNoProject ? t('sessions.live.helpPrompt') : t('sessions.live.workingIn', { context: contextScopeLabel }) }}
            </h2>
            <p class="text-sm text-muted-foreground">
              {{ t('sessions.live.firstMessageHint') }}
              <template v-if="!isNoProject"> {{ t('sessions.live.changeContextHint') }}</template>
            </p>
            <p class="text-[11px] text-muted-foreground/60 font-mono">{{ draftConfigSummary }}</p>
          </div>
          <Transcript
            v-else
            ref="transcriptRef"
            :search-container="searchPanelHost"
            :events="agentEvents"
            :history-session="rootSession?.localId" :older="rootSession?.older?.[selectedAgentLocalId]"
            :runtime-id="runtimeId"
            :add-quote="messageInputRef?.addQuote"
            :agent-local-id="selectedAgentLocalId"
            :worktree-path="rootSession?.worktreePath ?? rootSession?.projectPath ?? undefined"
            :role-name="rootSession?.agents.find(a => a.localId === selectedAgentLocalId)?.roleName ?? null"
            :harness-id="sessionHarnessId"
            :assistant-name="assistantName"
            :streaming-event-uuid="streamingEventUuid"
            :can-rewrite="!offline && !terminalBusy && !isDraft && !session.agents.some(a => a.transcriptHistory)"
            :active="!offline && (session.status === 'running' || session.status === 'starting')"
            :turn-started-at="turnStartedAt"
            :turn-ended-at="turnEndedAt"
            class="flex-1 min-h-0"
            @edit-submit="onEditSubmit"
            @regenerate="onRegenerate"
            @scroll="onTranscriptScroll"
            @resize="onTranscriptResize"
            @navigate="endOpening"
          />
        </div>

        <!-- Floating "N new messages" pill -->
        <Transition
          enter-active-class="transition-all duration-200 ease-out"
          enter-from-class="opacity-0 translate-y-2"
          enter-to-class="opacity-100 translate-y-0"
          leave-active-class="transition-all duration-150 ease-in"
          leave-from-class="opacity-100 translate-y-0"
          leave-to-class="opacity-0 translate-y-2"
        >
          <button
            v-if="hasNewMessages"
            class="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground shadow-lg hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            @click="goToNewMessages"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
            {{ t('sessions.live.newMessages', {}, newMessageCount) }}
          </button>
        </Transition>
      </div>

      <VoiceConversationBar
        v-if="!isDraft && selectedAgentLocalId===(rootSession?.agents.find(a=>a.isEntryPoint)?.localId??props.liveId)"
        :enabled="!offline && !terminalBusy && (!isTerminal || conversation.active.value)"
        :active="conversation.active.value"
        :label="conversation.label.value"
        v-model:auto="conversation.auto.value"
        v-model:read="conversation.autoRead.value"
        @toggle="conversation.toggle"
      />
      <!-- Message input -->
      <MessageInput
        ref="messageInputRef"
        :session-local-id="props.liveId"
        :voice-target="selectedAgentLocalId"
        :conversation="conversation.active.value"
        :disabled="offline || terminalBusy || switchingTarget || pendingTarget !== null || (!isDraft && (isTerminal || session.status === 'starting')) || promoting || agenciesBlocked"
        :is-running="!isDraft && !offline && session.status === 'running'"
        :mid-turn-delivery="props.midTurnDelivery"
        :project-path="session.projectPath"
        :worktree-path="session.worktreePath"
        :harness-id="session.harnessId"
        :role-name="rootSession?.agents.find(a => a.localId === selectedAgentLocalId)?.roleName ?? null"
        :agency-name="session.agencyName"
        :suggestion="composerSuggestion"
        :placeholder="
          offline ? runtimes.isSuspended(runtimeId) ? t('environments.state.suspended') : t('sessions.live.placeholder.offline') : terminalBusy ? t('sessions.continuity.active') : isDraft
            ? promoting
              ? t('sessions.live.placeholder.starting')
              : t('sessions.live.placeholder.firstMessage')
            : session.status === 'starting'
              ? t('sessions.live.placeholder.waiting')
              : isTerminal
                ? t('sessions.live.placeholder.ended')
                : wasInterrupted
                  ? t('sessions.live.placeholder.interrupted')
                  : undefined
        "
        @send="onSend"
        @steer="onSteer"
        @stop="onStop"
        @draft-change="onDraftChange"
        @suggestion-dismissed="clearPrediction()"
        @suggestion-accepted="composerSuggestion = null"
      >
        <template v-if="!isDraft" #queue>
          <QueuedMessages :session-id="props.liveId" :harness-id="session.harnessId" />
        </template>
        <template v-if="isDraft" #context>
          <span v-if="session.worktreePath" class="truncate font-mono text-xs" :title="displayPath(session.worktreePath)">{{ runtimes.labelOf(runtimeId) }} · {{ session.branch }}</span>
          <SessionLaunchContext v-else
            :project-path="contextPath"
            :projects="launchProjects"
            :runtime-id="contextRuntimeId"
            :runtimes="launchRuntimes"
            :branch="draftCfg?.branch ?? ''"
            :use-worktree="draftCfg?.useWorktree ?? false"
            @update:project-path="changeContext"
            @update:runtime-id="changeRuntime"
            @initialize:branch="(value) => { if (draftCfg && !draftCfg.branchTouched) draftCfg.branch = value }"
            @update:branch="(value) => { if (draftCfg) { draftCfg.branch = value; draftCfg.branchTouched = true } }"
            @update:use-worktree="(value) => { if (draftCfg) draftCfg.useWorktree = value }"
            @new-project="pickContextProject"
            @manage-projects="manageProjectsOpen = true"
          />
          <ProjectManagerDialog v-model:open="manageProjectsOpen" />
        </template>
        <template v-if="agenciesBlocked" #notice>
          <span class="min-w-0 text-[11px] text-destructive">
            {{ t('sessions.live.agenciesUnsupported', { harness: session.harnessId }) }}
          </span>
        </template>
        <template #controls>
          <ExecutionTargetPicker ref="picker"
            :runtime-id="runtimeId"
            :model-value="selectedRole?.model ?? session.model ?? ''"
            :harness-id="sessionHarnessId ?? undefined"
            :permission-mode="session.permissionMode"
            :held="usageLimitHolds.some(h => h.agentLocalId === selectedAgentLocalId)"
            :agency-key="draftCfg?.agencyKey ?? ''"
            :agencies="draftAgencies"
            :allow-agencies="isDraft"
            :capabilities="targetPickerCapabilities"
            @update:model-value="changeModel"
            @update:harness-id="changeHarness"
            @update:agency-key="(value) => { if (draftCfg) draftCfg.agencyKey = value }"
          >
            <template #trigger-status>
              <span v-if="effortStatus" class="shrink-0 opacity-70">{{ effortStatus }}</span>
              <span v-if="policyStatus" class="flex min-w-0 items-center gap-1 text-foreground" :title="policyStatus">
                <ShieldCheck class="size-3.5 shrink-0" />
                <span class="truncate composer-narrow:sr-only">{{ policyStatus }}</span>
              </span>
              <span v-if="planStatus" class="flex shrink-0 items-center gap-1 text-foreground">
                <Hammer class="size-3.5 shrink-0" />{{ planStatus }}
              </span>
            </template>
            <template v-if="!isAgencySession" #aside="{ modelLabel, model, harnessId, viewingSessionHarness }">
              <div class="px-2 pb-1.5 pt-1 text-xs text-muted-foreground">
                <span class="block">{{ t('sessions.effort.tooltip') }}</span>
                <span class="block truncate font-medium text-foreground">{{ modelLabel }}</span>
              </div>
              <EffortPicker
                display="list"
                :runtime-id="runtimeId"
                :model-value="viewingSessionHarness ? session.effort ?? '' : ''"
                :model="model"
                :harness-id="harnessId"
                :disabled="!canEditParams || !viewingSessionHarness"
                @update:model-value="changeEffort"
              />
            </template>
            <template #footer>
              <div
                v-if="!isAgencySession && planMode"
                role="group"
                :aria-label="t('sessions.live.interactionMode')"
                class="flex shrink-0 rounded-lg bg-muted p-0.5"
              >
                <button
                  v-for="option in interactionModeOptions"
                  :key="option.value"
                  type="button"
                  :disabled="!canEditParams"
                  :aria-pressed="option.value === selectedInteractionMode"
                  :title="option.description"
                  class="h-6 rounded-md px-2.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                  :class="option.value === selectedInteractionMode ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
                  @click="changeInteractionMode(option.value)"
                >{{ option.label }}</button>
              </div>
              <SessionLanguagePicker :runtime-id="runtimeId" :model-value="sessionLanguage" @update:model-value="changeResponseLanguage" />
              <div v-if="!isAgencySession && supportsSessionPolicies" class="ml-auto">
                <SessionControlPicker
                  :model-value="selectedPermissionPolicy"
                  :label="t('sessions.live.permissionPolicy')"
                  :options="permissionOptions"
                  :disabled="!canEditParams"
                  @update:model-value="changePermissionPolicy"
                >
                  <template #icon><ShieldCheck class="size-3.5 shrink-0" /></template>
                </SessionControlPicker>
              </div>
            </template>
          </ExecutionTargetPicker>
        </template>
      </MessageInput>
    </div>

  </div>

  <!-- Session not found -->
  <div v-else class="h-full flex items-center justify-center text-muted-foreground text-sm">
    {{ t('sessions.live.notFound') }}
  </div>

  <!-- Rewrite error -->
  <Transition
    enter-active-class="transition-all duration-200 ease-out"
    enter-from-class="opacity-0 translate-y-2"
    leave-active-class="transition-all duration-150 ease-in"
    leave-to-class="opacity-0 translate-y-2"
  >
    <div
      v-if="rewriteError"
      class="fixed bottom-28 left-1/2 -translate-x-1/2 z-50 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive shadow-lg"
    >
      {{ rewriteError }}
      <button class="ml-2 underline" @click="rewriteError = null">{{ t('sessions.live.dismiss') }}</button>
    </div>
  </Transition>

  <!-- Undo toast -->
  <Transition
    enter-active-class="transition-all duration-200 ease-out"
    enter-from-class="opacity-0 translate-y-2"
    leave-active-class="transition-all duration-150 ease-in"
    leave-to-class="opacity-0 translate-y-2"
  >
    <div
      v-if="undoBuf"
      class="fixed bottom-28 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-lg border border-popover-border bg-popover px-4 py-2.5 text-sm shadow-overlay"
    >
      <span class="text-muted-foreground">
        {{ t('sessions.live.messagesRemoved', {}, undoBuf.count) }}
      </span>
      <button
        class="font-medium text-foreground underline underline-offset-2 hover:text-primary"
        @click="onUndo"
      >
        {{ t('sessions.live.undo') }}
      </button>
    </div>
  </Transition>
</template>
