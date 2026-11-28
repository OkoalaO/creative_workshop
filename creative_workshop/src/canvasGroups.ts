type GroupableNode = {
  id: string
  data: { groupId?: string }
  position: { x: number; y: number }
}

export function assignCanvasGroup<T extends GroupableNode>(nodes: T[], nodeIds: string[], groupId: string) {
  const selectedIds = new Set(nodeIds)
  return nodes.map((node) => selectedIds.has(node.id)
    ? { ...node, data: { ...node.data, groupId } }
    : node)
}

export function clearCanvasGroups<T extends GroupableNode>(nodes: T[], groupIds: string[]) {
  const selectedGroups = new Set(groupIds)
  return nodes.map((node) => {
    if (!node.data.groupId || !selectedGroups.has(node.data.groupId)) return node
    const { groupId: _groupId, ...data } = node.data
    return { ...node, data }
  })
}

export function getCanvasGroupMemberIds<T extends GroupableNode>(nodes: T[], nodeId: string) {
  const groupId = nodes.find((node) => node.id === nodeId)?.data.groupId
  return groupId ? nodes.filter((node) => node.data.groupId === groupId).map((node) => node.id) : [nodeId]
}

export function translateCanvasNodes<T extends GroupableNode>(
  nodes: T[],
  nodeIds: string[],
  originPositions: Record<string, { x: number; y: number }>,
  delta: { x: number; y: number },
) {
  const selectedIds = new Set(nodeIds)
  return nodes.map((node) => {
    const origin = originPositions[node.id]
    if (!selectedIds.has(node.id) || !origin) return node
    return { ...node, position: { x: origin.x + delta.x, y: origin.y + delta.y } }
  })
}
