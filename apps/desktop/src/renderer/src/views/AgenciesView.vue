<template>
  <div class="h-full flex overflow-hidden bg-background">
    <!-- Three-panel body -->
    <div class="flex flex-1 overflow-hidden">
      <!-- Left sidebar: scope + new agency + agency list -->
      <aside class="w-60 shrink-0 border-r border-border flex flex-col overflow-hidden">
        <div class="p-3 border-b border-border shrink-0">
          <ScopeBar
            :scope="scope"
            :options="options"
            :label="label"
            :color="color"
            @select="setScope"
            @pick-and-add="pickAndAdd"
          />
        </div>
        <div class="p-2 border-b border-border shrink-0">
          <Button class="w-full gap-1.5" @click="beginCreate">
            <Plus class="size-3.5" />
            {{ t('agencies.agenciesView.newAgency') }}
          </Button>
        </div>
        <div class="flex-1 overflow-y-auto">
          <AgencyList
            :agencies="agencies"
            :selected-path="selectedAgencyPath"
            :loading="isLoading"
            @select="selectAgency"
          />
        </div>
      </aside>

      <!-- Center: graph canvas -->
      <main class="flex-1 relative overflow-hidden flex flex-col">
        <!-- Toolbar above graph — only when an agency is selected -->
        <div
          v-if="selectedAgency"
          class="shrink-0 flex items-center justify-between px-3 py-2 border-b border-border bg-background"
        >
          <div class="flex items-center gap-3">
            <Transition
              enter-active-class="transition-opacity duration-150"
              leave-active-class="transition-opacity duration-500"
              enter-from-class="opacity-0"
              leave-to-class="opacity-0"
            >
              <span v-if="savedFlash" class="flex items-center gap-1 text-xs text-success">
                <Check class="w-3 h-3" />
                {{ t('agencies.agenciesView.saved') }}
              </span>
            </Transition>
          </div>

          <button
            class="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-border bg-card hover:bg-muted transition-colors"
            @click="showAddRolePanel = !showAddRolePanel"
          >
            <Plus class="w-3.5 h-3.5" />
            {{ t('agencies.agenciesView.addRole') }}
          </button>
        </div>

        <div
          v-if="!selectedAgency"
          class="flex flex-1 items-center justify-center text-muted-foreground text-sm"
        >
          {{ t('agencies.agenciesView.empty') }}
        </div>

        <div v-else class="flex-1 relative overflow-hidden">
          <AddRolePanel
            v-if="showAddRolePanel"
            :roles="roles"
            :agency="selectedAgency"
            :scope="editorScope"
            class="absolute top-0 left-0 z-10 h-full"
            @add-role="graph.addRole"
            @close="showAddRolePanel = false"
          />

          <FlowCanvas
            :nodes="graph.nodes.value"
            :edges="graph.edges.value"
            :flow-mode="graph.flowMode.value"
            :selected-node-id="graph.selectedNodeId.value"
            :selected-edge-id="graph.selectedEdgeId.value"
            :fit-on-load="true"
            @node-click="graph.selectNode"
            @edge-click="graph.selectEdge"
            @edge-remove="graph.removeConnection"
            @pane-click="graph.clearSelection"
            @connection="graph.addConnection"
            @edge-update="(id, conn) => graph.updateConnection(id, conn)"
            @node-move="graph.updateNodePosition"
            @node-expand="graph.toggleExpanded"
          />
        </div>
      </main>

      <!-- Right sidebar: context panel -->
      <aside v-if="selectedAgency" class="w-72 shrink-0 border-l border-border overflow-y-auto">
        <ConnectionPanel
          v-if="graph.selectedEdge.value"
          :edge="graph.selectedEdge.value"
          :agency="selectedAgency"
          @flip="() => graph.flipConnection(graph.selectedEdge.value!.id)"
          @remove="() => graph.removeConnection(graph.selectedEdge.value!.id)"
          @close="graph.clearSelection"
        />
        <RoleInAgencyPanel
          v-else-if="graph.selectedRoleSlot.value"
          :role-slot="graph.selectedRoleSlot.value"
          :agency="graph.effectiveAgency.value ?? selectedAgency"
          :role="roles.find(r => r.id === graph.selectedRoleSlot.value?.roleId)"
          @update-count="(mode, opts) => graph.updateInstanceCount(graph.selectedRoleSlot.value!.roleId, mode, opts)"
          @update-slot="patch => graph.updateRoleSlot(graph.selectedRoleSlot.value!.roleId, patch)"
          @toggle-entry="() => graph.toggleEntryPoint(graph.selectedRoleSlot.value!.roleId)"
          @close="graph.clearSelection"
          @select-edge="graph.selectEdge"
          @open-editor="openRoleEditor"
          @remove-role="id => { graph.removeRole(id); graph.clearSelection() }"
        />
        <AgencyDetailPanel
          v-else
          :agency="selectedAgency"
          @delete="onDeleteAgency"
          @update="onUpdateAgency"
        />
      </aside>
    </div>

    <!-- New agency modal -->
    <NewAgencyModal
      v-if="showCreateModal"
      :all-roles="roles"
      @save="onCreateAgency"
      @cancel="showCreateModal = false"
    />
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Check } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { useAgenciesQuery } from '@/composables/useAgenciesQuery'
import { useRolesQuery } from '@/composables/useRolesQuery'
import { useRuntimeUnion } from '@/composables/useRuntimeUnion'
import { projectOfFile } from '@/lib/projectOfFile'
import { queryKeys } from '@/lib/queryKeys'
import { runtimeOf, type ProjectScope } from '@shared/runtime-identity'
import { usePageScope } from '@/composables/usePageScope'
import { useFlowGraph } from '@/components/graph/useFlowGraph'
import FlowCanvas from '@/components/graph/FlowCanvas.vue'
import AgencyList from '@/components/agencies/AgencyList.vue'
import AgencyDetailPanel from '@/components/agencies/AgencyDetailPanel.vue'
import RoleInAgencyPanel from '@/components/agencies/RoleInAgencyPanel.vue'
import ConnectionPanel from '@/components/agencies/ConnectionPanel.vue'
import NewAgencyModal from '@/components/agencies/NewAgencyModal.vue'
import AddRolePanel from '@/components/agencies/AddRolePanel.vue'
import ScopeBar from '@/components/ScopeBar.vue'
import { type Agency, type AgencyDraft, type AgencyScope } from '@shared/ipc-contract'

