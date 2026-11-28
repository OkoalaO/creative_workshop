import type { ProviderAdapter, ProviderCapability, ProviderMedia, ProviderTask, ProviderTaskStatus } from './providers'

export type CanvasImageGenerationResult = {
  taskId?: string
  url: string
  mimeType?: string
}

type CanvasGenerationOptions<TSettings> = {
  adapter: ProviderAdapter<TSettings>
  settings: TSettings
  capability?: Extract<ProviderCapability, 'text-to-image' | 'image-to-image'>
  prompt: string
  media?: ProviderMedia[]
  pollIntervalMs?: number
  maxPollAttempts?: number
  wait?: (ms: number) => Promise<void>
  onStatus?: (status: ProviderTaskStatus) => void
}

const defaultWait = (ms: number) => new Promise<void>((resolve) => {
  window.setTimeout(resolve, ms)
})

export async function runCanvasImageGeneration<TSettings>(options: CanvasGenerationOptions<TSettings>): Promise<CanvasImageGenerationResult> {
  return runCanvasGeneration(options, options.capability ?? 'text-to-image', 'image')
}

export async function runCanvasVideoGeneration<TSettings>(options: CanvasGenerationOptions<TSettings>): Promise<CanvasImageGenerationResult> {
  if (!options.media?.[0]?.url) throw new Error('当前图片节点没有可用于生成视频的图片。')
  return runCanvasGeneration(options, 'image-to-video', 'video')
}

async function runCanvasGeneration<TSettings>({
  adapter,
  settings,
  prompt,
  media,
  pollIntervalMs = 2500,
  maxPollAttempts = 720,
  wait = defaultWait,
  onStatus,
}: CanvasGenerationOptions<TSettings>, capability: ProviderCapability, outputType: 'image' | 'video'): Promise<CanvasImageGenerationResult> {
  const cleanPrompt = prompt.trim()
  if (!cleanPrompt) throw new Error(`当前节点没有可用于生成${outputType === 'image' ? '图片' : '视频'}的提示词。`)
  if (!adapter.isConfigured(settings)) throw new Error(`请先完成 ${adapter.name} 的${outputType === 'image' ? '生图' : '生视频'}设置。`)

  let task = await adapter.submitTask(settings, {
    prompt: cleanPrompt,
    capability,
    media,
  })
  onStatus?.(task.status)

  for (let attempt = 0; attempt <= maxPollAttempts; attempt += 1) {
    const result = getCompletedOutput(task, outputType)
    if (result) return result
    if (task.status === 'FAILED') throw new Error(task.errorMessage || `${adapter.name} ${outputType === 'image' ? '图片' : '视频'}生成失败。`)
    if (!task.taskId) throw new Error(`${adapter.name} 没有返回任务 ID。`)
    if (!adapter.queryTask) throw new Error(`${adapter.name} 未提供任务查询能力。`)
    if (attempt === maxPollAttempts) break

    await wait(pollIntervalMs)
    task = await adapter.queryTask(settings, task.taskId)
    onStatus?.(task.status)
  }

  throw new Error(`${outputType === 'image' ? '图片' : '视频'}仍在生成，请稍后重新查询结果。`)
}

function getCompletedOutput(task: ProviderTask, outputType: 'image' | 'video'): CanvasImageGenerationResult | null {
  if (task.status !== 'SUCCESS') return null
  const output = task.outputs.find((item) => item.type === outputType && item.url)
  if (!output?.url) throw new Error(`任务已完成，但没有返回${outputType === 'image' ? '图片' : '视频'}结果。`)
  return { taskId: task.taskId, url: output.url, mimeType: output.mimeType }
}
