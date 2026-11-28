import { describe, expect, it } from 'vitest'
import { assignCanvasGroup, clearCanvasGroups, getCanvasGroupMemberIds, translateCanvasNodes } from './canvasGroups'

const nodes: Array<{ id: string; position: { x: number; y: number }; data: { groupId?: string } }> = [
  { id: 'a', position: { x: 0, y: 10 }, data: {} },
  { id: 'b', position: { x: 40, y: 60 }, data: {} },
  { id: 'c', position: { x: 90, y: 110 }, data: {} },
]

describe('canvas groups', () => {
  it('groups selected nodes and clears the whole group', () => {
    const grouped = assignCanvasGroup(nodes, ['a', 'b'], 'group-1')
    expect(getCanvasGroupMemberIds(grouped, 'a')).toEqual(['a', 'b'])
    expect(clearCanvasGroups(grouped, ['group-1']).map((node) => node.data.groupId)).toEqual([undefined, undefined, undefined])
  })

  it('translates grouped nodes from their drag-start positions', () => {
    const moved = translateCanvasNodes(nodes, ['a', 'b'], {
      a: { x: 0, y: 10 },
      b: { x: 40, y: 60 },
    }, { x: 15, y: -5 })
    expect(moved.map((node) => node.position)).toEqual([
      { x: 15, y: 5 },
      { x: 55, y: 55 },
      { x: 90, y: 110 },
    ])
  })
})