const { scope, options, label, color, setScope, pickAndAdd, isAll, isProject, listScope, writeScope } =
  usePageScope('agencies', { includeGlobal: true })
// Roles offered in the editor come from the place the open agency is in.
const editorScope = computed<ProjectScope>(() => (selectedAgency.value ? projectOfFile(selectedAgency.value) : writeScope.value))

const {
  agencies: scopedAgencies,
  isLoading: scopedLoading,
  saveAgency: saveAgencyMutation,
  removeAgency: removeAgencyMutation,
} = useAgenciesQuery(listScope)
const selectedAgencyPath = ref<string | null>(null)

const { items: allAgencies, isLoading: allLoading, invalidate: invalidateAllScope } = useRuntimeUnion<Agency>({
  enabled: isAll,
  includeGlobal: true,
  key: queryKeys.agencies.union,
  load: (target) => window.agentkeeper.agencies.list(target),
  id: (agency) => agency.path,
})

const agencies = computed<Agency[]>(() => (isAll.value
  ? [...allAgencies.value].sort((a, b) => a.name.localeCompare(b.name))
  : scopedAgencies.value))
const isLoading = computed(() => (isAll.value ? allLoading.value : scopedLoading.value))

const showAddRolePanel = ref(false)
const savedFlash = ref(false)
let savedFlashTimer: ReturnType<typeof setTimeout> | null = null

function flashSaved() {
  savedFlash.value = true
  if (savedFlashTimer) clearTimeout(savedFlashTimer)
  savedFlashTimer = setTimeout(() => { savedFlash.value = false }, 2000)
}

const selectedAgency = computed<Agency | null>(() => agencies.value.find(a => a.path === selectedAgencyPath.value) ?? null)
const { roles } = useRolesQuery(editorScope)

async function saveHelper(draft: Agency) {
  const scope = draft.scope
  const { scope: _s, path: agencyFilePath, ...agencyDraft } = draft
  // A new scope moves the file: to the project the page shows, or out of it.
  const movesToProject = scope === 'project' && agencies.value.find((agency) => agency.path === agencyFilePath)?.scope === 'global'
  const target = movesToProject ? writeScope.value : projectOfFile({ scope, path: agencyFilePath })
  // Deep-unwrap reactive proxies — contextBridge structured-clone fails on
  // Vue proxy arrays (roles, entryPoints) that survive a top-level spread.
  const plainDraft = JSON.parse(JSON.stringify(agencyDraft)) as typeof agencyDraft
  const saved = await saveAgencyMutation({ scope, path: target, draft: plainDraft })
  void invalidateAllScope()
  flashSaved()
  return saved
}

async function deleteHelper() {
  if (!selectedAgency.value) return
  const { scope, path: agencyFilePath, id } = selectedAgency.value
  await removeAgencyMutation({
    scope,
    path: projectOfFile({ scope, path: agencyFilePath }),
    id,
  })
  void invalidateAllScope()
  selectedAgencyPath.value = null
}

const graph = useFlowGraph(selectedAgency, async (draft) => { await saveHelper(draft) }, deleteHelper, roles)

const router = useRouter()

function openRoleEditor(roleId: string) {
  router.push({ path: '/roles', query: { select: roleId } })
}

function selectAgency(path: string) {
  selectedAgencyPath.value = path
  graph.clearSelection()
}

const showCreateModal = ref(false)

function beginCreate() {
  showCreateModal.value = true
}

async function onCreateAgency(draft: AgencyDraft) {
  // Write target derives from the page context: Global/All → global (no
  // project to write to), a scoped project → that project.
  const scope: AgencyScope = isProject.value ? 'project' : 'global'
  const saved = await saveAgencyMutation({ scope, path: writeScope.value, draft })
  void invalidateAllScope()
  showCreateModal.value = false
  // Select the newly created agency
  selectedAgencyPath.value = saved.path
}

async function onDeleteAgency() {
  await graph.deleteAgency()
}

async function onUpdateAgency(draft: Agency) {
  const current = selectedAgency.value
  const idChanged = current && draft.id !== current.id
  const scopeChanged = current && draft.scope !== current.scope

  // Write new file first; only delete the old one once the write succeeds.
  const saved = await saveHelper(draft)

  if (current && (idChanged || scopeChanged)) {
    await removeAgencyMutation({
      scope: current.scope,
      path: projectOfFile(current),
      id: current.id,
    })
    void invalidateAllScope()
  }

  selectedAgencyPath.value = saved.path
}

watch(scope, () => {
  selectedAgencyPath.value = null
  showAddRolePanel.value = false
  graph.clearSelection()
})

watch(
  () => selectedAgencyPath.value,
  () => { showAddRolePanel.value = false },
)
</script>
