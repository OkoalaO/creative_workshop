import { describe, expect, it } from 'vitest'
import { removeCanvasEdges, setCanvasEdgeStatus } from './canvasGraph'

describe('canvas graph helpers', () => {
  it('removes only the selected connections', () => {
    const edges = [
      { id: 'a-b', source: 'a', target: 'b' },
      { id: 'b-c', source: 'b', target: 'c' },
    ]
    expect(removeCanvasEdges(edges, ['a-b'])).toEqual([edges[1]])
  })

  it('changes only the requested connection status', () => {
    const edges = [
      { id: 'a-b', source: 'a', target: 'b', data: { status: 'idle' as const } },
      { id: 'b-c', source: 'b', target: 'c', data: { status: 'idle' as const } },
    ]
    expect(setCanvasEdgeStatus(edges, 'a-b', 'generating')).toEqual([
      { ...edges[0], data: { status: 'generating' } },
      edges[1],
    ])
  })
})
