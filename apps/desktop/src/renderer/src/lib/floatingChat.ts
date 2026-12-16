export interface ChatPlacement {
  side: 'left' | 'right'
  /** The edge it rests on. The other one is free to resize. */
  edge: 'top' | 'bottom'
  /** Share of the space's height, so a full-height chat stays full in another window size. */
  height: number
}

/** Pixels. The gap and the minimum height are repeated in FloatingChat.vue's CSS. */
export const FLOATING_CHAT = { gap: 12, minHeight: 320, snap: 96, slop: 4 } as const

interface Point { x: number; y: number }
interface Size { width: number; height: number }

function clampHeight(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0.1, value)) : 0.65
}

export function parsePlacement(json: string | null): ChatPlacement {
  let raw: Partial<Record<keyof ChatPlacement, unknown>> | null = null
  try { raw = JSON.parse(json ?? 'null') } catch { /* Falls back to the defaults. */ }
  return {
    side: raw?.side === 'left' ? 'left' : 'right',
    edge: raw?.edge === 'top' ? 'top' : 'bottom',
    height: clampHeight(raw?.height),
  }
}

/** The share for a height in pixels, within what the space allows. */
export function heightShare(height: number, space: number): number {
  const most = space - 2 * FLOATING_CHAT.gap
  if (most <= 0) return 1
  return Math.min(most, Math.max(Math.min(FLOATING_CHAT.minHeight, most), height)) / most
}

/** A press becomes a drag once it has moved further than a click does. */
export function isDrag(from: Point, to: Point): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) > FLOATING_CHAT.slop
}

function crosses(moved: number, room: number): boolean {
  // Where there is little room, half of it is enough; where there is none, nothing changes.
  return room > 0 && moved > Math.min(FLOATING_CHAT.snap, room / 2)
}

/** Where a chat of this size comes to rest when it is dropped. */
export function snapChat({ start, from, to, size, space }: {
  start: Pick<ChatPlacement, 'side' | 'edge'>
  from: Point
  to: Point
  size: Size
  space: Size
}): Pick<ChatPlacement, 'side' | 'edge'> {
  const x = (to.x - from.x) * (start.side === 'left' ? 1 : -1)
  const y = (to.y - from.y) * (start.edge === 'top' ? 1 : -1)
  return {
    side: crosses(x, space.width - size.width - 2 * FLOATING_CHAT.gap) ? (start.side === 'left' ? 'right' : 'left') : start.side,
    edge: crosses(y, space.height - size.height - 2 * FLOATING_CHAT.gap) ? (start.edge === 'top' ? 'bottom' : 'top') : start.edge,
  }
}
