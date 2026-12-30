import { beforeEach, describe, expect, it, vi } from 'vitest'

const { adapter, send, settings } = vi.hoisted(() => ({
  send: vi.fn(),
  settings: { customModels: {} as Record<string, string[]> },
  adapter: {
    id: 'test',
    capabilities: { customModels: false },
    getSupportedModels: vi.fn(),
  },
}))

vi.mock('electron', () => ({
  webContents: { getAllWebContents: () => [{ isDestroyed: () => false, send }] },
}))
vi.mock('./harness', () => ({ getHarness: () => adapter }))
vi.mock('./settings', () => ({ settingsStore: { get: () => settings } }))

import { cachedHarnessModels, effortForModel, getAvailableModels, historyBudget, refreshAvailableModels, resetModelSnapshotsForTest } from './models'

describe('model snapshots', () => {
  beforeEach(() => {
    resetModelSnapshotsForTest()
    adapter.getSupportedModels.mockReset()
    adapter.capabilities.customModels = false
    send.mockReset()
  })

  it('reads peer capabilities without starting a provider or refreshing its models', async () => {
    expect(cachedHarnessModels()).toEqual([])
    expect(adapter.getSupportedModels).not.toHaveBeenCalled()
    adapter.getSupportedModels.mockResolvedValue([{ value: 'example' }])
    await getAvailableModels('test')
    expect(cachedHarnessModels()).toEqual([{ id: 'test', models: ['example'] }])
    expect(adapter.getSupportedModels).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent discovery', async () => {
    adapter.getSupportedModels.mockResolvedValue([{ value: 'one', label: 'One' }])
    const [a, b] = await Promise.all([refreshAvailableModels('test'), refreshAvailableModels('test')])
    expect(adapter.getSupportedModels).toHaveBeenCalledTimes(1)
    expect(a.models).toEqual(b.models)
  })

  it('retains the last successful catalog after a refresh error', async () => {
    adapter.getSupportedModels.mockResolvedValueOnce([{ value: 'one', label: 'One' }])
    await getAvailableModels('test')
    adapter.getSupportedModels.mockRejectedValueOnce(new Error('offline'))

    const result = await refreshAvailableModels('test')

    expect(result.status).toBe('error')
    expect(result.error).toBe('offline')
    expect(result.models).toEqual([{ value: 'one', label: 'One' }])
  })

  it('returns successful cached data without rediscovery', async () => {
    adapter.getSupportedModels.mockResolvedValue([{ value: 'one', label: 'One' }])
    await getAvailableModels('test')
    const cached = await getAvailableModels('test')
    expect(cached.status).toBe('cached')
    expect(adapter.getSupportedModels).toHaveBeenCalledTimes(1)
  })

  it('normalizes and deduplicates configured custom models', async () => {
    adapter.capabilities.customModels = true
    settings.customModels.test = [' vendor/model ', 'vendor/model', 'bad model']
    adapter.getSupportedModels.mockResolvedValue([])
    const result = await getAvailableModels('test')
    expect(result.models).toEqual([{
      value: 'vendor/model', label: 'vendor/model', resolvedModel: 'vendor/model', isCustom: true,
    }])
    delete settings.customModels.test
  })
})

describe('effortForModel', () => {
  beforeEach(() => {
    resetModelSnapshotsForTest()
    adapter.getSupportedModels.mockReset()
    adapter.getSupportedModels.mockResolvedValue([
      { value: 'big', label: 'Big', isDefault: true, effortLevels: ['low', 'ultra'], defaultEffort: 'low' },
      { value: 'plain', label: 'Plain' },
      { value: 'nodefault', label: 'No default', effortLevels: ['minimal', 'high'] },
    ])
  })

  it('keeps a level the model reports', async () => {
    expect(await effortForModel('test', 'big', 'ultra')).toBe('ultra')
  })

  it('swaps an unreported level for the model default, resolving the default model', async () => {
    expect(await effortForModel('test', 'big', 'medium')).toBe('low')
    expect(await effortForModel('test', 'default', 'medium')).toBe('low')
    expect(await effortForModel('test', undefined, 'medium')).toBe('low')
  })

  it('drops effort for models that take none, or whose default is unknown', async () => {
    expect(await effortForModel('test', 'plain', 'high')).toBeUndefined()
    expect(await effortForModel('test', 'nodefault', 'medium')).toBeUndefined()
  })

  it('passes through for models the harness does not list', async () => {
    expect(await effortForModel('test', 'custom-model', 'medium')).toBe('medium')
  })
})

describe('historyBudget', () => {
  it('scales with the reported window between a floor and a ceiling', async () => {
    resetModelSnapshotsForTest()
    adapter.getSupportedModels.mockReset()
    adapter.getSupportedModels.mockResolvedValue([
      { value: 'default', label: 'Default', resolvedModel: 'mid-1', isDefault: true, contextWindow: 200_000 },
      { value: 'tiny', label: 'Tiny', contextWindow: 8_000 },
      { value: 'small', label: 'Small', contextWindow: 32_000 },
      { value: 'huge', label: 'Huge', contextWindow: 1_000_000 },
      { value: 'silent', label: 'Silent' },
    ])
    const budgets = await Promise.all(['default', undefined, 'mid-1', 'tiny', 'small', 'huge', 'silent', 'unlisted']
      .map(model => historyBudget('test', model)))
    expect(budgets).toEqual([60_000, 60_000, 60_000, 12_000, 16_000, 80_000, 40_000, 40_000])
  })
})
