<script setup lang="ts">
import { LocateFixed, Pause, Play, ScrollText, Square } from '@/components/icons/app-icons'
import { Button } from '@/components/ui/button'
import { HintTooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { player, reader, readerView } from '@/voice/player'
import { t } from '@/i18n'
</script>

<template>
  <div
    v-if="reader.status !== 'idle' && reader.track"
    role="group"
    :aria-label="t('sessions.reader.label')"
    class="flex items-center gap-0.5 rounded-md border px-1 text-xs text-muted-foreground"
    style="-webkit-app-region: no-drag"
  >
    <span class="px-1 tabular-nums" aria-live="polite">
      {{ t('sessions.reader.progress', { current: reader.index + 1, total: reader.track.chunks.length }) }}
    </span>
    <HintTooltip :label="reader.status === 'paused' ? t('sessions.reader.resume') : t('sessions.reader.pause')" side="bottom">
      <Button
        variant="ghost"
        size="icon"
        class="h-6 w-6"
        :aria-label="reader.status === 'paused' ? t('sessions.reader.resume') : t('sessions.reader.pause')"
        @click="reader.status === 'paused' ? player.resume() : player.pause()"
      >
        <Play v-if="reader.status === 'paused'" class="size-3.5" />
        <Pause v-else class="size-3.5" />
      </Button>
    </HintTooltip>
    <HintTooltip :label="t('sessions.reader.stop')" side="bottom">
      <Button variant="ghost" size="icon" class="h-6 w-6" :aria-label="t('sessions.reader.stop')" @click="player.stop()">
        <Square class="size-3.5" />
      </Button>
    </HintTooltip>
    <template v-if="reader.track.source">
      <HintTooltip :label="t('sessions.reader.follow')" side="bottom">
        <Button
          variant="ghost"
          size="icon"
          :class="cn('h-6 w-6', readerView.follow && 'bg-accent text-accent-foreground')"
          :aria-label="t('sessions.reader.follow')"
          :aria-pressed="readerView.follow"
          @click="readerView.follow = !readerView.follow; readerView.synced = true"
        >
          <ScrollText class="size-3.5" />
        </Button>
      </HintTooltip>
      <Button
        v-if="readerView.follow && !readerView.synced"
        variant="ghost"
        size="sm"
        class="h-6 gap-1 px-1.5 text-xs"
        @click="readerView.synced = true"
      >
        <LocateFixed class="size-3.5" />{{ t('sessions.reader.resync') }}
      </Button>
    </template>
  </div>
</template>
