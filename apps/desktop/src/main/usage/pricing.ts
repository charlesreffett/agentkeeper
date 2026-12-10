import type { ModelPricing } from '../pricing'

export function usagePricingFrom(prices: Record<string, ModelPricing>, modelId: string): ModelPricing | null {
  const n = modelId.replace(/^[a-z0-9-]+\//, '').toLowerCase().replace(/-\d{8}$/, '')
  if (prices[n]) return prices[n]!
  let best: string | null = null
  for (const key of Object.keys(prices)) {
    if (n.startsWith(`${key}-`) && (!best || key.length > best.length)) best = key
  }
  return best ? prices[best]! : null
}

