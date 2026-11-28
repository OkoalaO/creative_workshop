import type { ProviderId } from './providers'
import type { RunningHubWorkflow } from './workflows/runninghub'

export const GEMINI_CANVAS_IMAGE_OPTION_ID = 'gemini:text-to-image'

export type CanvasProviderOption = {
  id: string
  label: string
  mode: 'image' | 'video'
}

export function buildCanvasProviderOptions(
  workflows: RunningHubWorkflow[],
  activeProvider: ProviderId,
): CanvasProviderOption[] {
  const runningHubOptions = workflows
    .filter((workflow) => workflow.capability !== 'image-to-video' || Boolean(workflow.imageNode))
    .map((workflow) => ({
      id: workflow.id,
      label: `RunningHub · ${workflow.name}`,
      mode: workflow.capability === 'image-to-video' ? 'video' as const : 'image' as const,
    }))
  const geminiOption: CanvasProviderOption = {
    id: GEMINI_CANVAS_IMAGE_OPTION_ID,
    label: 'NanoBanana · 生图',
    mode: 'image',
  }

  return activeProvider === 'gemini'
    ? [geminiOption, ...runningHubOptions]
    : [...runningHubOptions, geminiOption]
}

export function resolveCanvasImageTarget(
  optionId: string | undefined,
  activeProvider: ProviderId,
  workflows: RunningHubWorkflow[],
) {
  if (optionId === GEMINI_CANVAS_IMAGE_OPTION_ID || (!optionId && activeProvider === 'gemini')) {
    return { providerId: 'gemini' as const }
  }

  const workflow = workflows.find((item) => item.id === optionId && item.capability !== 'image-to-video')
    ?? workflows.find((item) => item.capability === 'text-to-image')
  return { providerId: 'runninghub' as const, workflow }
}
