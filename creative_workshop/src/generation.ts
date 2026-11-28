import type { ProviderId } from './providers'
import type { RunningHubWorkflowCapability } from './workflows/runninghub'

export type GenerationMode = 'text-to-image' | 'image-to-image' | 'text-to-video' | 'image-to-video'

export function resolveGenerationMode(
  providerId: ProviderId,
  hasReferenceImage: boolean,
  workflowCapability?: RunningHubWorkflowCapability,
  modeOverride?: GenerationMode,
): GenerationMode {
  if (modeOverride) return modeOverride
  if (providerId === 'runninghub') return workflowCapability ?? 'text-to-image'
  if (providerId === 'ark') return hasReferenceImage ? 'image-to-video' : 'text-to-video'
  return hasReferenceImage ? 'image-to-image' : 'text-to-image'
}
