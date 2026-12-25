<script setup lang="ts">
import DevicePairing from '@/components/remote/DevicePairing.vue'
import EndpointSettings from '@/components/remote/EndpointSettings.vue'
import TokenForm from '@/components/remote/TokenForm.vue'
import type { RuntimeId } from '@shared/runtime-identity'
import { t } from '@/i18n'

defineProps<{ runtimeId: RuntimeId }>()
</script>

<template>
  <div class="space-y-4">
    <EndpointSettings :runtime-id="runtimeId" client="mobile" :enable-label="t('settings.remote.enableMobile')" />
    <details class="group">
      <summary class="cursor-pointer text-sm font-medium">{{ t('settings.remote.pairPhone') }}</summary>
      <TokenForm class="mt-3" :runtime-id="runtimeId" client="mobile" :submit-label="t('settings.remote.showPairingCode')" :default-name="t('settings.remote.defaultPhoneName')" />
    </details>
    <details>
      <summary class="cursor-pointer text-sm font-medium">{{ t('settings.remote.pairDevice') }}</summary>
      <DevicePairing :runtime-id="runtimeId" class="mt-3" />
    </details>
  </div>
</template>
