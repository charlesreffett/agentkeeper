import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { NewReviewNote, ReviewNote } from '@shared/diffs'
export function useReviewNotes(session: MaybeRefOrGetter<string>) {
  const client = useQueryClient()
  const key = computed(() => queryKeys.reviewNotes.list(toValue(session)))
  const refresh = () => client.invalidateQueries({ queryKey: key.value })
  const notes = useQuery({ queryKey: key, enabled: computed(() => !!toValue(session)), queryFn: () => window.agentkeeper.reviewNotes.list(toValue(session)) })
  const add = useMutation({ mutationFn: (note: NewReviewNote) => window.agentkeeper.reviewNotes.add(JSON.parse(JSON.stringify(note))), onSuccess: refresh })
  const setStatus = useMutation({ mutationFn: ({ id, status }: { id: string; status: ReviewNote['status'] }) => window.agentkeeper.reviewNotes.status(toValue(session), id, status), onSuccess: refresh })
  const compose = useMutation({ mutationFn: (ids: string[]) => window.agentkeeper.reviewNotes.compose(toValue(session), ids) })
  return { notes, add, setStatus, compose }
}
