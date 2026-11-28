import { describe, expect, it } from 'vitest'
import { buildCanvasProviderOptions, GEMINI_CANVAS_IMAGE_OPTION_ID, resolveCanvasImageTarget } from './canvasProviderRouting'
import { cloneBuiltInWorkflows } from './workflows/runninghub'

describe('canvas provider routing', () => {
  const workflows = cloneBuiltInWorkflows()

  it('exposes RunningHub image, image-edit and video workflows plus NanoBanana', () => {
    const options = buildCanvasProviderOptions(workflows, 'runninghub')
    expect(options.map((option) => [option.id, option.mode])).toEqual([
      ['runninghub-text-to-image', 'image'],
      ['runninghub-image-to-image', 'image'],
      ['runninghub-image-to-video', 'video'],
      [GEMINI_CANVAS_IMAGE_OPTION_ID, 'image'],
    ])
  })

  it('prefers the active provider for a new image dialog', () => {
    expect(buildCanvasProviderOptions(workflows, 'gemini')[0]?.id).toBe(GEMINI_CANVAS_IMAGE_OPTION_ID)
    expect(resolveCanvasImageTarget(undefined, 'gemini', workflows)).toEqual({ providerId: 'gemini' })
  })

  it('keeps a selected RunningHub image workflow and rejects video as an image target', () => {
    expect(resolveCanvasImageTarget('runninghub-image-to-image', 'runninghub', workflows).workflow?.capability)
      .toBe('image-to-image')
    expect(resolveCanvasImageTarget('runninghub-image-to-video', 'runninghub', workflows).workflow?.capability)
      .toBe('text-to-image')
  })
})
