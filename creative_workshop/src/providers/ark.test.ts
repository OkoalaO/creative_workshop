import { afterEach, describe, expect, it, vi } from 'vitest'
import { arkAdapter, defaultArkSettings, normalizeArkTask } from './ark'

afterEach(() => vi.unstubAllGlobals())

describe('火山方舟视频 provider', () => {
  it('submits a text-to-video task with the configured model', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'task-1', status: 'queued' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const task = await arkAdapter.submitTask(
      { ...defaultArkSettings, apiKey: 'test-key' },
      { prompt: '小猫在窗边回头', capability: 'text-to-video' },
    )

    expect(task).toMatchObject({ taskId: 'task-1', status: 'QUEUED' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/contents/generations/tasks')
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: defaultArkSettings.modelId,
      ratio: '16:9',
      resolution: '720p',
    })
  })

  it('uses adaptive ratio when a first-frame image is supplied', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'task-2', status: 'queued' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await arkAdapter.submitTask(
      { ...defaultArkSettings, apiKey: 'test-key' },
      {
        prompt: '镜头缓慢推进',
        capability: 'image-to-video',
        media: [{ kind: 'url', url: 'data:image/png;base64,abc' }],
      },
    )

    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))
    expect(body.ratio).toBe('adaptive')
    expect(body.content[1]).toMatchObject({ type: 'image_url', role: 'first_frame' })
  })

  it('normalizes a completed video result', () => {
    expect(normalizeArkTask({ id: 'task-3', status: 'succeeded', content: { video_url: 'https://example.com/out.mp4' } })).toMatchObject({
      taskId: 'task-3',
      status: 'SUCCESS',
      outputs: [{ type: 'video', url: 'https://example.com/out.mp4' }],
    })
  })
})
