import { describe, expect, it, vi } from 'vitest'
import { runCanvasImageGeneration, runCanvasVideoGeneration } from './canvasGeneration'
import type { ProviderAdapter, ProviderTask } from './providers'
import type { RunningHubSettings } from './providers/runninghub'

const settings: RunningHubSettings = {
  apiKey: 'test-key',
  instanceType: 'default',
  workflow: {
    id: 'text-image',
    name: '文生图',
    capability: 'text-to-image',
    workflowId: '123',
    promptNode: { nodeId: '6', fieldName: 'text' },
    enabled: true,
  },
}

function makeAdapter(tasks: ProviderTask[]) {
  const [submitted, ...queries] = tasks
  return {
    id: 'runninghub',
    name: 'RunningHub',
    execution: 'async',
    capabilities: ['text-to-image', 'image-to-video'],
    isConfigured: () => true,
    submitTask: vi.fn(async () => submitted),
    queryTask: vi.fn(async () => queries.shift() ?? tasks.at(-1)!),
    normalizeError: (error: unknown) => error instanceof Error ? error : new Error('failed'),
  } satisfies ProviderAdapter<RunningHubSettings>
}

describe('canvas image generation', () => {
  it('returns a synchronous image provider result without polling', async () => {
    const adapter = {
      id: 'gemini',
      name: 'NanoBanana',
      execution: 'sync',
      capabilities: ['text-to-image'],
      isConfigured: () => true,
      submitTask: vi.fn(async () => ({
        status: 'SUCCESS' as const,
        outputs: [{ type: 'image' as const, url: 'data:image/png;base64,result' }],
      })),
      normalizeError: (error: unknown) => error instanceof Error ? error : new Error('failed'),
    } satisfies ProviderAdapter<{ apiKey: string }>

    await expect(runCanvasImageGeneration({
      adapter,
      settings: { apiKey: 'test-key' },
      prompt: '夏日饮品海报',
    })).resolves.toEqual({ url: 'data:image/png;base64,result', taskId: undefined, mimeType: undefined })
  })

  it('submits, polls and returns the generated image', async () => {
    const adapter = makeAdapter([
      { taskId: 'task-1', status: 'RUNNING', outputs: [] },
      { taskId: 'task-1', status: 'SUCCESS', outputs: [{ type: 'image', url: 'https://example.com/result.png' }] },
    ])
    const statuses: string[] = []

    await expect(runCanvasImageGeneration({
      adapter,
      settings,
      prompt: '  夏日饮品海报  ',
      wait: async () => undefined,
      onStatus: (status) => statuses.push(status),
    })).resolves.toEqual({ taskId: 'task-1', url: 'https://example.com/result.png' })
    expect(adapter.submitTask).toHaveBeenCalledWith(settings, {
      prompt: '夏日饮品海报',
      capability: 'text-to-image',
    })
    expect(statuses).toEqual(['RUNNING', 'SUCCESS'])
  })

  it('surfaces provider failures without returning a fake result', async () => {
    const adapter = makeAdapter([
      { taskId: 'task-2', status: 'FAILED', outputs: [], errorMessage: '额度不足' },
    ])
    await expect(runCanvasImageGeneration({ adapter, settings, prompt: '测试' })).rejects.toThrow('额度不足')
  })

  it('submits image media and returns the generated video', async () => {
    const adapter = makeAdapter([
      { taskId: 'task-video', status: 'SUCCESS', outputs: [{ type: 'video', url: 'https://example.com/result.mp4' }] },
    ])
    const videoSettings: RunningHubSettings = {
      ...settings,
      workflow: { ...settings.workflow!, capability: 'image-to-video', imageNode: { nodeId: '8', fieldName: 'image' } },
    }
    const media = [{ kind: 'url' as const, url: 'openapi/input.png' }]
    await expect(runCanvasVideoGeneration({
      adapter,
      settings: videoSettings,
      prompt: '镜头缓慢推进',
      media,
    })).resolves.toEqual({ taskId: 'task-video', url: 'https://example.com/result.mp4' })
    expect(adapter.submitTask).toHaveBeenCalledWith(videoSettings, {
      prompt: '镜头缓慢推进',
      capability: 'image-to-video',
      media,
    })
  })

  it('submits image-to-image with the selected provider capability and media', async () => {
    const adapter = makeAdapter([
      { taskId: 'task-edit', status: 'SUCCESS', outputs: [{ type: 'image', url: 'https://example.com/edited.png' }] },
    ])
    const imageSettings: RunningHubSettings = {
      ...settings,
      workflow: { ...settings.workflow!, capability: 'image-to-image', imageNode: { nodeId: '8', fieldName: 'image' } },
    }
    const media = [{ kind: 'url' as const, url: 'https://example.com/input.png' }]

    await expect(runCanvasImageGeneration({
      adapter,
      settings: imageSettings,
      capability: 'image-to-image',
      prompt: '保留构图，改成夜景',
      media,
    })).resolves.toEqual({ taskId: 'task-edit', url: 'https://example.com/edited.png' })
    expect(adapter.submitTask).toHaveBeenCalledWith(imageSettings, {
      prompt: '保留构图，改成夜景',
      capability: 'image-to-image',
      media,
    })
  })
})
