import { useQuery } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { Direction } from '@shared/voice'
export function useVoiceEngines(direction: Direction) {
  return useQuery({
    queryKey: queryKeys.voice(direction),
    queryFn: () => window.agentkeeper.voice.listEngines(direction),
  }).data
}
