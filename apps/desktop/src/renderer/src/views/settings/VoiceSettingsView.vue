<script setup lang="ts">
import { player, systemVoices } from '@/voice/player'
import { computed, ref, onUnmounted, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Button } from '@/components/ui/button'
import SettingsPage from '@/components/settings/SettingsPage.vue'
import { useSettingsQuery } from '@/composables/useSettingsQuery'
import { useSettingsLeavePrompt } from '@/composables/useSettingsLeavePrompt'
import { useVoiceEngines } from '@/composables/useVoiceEngines'
import { useDictation } from '@/composables/useDictation'
import type { VoiceSettings, EngineConfig, Model, Voice } from '@shared/voice'
const { settings, saveSettings } = useSettingsQuery()
const v = ref<VoiceSettings | null>(null)
const baseline = ref<VoiceSettings | null>(null)
const saving = ref(false)
watch(settings, (value) => {
  if (!value || v.value) return
  const voice = JSON.parse(JSON.stringify(value.voice)) as VoiceSettings
  v.value = voice
  baseline.value = JSON.parse(JSON.stringify(voice)) as VoiceSettings
}, { immediate: true })
const isDirty = computed(() => JSON.stringify(v.value) !== JSON.stringify(baseline.value))
const input = useVoiceEngines('stt'),
  output = useVoiceEngines('tts')
const api = window.agentkeeper.voice
const devices = ref<MediaDeviceInfo[]>([]),
  models = ref<Model[]>([]),
  voices = ref<Voice[]>([])
const progress = ref(0),
  sample = ref('')
