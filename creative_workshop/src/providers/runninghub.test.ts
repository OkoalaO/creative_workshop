import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildRunningHubUrl,
  buildWorkflowPayload,
  defaultRunningHubSettings,
  queryTask,
  submitWorkflowTask,
  uploadImage,
} from './runninghub'
import { normalizeRunningHubTask } from './runninghub-adapter'
import { builtInRunningHubWorkflows } from '../workflows/runninghub'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RunningHub provider', () => {
  it('maps prompt and reference image into the selected workflow nodes', () => {
    const workflow = builtInRunningHubWorkflows[1]
    const payload = buildWorkflowPayload(
      { ...defaultRunningHubSettings, workflow },
      '把裙子改成绿色',
      'https://example.com/input.png',
    )

    expect(payload.nodeInfoList).toEqual([
      { nodeId: '107', fieldName: 'image', fieldValue: 'https://example.com/input.png' },
      { nodeId: '223', fieldName: 'value', fieldValue: '把裙子改成绿色' },
    ])
  })

  it('submits to the selected workflow ID without a real network request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ taskId: 'task-1', status: 'RUNNING' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await submitWorkflowTask(
      { ...defaultRunningHubSettings, apiKey: 'test-key', workflow: builtInRunningHubWorkflows[0] },
      '雨天玻璃质感',
    )

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/task/openapi/create')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer test-key' })
    expect(JSON.parse(String(init.body))).toMatchObject({
      apiKey: 'test-key',
      workflowId: '1997246493079834625',
      nodeInfoList: [{ nodeId: '6', fieldName: 'text', fieldValue: '雨天玻璃质感' }],
    })
  })

  it('uses the same-origin proxy in the browser, including local development', () => {
    vi.stubGlobal('window', { location: { protocol: 'http:' } })
    expect(buildRunningHubUrl('/task/openapi/create')).toBe('/api/runninghub/task/openapi/create')
  })

  it('blocks image workflows when no reference image is supplied', () => {
    expect(() =>
      buildWorkflowPayload(
        { ...defaultRunningHubSettings, workflow: builtInRunningHubWorkflows[2] },
        '镜头缓慢推进',
      ),
    ).toThrow('需要参考图')
  })

  it('uses the uploaded fileName required by ComfyUI nodes', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 0,
      data: {
        fileName: 'api/input.png',
        download_url: 'https://example.com/input.png',
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(uploadImage('test-key', new File(['image'], 'input.png', { type: 'image/png' })))
      .resolves.toBe('api/input.png')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/task/openapi/upload')
    expect((init.body as FormData).get('apiKey')).toBe('test-key')
    expect((init.body as FormData).get('fileType')).toBe('input')
  })

  it('normalizes queued, running, completed and failed output polling responses', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 813, msg: 'queued' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 804, msg: 'running' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, data: [{ fileUrl: 'https://example.com/result.png' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: 805,
        data: { failedReason: { exception_message: '节点参数错误' } },
      }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(queryTask('test-key', 'task-1')).resolves.toMatchObject({ status: 'QUEUED' })
    await expect(queryTask('test-key', 'task-1')).resolves.toMatchObject({ status: 'RUNNING' })
    await expect(queryTask('test-key', 'task-1')).resolves.toMatchObject({
      status: 'SUCCESS',
      results: [{ fileUrl: 'https://example.com/result.png' }],
    })
    await expect(queryTask('test-key', 'task-1')).resolves.toMatchObject({
      status: 'FAILED',
      errorMessage: '节点参数错误',
    })
  })

  it('keeps video outputs typed as video', () => {
    expect(normalizeRunningHubTask({
      taskId: 'video-task',
      status: 'SUCCESS',
      results: [{ fileUrl: 'https://example.com/output.mp4', fileType: 'mp4' }],
    }).outputs).toEqual([{ type: 'video', url: 'https://example.com/output.mp4' }])
  })
})
