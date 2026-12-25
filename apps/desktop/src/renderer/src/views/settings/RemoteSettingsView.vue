<script setup lang="ts">
import SettingsPage from '@/components/settings/SettingsPage.vue'
import MobileSettingsPanel from '@/components/MobileSettingsPanel.vue'
import AuditLog from '@/components/remote/AuditLog.vue'
import DeviceList from '@/components/remote/DeviceList.vue'
import EndpointSettings from '@/components/remote/EndpointSettings.vue'
import TokenForm from '@/components/remote/TokenForm.vue'
import TokenList from '@/components/remote/TokenList.vue'
import { t } from '@/i18n'
</script>

<template>
  <SettingsPage :title="t('settings.sections.remote')" :description="t('settings.pages.remoteDescription')">
    <section class="space-y-4">
      <div>
        <h2 class="text-sm font-semibold" :data-setting-key="'settings.remote.mcpTitle'">{{ t('settings.remote.mcpTitle') }}</h2>
        <p class="text-xs text-muted-foreground">{{ t('settings.remote.mcpDescription') }}</p>
      </div>
      <EndpointSettings client="mcp" :enable-label="t('settings.remote.enableMcp')" />
      <details>
        <summary class="cursor-pointer text-sm font-medium">{{ t('settings.remote.connectAgent') }}</summary>
        <TokenForm class="mt-3" client="mcp" :submit-label="t('settings.remote.createToken')" :default-name="t('settings.remote.defaultAgentName')" />
      </details>
    </section>

    <section class="space-y-4 border-t border-border pt-6">
      <div>
        <h2 class="text-sm font-semibold" :data-setting-key="'settings.remote.mobileTitle'">{{ t('settings.remote.mobileTitle') }}</h2>
        <p class="text-xs text-muted-foreground">{{ t('settings.remote.mobileDescription') }}</p>
      </div>
      <MobileSettingsPanel />
    </section>

    <section class="space-y-3 border-t border-border pt-6">
      <h2 class="text-sm font-semibold" :data-setting-key="'settings.remote.devicesTitle'">{{ t('settings.remote.devicesTitle') }}</h2>
      <DeviceList />
    </section>

    <section class="space-y-3 border-t border-border pt-6">
      <h2 class="text-sm font-semibold" :data-setting-key="'settings.remote.tokensTitle'">{{ t('settings.remote.tokensTitle') }}</h2>
      <TokenList />
    </section>

    <section class="space-y-3 border-t border-border pt-6">
      <div>
        <h2 class="text-sm font-semibold" :data-setting-key="'settings.remote.activityTitle'">{{ t('settings.remote.activityTitle') }}</h2>
        <p class="text-xs text-muted-foreground">{{ t('settings.remote.activityDescription') }}</p>
      </div>
      <AuditLog />
    </section>
  </SettingsPage>
</template>