function stopPreview() {
  mic.cancel()
  player.stop()
}
window.addEventListener('blur', stopPreview)
onUnmounted(() => window.removeEventListener('blur', stopPreview))
onUnmounted(api.onModelProgress((p) => (progress.value = p)))
async function refreshDevices() {
  devices.value = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput')
}
void refreshDevices()
const mic = useDictation((t) => {
  sample.value = t
  void refreshDevices()
})
watch(() => v.value?.sttEngineId, () => mic.cancel())
watch(() => v.value?.ttsEngineId, () => player.stop())
const sections = computed(() => [
  { title: 'Input', key: 'sttEngineId' as const, list: input.value, id: v.value?.sttEngineId ?? '' },
  { title: 'Output', key: 'ttsEngineId' as const, list: output.value, id: v.value?.ttsEngineId ?? '' },
])
function save(change: Partial<VoiceSettings>) {
  v.value = { ...v.value!, ...change }
}
async function persist() {
  if (!v.value || !isDirty.value) return
  saving.value = true
  try {
    // Electron IPC cannot serialize Vue's reactive proxies, including nested engine configs.
    const updated = await saveSettings({ voice: JSON.parse(JSON.stringify(v.value)) as VoiceSettings })
    v.value = structuredClone(updated.voice)
    baseline.value = structuredClone(updated.voice)
    toast.success('Voice settings saved')
  } catch (error) {
    toast.error('Could not save voice settings', { description: error instanceof Error ? error.message : String(error) })
  } finally {
    saving.value = false
  }
}
function discard() {
  if (baseline.value) v.value = JSON.parse(JSON.stringify(baseline.value)) as VoiceSettings
}
useSettingsLeavePrompt(isDirty, persist)
function field(id: string, key: keyof EngineConfig, value: string) {
  return save({
    engines: {
      ...v.value!.engines,
      [id]: { ...v.value!.engines[id], [key]: key === 'rate' ? Number(value) : value },
    },
  })
}
async function attempt(fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (e) {
    toast.error(String(e))
  }
}
async function refresh() {
  if (!v.value) return
  const { sttEngineId, ttsEngineId } = v.value
  const current = v.value
  const result = await api.listModels(sttEngineId)
  if (v.value !== current) return
  models.value = result
  voices.value = []
  if (output.value?.find((e) => e.id === ttsEngineId)?.runsIn === 'renderer') {
    voices.value = systemVoices()
    return
  }
  if (output.value?.length) {
    const options = await api.listVoices(ttsEngineId)
    if (v.value === current) voices.value = options
  }
}
watch([v, output], () => attempt(refresh), { immediate: true })
async function store(id: string, event: Event) {
  const el = event.target as HTMLInputElement
  const key = el.value
  el.value = ''
  if (key) await attempt(() => api.setEngineSecret(id, key).then(refresh))
}
function reload() {
  void attempt(refresh)
}
speechSynthesis.addEventListener('voiceschanged', reload)
onUnmounted(() => {
  speechSynthesis.removeEventListener('voiceschanged', reload)
  player.stop()
})
const toggles = [
  ['autoSendTranscripts', 'Send transcripts automatically', 'Skip review in conversation mode.'],
  [
    'backgroundConversation',
    'Keep conversation running in background',
    'Keep the microphone active while this window is in the background.',
  ],
  ['autoReadReplies', 'Read replies automatically', 'Speak new replies in the focused session.'],
] as const
</script>
<template>
  <SettingsPage
    title="Voice"
    description="Choose where speech is processed. Cloud and remote engines receive your audio or reply text."
  >
    <div v-if="v" class="space-y-6 text-sm">
      <section v-for="s in sections" :key="s.key" class="space-y-3 rounded-lg border p-5">
        <h2 class="font-semibold">{{ s.title }}</h2>
        <label v-if="s.key === 'sttEngineId'"
          ><input
            type="checkbox"
            :checked="v.dictationEnabled"
            @change="save({ dictationEnabled: !v.dictationEnabled })"
          />
          Enable dictation</label
        >
        <label
          >Engine<select
            :value="s.id"
            @change="save({ [s.key]: ($event.target as HTMLSelectElement).value })"
          >
            <optgroup v-for="kind in ['os', 'self-hosted', 'cloud']" :key="kind" :label="kind.toUpperCase()">
              <option v-for="e in s.list?.filter((e) => e.kind === kind)" :key="e.id" :value="e.id">
                {{ e.label }}
              </option>
            </optgroup>
          </select></label
        >
        <template v-for="e in s.list?.filter((e) => e.id === s.id)" :key="e.id">
          <small v-if="e.disclosure" class="block text-muted-foreground">{{ e.disclosure }}</small>
          <label v-for="k in e.configFields" :key="k"
            >{{ k }}
            <select
              v-if="k === 'model' && e.capabilities.needsModelDownload && models.length"
              :value="v.engines[e.id]?.model || models[0]?.id"
              @change="field(e.id, k, ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="m in models" :key="m.id" :value="m.id">{{ m.label }}</option>
            </select>
            <select
              v-else-if="k === 'voiceId' && voices.length"
              :value="v.engines[e.id]?.voiceId || ''"
              @change="field(e.id, k, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">Default</option>
              <option v-for="a in voices" :key="a.id" :value="a.id">{{ a.label }}</option>
            </select>
            <input
              v-else
              :type="k === 'rate' ? 'number' : 'text'"
              min="0.5"
              max="2"
              step="0.1"
              :value="v.engines[e.id]?.[k] ?? (k === 'rate' ? 1 : '')"
              @change="field(e.id, k, ($event.target as HTMLInputElement).value)"
            />
          </label>
          <div v-if="e.capabilities.needsApiKey || e.capabilities.needsEndpoint" class="flex gap-2">
            <label class="flex-1"
              >API key {{ e.capabilities.needsEndpoint ? '(optional)' : ''
              }}<input
                type="password"
                autocomplete="off"
                placeholder="Saved in keychain on change"
                @change="store(e.id, $event)" /></label
            ><button @click="attempt(() => api.clearEngineSecret(e.id))">Clear key</button>
          </div>
          <button
            @click="
              attempt(async () => {
                const result = await api.testEngine(e.id)
                toast(result.reason || 'Configured')
              })
            "
          >
            Check configuration
          </button>
        </template>
        <template v-if="s.key === 'sttEngineId'">
          <button
            v-for="m in models"
            :key="m.id"
            @click="
              attempt(async () => {
                progress = 0
                await (m.installed ? api.deleteModel : api.downloadModel)(s.id, m.id)
                await refresh()
              })
            "
          >
            {{ m.installed ? 'Delete' : 'Download' }} {{ m.label }}
            {{ !m.installed && progress ? progress + '%' : '' }}
          </button>
          <label
            >Microphone<select
              :value="v.inputDeviceId || ''"
              @change="save({ inputDeviceId: ($event.target as HTMLSelectElement).value || null })"
            >
              <option value="">System default</option>
              <option v-for="d in devices" :key="d.deviceId" :value="d.deviceId">
                {{ d.label || 'Microphone' }}
              </option>
            </select></label
          >
          <label
            >Hold to talk<select
              :value="v.pushToTalkShortcut"
              @change="save({ pushToTalkShortcut: ($event.target as HTMLSelectElement).value })"
            >
              <option>Alt+Space</option>
              <option>Control+Space</option>
            </select></label
          >
          <button :disabled="mic.state.value === 'transcribing'" @click="mic.toggle">
            {{
              mic.state.value === 'idle'
                ? 'Test recording'
                : mic.state.value === 'listening'
                  ? 'Stop recording'
                  : mic.state.value
            }}
          </button>
          {{ sample }}
        </template>
        <button v-else @click="player.speak(['This is how your replies will sound.'])">Preview voice</button>
      </section>
      <h2 class="font-semibold">Conversation</h2>
      <label v-for="[key, title, hint] in toggles" :key="key"
        ><span
          >{{ title }}<small class="block text-muted-foreground">{{ hint }}</small></span
        ><input type="checkbox" :checked="v[key]" @change="save({ [key]: !v[key] })"
      /></label>
    </div>
    <template #footer>
      <footer class="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-4 py-3 sm:px-6">
        <Button variant="ghost" size="sm" :disabled="!isDirty || saving" @click="discard">Discard</Button>
        <Button size="sm" :disabled="!isDirty || saving" @click="persist">{{ saving ? 'Saving…' : 'Save' }}</Button>
      </footer>
    </template>
  </SettingsPage>
</template>
<style scoped>
label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}
select,
input:not([type='checkbox']),
button {
  background: transparent;
  border: 1px solid hsl(var(--border));
  border-radius: 6px;
  padding: 6px 10px;
  max-width: 65%;
}
button:hover {
  background: hsl(var(--muted));
}
</style>
