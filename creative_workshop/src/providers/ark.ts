import type { ProviderAdapter, ProviderTask } from './types'

export type ArkSettings = {
  apiKey: string
  baseUrl: string
  modelId: string
  resolution: '480p' | '720p' | '1080p' | '4k'
  ratio: '1:1' | '4:3' | '3:4' | '16:9' | '9:16' | '21:9'
  duration: number
  generateAudio: boolean
  rememberApiKey: boolean
}

type ArkTaskResponse = {
  id?: string
  status?: string
  content?: { video_url?: string }
  error?: { code?: string; message?: string }
}

export const defaultArkSettings: ArkSettings = {
  apiKey: '',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  modelId: 'doubao-seedance-2-5-260628',
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
  rememberApiKey: false,
}

export const arkAdapter: ProviderAdapter<ArkSettings> = {
  id: 'ark',
  name: 'Seedance',
  execution: 'async',
  capabilities: ['text-to-video', 'image-to-video'],
  isConfigured: (settings) => Boolean(settings.apiKey.trim() && settings.modelId.trim()),
  uploadMedia: async (_settings, file) => ({
    kind: 'url',
    url: await fileToDataUrl(file),
    mimeType: file.type,
    name: file.name,
  }),
  submitTask: async (settings, request) => {
    validateArkSettings(settings)
    const prompt = request.prompt.trim()
    if (!prompt) throw new Error('请先输入视频生成描述。')
    const image = request.media?.find((item) => item.url)
    const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }]
    if (image?.url) {
      content.push({
        type: 'image_url',
        image_url: { url: image.url },
        role: 'first_frame',
      })
    }

    const data = await requestArkJson(
      buildArkUrl(settings.baseUrl),
      {
        method: 'POST',
        headers: arkHeaders(settings.apiKey),
        body: JSON.stringify({
          model: settings.modelId.trim(),
          content,
          resolution: settings.resolution,
          ratio: image?.url ? 'adaptive' : settings.ratio,
          duration: settings.duration,
          generate_audio: settings.generateAudio,
          watermark: false,
        }),
      },
    )
    if (!data.id) throw new Error('方舟已接收请求，但没有返回任务 ID。')
    return normalizeArkTask(data)
  },
  queryTask: async (settings, taskId) => {
    validateArkSettings(settings)
    return normalizeArkTask(await requestArkJson(
      `${buildArkUrl(settings.baseUrl)}/${encodeURIComponent(taskId)}`,
      { method: 'GET', headers: arkHeaders(settings.apiKey) },
    ))
  },
  normalizeError: (error) => {
    if (error instanceof TypeError) return new Error('无法连接火山方舟，请检查网络、代理或 API 地址。')
    return error instanceof Error ? error : new Error('火山方舟视频生成失败。')
  },
}

export function normalizeArkTask(data: ArkTaskResponse): ProviderTask {
  const status = data.status?.toLowerCase()
  if (status === 'succeeded') {
    const url = data.content?.video_url?.trim()
    return {
      taskId: data.id,
      status: 'SUCCESS',
      outputs: url ? [{ type: 'video', url, mimeType: 'video/mp4' }] : [],
      errorMessage: url ? undefined : '任务已完成，但没有返回视频链接。',
      raw: data,
    }
  }
  if (status === 'failed' || status === 'cancelled' || status === 'expired') {
    return {
      taskId: data.id,
      status: 'FAILED',
      outputs: [],
      errorMessage: data.error?.message || `视频任务状态：${status}`,
      raw: data,
    }
  }
  return {
    taskId: data.id,
    status: status === 'queued' ? 'QUEUED' : 'RUNNING',
    outputs: [],
    raw: data,
  }
}

function validateArkSettings(settings: ArkSettings) {
  if (!settings.apiKey.trim()) throw new Error('请先填写火山方舟 API Key。')
  if (!settings.modelId.trim()) throw new Error('请填写方舟视频模型 ID。')
  buildArkUrl(settings.baseUrl)
}

function buildArkUrl(baseUrl: string) {
  const parsed = new URL(baseUrl.trim().replace(/\/+$/, ''))
  if (parsed.protocol !== 'https:' || parsed.host !== 'ark.cn-beijing.volces.com') {
    throw new Error('方舟 API 地址必须使用 https://ark.cn-beijing.volces.com/api/v3。')
  }
  return `${parsed.origin}/api/v3/contents/generations/tasks`
}

function arkHeaders(apiKey: string) {
  return {
    Authorization: `Bearer ${apiKey.trim()}`,
    'Content-Type': 'application/json',
  }
}

async function requestArkJson(url: string, init: RequestInit): Promise<ArkTaskResponse> {
  const requestUrl = typeof window !== 'undefined'
    ? url.replace('https://ark.cn-beijing.volces.com', '/api/ark')
    : url
  const response = await fetch(requestUrl, init)
  const text = await response.text()
  let data: ArkTaskResponse = {}
  try {
    data = text ? JSON.parse(text) as ArkTaskResponse : {}
  } catch {
    throw new Error(`方舟返回了无法识别的响应（HTTP ${response.status}）。`)
  }
  if (!response.ok || data.error) {
    throw new Error(data.error?.message || `方舟请求失败（HTTP ${response.status}）。`)
  }
  return data
}

function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('无法读取参考图片。'))
    reader.readAsDataURL(file)
  })
}
