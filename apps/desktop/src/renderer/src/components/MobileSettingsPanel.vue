<script setup lang="ts">
import EndpointSettings from '@/components/remote/EndpointSettings.vue'
import TokenForm from '@/components/remote/TokenForm.vue'
import { t } from '@/i18n'
</script>

<template>
  <div class="space-y-4">
    <EndpointSettings client="mobile" :enable-label="t('settings.remote.enableMobile')" />
    <details class="group">
      <summary class="cursor-pointer text-sm font-medium">{{ t('settings.remote.pairPhone') }}</summary>
      <TokenForm class="mt-3" client="mobile" :submit-label="t('settings.remote.showPairingCode')" :default-name="t('settings.remote.defaultPhoneName')" />
    </details>
  </div>
</template>
