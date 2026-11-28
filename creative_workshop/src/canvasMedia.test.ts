import { describe, expect, it } from 'vitest'
import { createCanvasMediaId, getCanvasMediaKind } from './canvasMedia'

describe('canvas media helpers', () => {
  it('recognizes image, video and audio files', () => {
    expect(getCanvasMediaKind({ type: 'image/png' })).toBe('image')
    expect(getCanvasMediaKind({ type: 'video/mp4' })).toBe('video')
    expect(getCanvasMediaKind({ type: 'audio/mpeg' })).toBe('audio')
    expect(getCanvasMediaKind({ type: 'application/pdf' })).toBeNull()
  })

  it('creates project-scoped media ids', () => {
    expect(createCanvasMediaId('project-a', 123)).toContain('project-a-media-123-')
  })
})
