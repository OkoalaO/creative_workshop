export type VolinkSettings = {
  apiKey: string
  baseUrl: string
  modelId: string
  rememberApiKey: boolean
}

export type VolinkModel = {
  id: string
  ownedBy?: string
}

type VolinkModelsResponse = {
  data?: Array<{
    id?: string
    owned_by?: string
  }>
  error?: { message?: string }
}

type VolinkChatResponse = {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>
    }
  }>
  error?: { message?: string }
}

export const defaultVolinkSettings: VolinkSettings = {
  apiKey: '',
  baseUrl: 'https://api.volink.org',
  modelId: '',
  rememberApiKey: false,
}

export function isVolinkConfigured(settings: VolinkSettings) {
  return Boolean(settings.apiKey.trim() && settings.modelId.trim())
}

export async function listVolinkModels(settings: VolinkSettings): Promise<VolinkModel[]> {
  validateVolinkSettings(settings, false)
  const data = await requestVolinkJson<VolinkModelsResponse>(
    buildVolinkUrl(settings.baseUrl, '/v1/models'),
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${settings.apiKey.trim()}` },
    },
  )

  return (data.data ?? [])
    .flatMap((model) => model.id?.trim() ? [{ id: model.id.trim(), ownedBy: model.owned_by }] : [])
    .sort((a, b) => a.id.localeCompare(b.id))
}

export async function generateVolinkText(
  settings: VolinkSettings,
  request: { prompt: string; systemPrompt?: string; jsonMode?: boolean },
) {
  validateVolinkSettings(settings, true)
  const prompt = request.prompt.trim()
  if (!prompt) throw new Error('请先输入文本创作要求。')

  const messages = [
    ...(request.systemPrompt?.trim()
      ? [{ role: 'system', content: request.systemPrompt.trim() }]
      : []),
    { role: 'user', content: prompt },
  ]
  const data = await requestVolinkJson<VolinkChatResponse>(
    buildVolinkUrl(settings.baseUrl, '/v1/chat/completions'),
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${settings.apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: settings.modelId.trim(),
        messages,
        stream: false,
        ...(request.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    },
  )

  const content = data.choices?.[0]?.message?.content
  const text = typeof content === 'string'
    ? content.trim()
    : (content ?? []).map((part) => part.text ?? '').join('').trim()
  if (!text) throw new Error('Volink 请求成功，但没有返回文本内容。')
  return text
}

export function normalizeVolinkError(error: unknown) {
  if (error instanceof TypeError) {
    return new Error('无法连接 Volink，请检查网络或代理配置。')
  }
  return error instanceof Error ? error : new Error('Volink 请求失败。')
}

export function shouldUseVolinkProxy(url: string) {
  try {
    return new URL(url).host === 'api.volink.org'
  } catch {
    return false
  }
}

function validateVolinkSettings(settings: VolinkSettings, requireModel: boolean) {
  if (!settings.apiKey.trim()) throw new Error('请先填写 Volink API Key。')
  if (requireModel && !settings.modelId.trim()) throw new Error('请选择或填写 Volink 文本模型。')
  buildVolinkUrl(settings.baseUrl, '/v1/models')
}

function buildVolinkUrl(baseUrl: string, path: string) {
  const parsed = new URL(baseUrl.trim().replace(/\/+$/, ''))
  if (parsed.protocol !== 'https:' || parsed.host !== 'api.volink.org') {
    throw new Error('Volink API 地址必须为 https://api.volink.org。')
  }
  return `${parsed.origin}${path}`
}

async function requestVolinkJson<T extends { error?: { message?: string } }>(url: string, init: RequestInit) {
  const response = await fetchVolink(url, init)
  const responseText = await response.text()
  let data: T
  try {
    data = JSON.parse(responseText) as T
  } catch {
    throw new Error(`Volink 返回了非 JSON 响应（HTTP ${response.status}）。`)
  }
  if (!response.ok || data.error) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(data.error?.message || 'Volink 鉴权失败，请检查 API Key。')
    }
    if (response.status === 429) {
      throw new Error(data.error?.message || 'Volink 请求过于频繁或额度不足。')
    }
    throw new Error(data.error?.message || `Volink 请求失败，HTTP ${response.status}。`)
  }
  return data
}

function fetchVolink(url: string, init: RequestInit) {
  if (typeof window === 'undefined' || !shouldUseVolinkProxy(url)) return fetch(url, init)
  const target = new URL(url)
  return fetch(`/api/volink${target.pathname}${target.search}`, init)
}
