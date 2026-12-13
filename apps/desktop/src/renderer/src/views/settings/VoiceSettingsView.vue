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
import { formatters, t } from '@/i18n'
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
  { title: t('settings.voice.input'), key: 'sttEngineId' as const, list: input.value, id: v.value?.sttEngineId ?? '' },
  { title: t('settings.voice.output'), key: 'ttsEngineId' as const, list: output.value, id: v.value?.ttsEngineId ?? '' },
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
    toast.success(t('settings.voice.saved'))
  } catch (error) {
    toast.error(t('settings.voice.saveFailed'), { description: error instanceof Error ? error.message : String(error) })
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
const toggles = ['autoSendTranscripts', 'backgroundConversation', 'autoReadReplies'] as const
const engineKinds = ['os', 'self-hosted', 'cloud'] as const
</script>
<template>
  <SettingsPage
    :title="t('settings.sections.voice')"
    :description="t('settings.voice.description')"
  >
    <div v-if="v" class="space-y-6 text-sm">
      <section v-for="s in sections" :key="s.key" class="space-y-3 rounded-lg border p-5">
        <h2 class="font-semibold">{{ s.title }}</h2>
        <label
          >{{ t('settings.voice.engine') }}<select
            :value="s.id"
            @change="save({ [s.key]: ($event.target as HTMLSelectElement).value })"
          >
            <optgroup v-for="kind in engineKinds" :key="kind" :label="t(`settings.voice.kind.${kind}`)">
              <option v-for="e in s.list?.filter((e) => e.kind === kind)" :key="e.id" :value="e.id">
                {{ e.label }}
              </option>
            </optgroup>
          </select></label
        >
        <template v-for="e in s.list?.filter((e) => e.id === s.id)" :key="e.id">
          <small v-if="e.disclosure" class="block text-muted-foreground">{{ e.disclosure }}</small>
          <label v-for="k in e.configFields" :key="k"
            >{{ t(`settings.voice.field.${k}`) }}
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
              <option value="">{{ t('settings.voice.default') }}</option>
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
              >{{ e.capabilities.needsEndpoint ? t('settings.voice.apiKeyOptional') : t('settings.voice.apiKey')
              }}<input
                type="password"
                autocomplete="off"
                :placeholder="t('settings.voice.keychainPlaceholder')"
                @change="store(e.id, $event)" /></label
            ><button @click="attempt(() => api.clearEngineSecret(e.id))">{{ t('settings.voice.clearKey') }}</button>
          </div>
          <button
            @click="
              attempt(async () => {
                const result = await api.testEngine(e.id)
                toast(result.reason || t('settings.voice.configured'))
              })
            "
          >
            {{ t('settings.voice.checkConfiguration') }}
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
            {{ m.installed ? t('settings.voice.deleteModel', { model: m.label }) : t('settings.voice.downloadModel', { model: m.label }) }}
            {{ !m.installed && progress ? formatters.percent(progress / 100) : '' }}
          </button>
          <label
            >{{ t('settings.voice.microphone') }}<select
              :value="v.inputDeviceId || ''"
              @change="save({ inputDeviceId: ($event.target as HTMLSelectElement).value || null })"
            >
              <option value="">{{ t('settings.voice.systemDefault') }}</option>
              <option v-for="d in devices" :key="d.deviceId" :value="d.deviceId">
                {{ d.label || t('settings.voice.microphone') }}
              </option>
            </select></label
          >
          <label
            >{{ t('settings.voice.holdToTalk') }}<select
              :value="v.pushToTalkShortcut"
              @change="save({ pushToTalkShortcut: ($event.target as HTMLSelectElement).value })"
            >
              <!-- i18n-ignore: accelerator -->
              <option>Alt+Space</option>
              <!-- i18n-ignore: accelerator -->
              <option>Control+Space</option>
            </select></label
          >
          <button :disabled="mic.state.value === 'transcribing'" @click="mic.toggle">
            {{
              mic.state.value === 'idle'
                ? t('settings.voice.testRecording')
                : mic.state.value === 'listening'
                  ? t('settings.voice.stopRecording')
                  : t(`sessions.composer.micState.${mic.state.value}`)
            }}
          </button>
          {{ sample }}
        </template>
        <button v-else @click="player.speak([t('settings.voice.previewPhrase')])">{{ t('settings.voice.previewVoice') }}</button>
      </section>
      <h2 class="font-semibold">{{ t('settings.voice.conversation') }}</h2>
      <label v-for="key in toggles" :key="key"
        ><span
          >{{ t(`settings.voice.toggles.${key}.title`) }}<small class="block text-muted-foreground">{{ t(`settings.voice.toggles.${key}.hint`) }}</small></span
        ><input type="checkbox" :checked="v[key]" @change="save({ [key]: !v[key] })"
      /></label>
    </div>
    <template #footer>
      <footer class="flex shrink-0 items-center justify-end gap-2 border-t bg-background px-4 py-3 sm:px-6">
        <Button variant="ghost" size="sm" :disabled="!isDirty || saving" @click="discard">{{ t('settings.common.discard') }}</Button>
        <Button size="sm" :disabled="!isDirty || saving" @click="persist">{{ saving ? t('settings.common.saving') : t('settings.common.save') }}</Button>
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
