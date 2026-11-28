import type { Edge } from '@xyflow/react'

export type CanvasEdgeStatus = 'idle' | 'generating'

export function removeCanvasEdges<T extends Edge>(edges: T[], ids: string[]) {
  const selectedIds = new Set(ids)
  return edges.filter((edge) => !selectedIds.has(edge.id))
}

export function setCanvasEdgeStatus<T extends Edge<{ status?: CanvasEdgeStatus }>>(
  edges: T[],
  edgeId: string,
  status: CanvasEdgeStatus,
) {
  return edges.map((edge) => edge.id === edgeId
    ? { ...edge, data: { ...edge.data, status } }
    : edge)
}
