import type { InjectionKey } from 'vue'

/** Set below a link, where a second link would compete for the click. */
export const INSIDE_LINK: InjectionKey<boolean> = Symbol('inside link')
