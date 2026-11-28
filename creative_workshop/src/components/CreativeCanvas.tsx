import {
  type ChangeEvent,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  addEdge,
  Background,
  BackgroundVariant,
  BaseEdge,
  Controls,
  getBezierPath,
  Handle,
  MiniMap,
  NodeResizer,
  Position,
  ReactFlow,
  SelectionMode,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type OnConnectEnd,
  type OnNodeDrag,
  type ReactFlowInstance,
  type XYPosition,
  useEdgesState,
  useNodesState,
} from '@xyflow/react'
import {
  ArrowLeft,
  Boxes,
  Copy,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  Group,
  Hand,
  Minus,
  MousePointer2,
  Music2,
  Redo2,
  Scissors,
  Sparkles,
  Trash2,
  Undo2,
  Ungroup,
  Upload,
  Video,
  X,
} from 'lucide-react'
import '@xyflow/react/dist/style.css'
import { removeCanvasEdges, setCanvasEdgeStatus, type CanvasEdgeStatus } from '../canvasGraph'
import { assignCanvasGroup, clearCanvasGroups, getCanvasGroupMemberIds, translateCanvasNodes } from '../canvasGroups'
import { getCanvasMediaKind, readCanvasMedia, saveCanvasMedia, type CanvasMediaRecord } from '../canvasMedia'
import './CreativeCanvas.css'

export type CanvasAsset = {
  id: string
  title: string
  prompt: string
  type: 'text' | 'image' | 'video' | 'audio'
  url?: string
}

type CreativeNodeKind = 'brief' | 'text' | 'prompt' | 'image' | 'video' | 'task' | 'asset' | 'audio' | 'edit'
type CanvasGenerationMode = 'text' | 'image' | 'video'

export type CanvasGenerationOption = {
  id: string
  label: string
  mode: CanvasGenerationMode
}

type CreativeNodeData = {
  kind: CreativeNodeKind
  title: string
  body: string
  imageUrl?: string
  videoUrl?: string
  audioUrl?: string
  mediaId?: string
  mediaName?: string
  mimeType?: string
  groupId?: string
  generationState?: 'generating' | 'failed'
  generationError?: string
  isEditing?: boolean
  onUpdate?: (patch: Partial<Pick<CreativeNodeData, 'title' | 'body'>>) => void
  onFinishEditing?: () => void
  onSelect?: (additive: boolean) => void
  onStartEditing?: () => void
  onResizeStart?: () => void
  onImportText?: () => void
  onOpenMedia?: (kind?: 'image' | 'video' | 'audio') => void
  onOpenAssets?: () => void
  onOpenGenerator?: (mode: CanvasGenerationMode) => void
  generationPanel?: GenerationDialog & { options: CanvasGenerationOption[] }
  hasVideoReference?: boolean
  onUpdateGenerationPanel?: (patch: Partial<Omit<GenerationDialog, 'nodeId'>>) => void
  onSubmitGeneration?: () => void
  onCloseGeneration?: () => void
  isPanTool?: boolean
}

type CreativeNode = Node<CreativeNodeData, 'creative'>

type CreativeEdgeData = {
  status?: CanvasEdgeStatus
}

type CreativeEdge = Edge<CreativeEdgeData, 'creative'>

type CanvasSnapshot = {
  nodes: CreativeNode[]
  edges: CreativeEdge[]
}

type CanvasMenu = {
  kind: 'pane' | 'node' | 'edge'
  x: number
  y: number
  position: XYPosition
  nodeId?: string
  edgeId?: string
}

type ContextMenuEvent = MouseEvent | ReactMouseEvent

type PendingConnection = {
  sourceNodeId: string
  sourceHandle: string | null
  position: XYPosition
  x: number
  y: number
}

type GenerationDialog = {
  nodeId: string
  mode: CanvasGenerationMode
  prompt: string
  workflowId: string
  aspectRatio: string
  quality: string
  collapsed: boolean
  linkedPrompt: string
  promptTouched: boolean
}

const CANVAS_NODES_KEY = 'cw-agent-canvas-nodes'
const CANVAS_EDGES_KEY = 'cw-agent-canvas-edges'
const ASSET_DRAG_TYPE = 'application/x-creative-workshop-asset'
const MAX_UNDO_STEPS = 40
const MAX_MEDIA_FILE_SIZE = 200 * 1024 * 1024
const initialEdges: CreativeEdge[] = []

function makeInitialNodes(): CreativeNode[] {
  return []
}

function cloneNodes(nodes: CreativeNode[]) {
  return nodes.map((node) => ({
    ...node,
    position: { ...node.position },
    data: {
      kind: node.data.kind,
      title: node.data.title,
      body: node.data.body,
      imageUrl: node.data.imageUrl,
      videoUrl: node.data.videoUrl,
      audioUrl: node.data.audioUrl,
      mediaId: node.data.mediaId,
      mediaName: node.data.mediaName,
      mimeType: node.data.mimeType,
      groupId: node.data.groupId,
      generationState: node.data.generationState,
      generationError: node.data.generationError,
    },
  }))
}

function serializeNodes(nodes: CreativeNode[]) {
  return cloneNodes(nodes).map((node) => {
    if (!node.data.mediaId) return node
    return { ...node, data: { ...node.data, imageUrl: undefined, videoUrl: undefined } }
  })
}

function cloneEdges(edges: CreativeEdge[]) {
  return edges.map((edge) => ({ ...edge }))
}

function normalizeEdges(edges: CreativeEdge[]) {
  return edges.map((edge): CreativeEdge => ({
    ...edge,
    type: 'creative',
    animated: false,
    data: { ...edge.data, status: 'idle' },
  }))
}

function getLinkedText(nodes: CreativeNode[], edges: CreativeEdge[], targetId: string) {
  const sourceIds = edges.filter((edge) => edge.target === targetId).map((edge) => edge.source)
  const texts = nodes
    .filter((node) => sourceIds.includes(node.id) && node.data.kind === 'text')
    .map((node) => node.data.body.trim())
    .filter(Boolean)
  return Array.from(new Set(texts)).join('\n\n')
}

function getVideoReference(nodes: CreativeNode[], edges: CreativeEdge[], nodeId: string) {
  const node = nodes.find((item) => item.id === nodeId)
  if (node?.data.imageUrl) return node
  const sourceIds = edges.filter((edge) => edge.target === nodeId).map((edge) => edge.source)
  return nodes.find((item) => sourceIds.includes(item.id) && Boolean(item.data.imageUrl))
}

function getGenerationOptions(options: CanvasGenerationOption[], mode: CanvasGenerationMode) {
  return options.filter((option) => option.mode === mode)
}

function toGenerationDraft(dialog: GenerationDialog): Omit<GenerationDialog, 'nodeId'> {
  const draft = { ...dialog } as Partial<GenerationDialog>
  delete draft.nodeId
  return draft as Omit<GenerationDialog, 'nodeId'>
}

function readStoredNodes(storageKey: string, fallback: CreativeNode[], allowLegacy = false) {
  try {
    const value = window.localStorage.getItem(storageKey)
      ?? (allowLegacy ? window.localStorage.getItem(CANVAS_NODES_KEY) : null)
    if (!value) return fallback
    const parsedNodes = JSON.parse(value) as CreativeNode[]
    return Array.from(new Map(parsedNodes.map((node) => [node.id, node])).values())
  } catch {
    return fallback
  }
}

function readStoredEdges(storageKey: string, allowLegacy = false) {
  try {
    const value = window.localStorage.getItem(storageKey)
      ?? (allowLegacy ? window.localStorage.getItem(CANVAS_EDGES_KEY) : null)
    return value ? normalizeEdges(JSON.parse(value) as CreativeEdge[]) : initialEdges
  } catch {
    return initialEdges
  }
}

function makeNodeData(kind: CreativeNodeKind): CreativeNodeData {
  if (kind === 'prompt') return { kind, title: '视觉提示词', body: '描述画面、风格、镜头与光线。' }
  if (kind === 'image') return { kind, title: '图片', body: '上传图片、选择资产或生成新画面。' }
  if (kind === 'video') return { kind, title: '视频', body: '上传视频或从图片继续生成。' }
  if (kind === 'audio') return { kind, title: '音频', body: '上传配乐、旁白或音效。' }
  if (kind === 'asset') return { kind, title: '资产', body: '从项目资产中选择内容。' }
  if (kind === 'edit') return { kind, title: '剪辑', body: '添加视频素材，进行排序与粗剪。' }
  if (kind === 'task') return { kind, title: '创作任务', body: '整理需要完成的内容与交付要求。' }
  if (kind === 'brief') return { kind, title: '创作需求', body: '描述受众、渠道、目标与交付内容。' }
  return { kind: 'text', title: '文本节点', body: '双击编辑，或导入 TXT、Markdown 文本。' }
}

function makeNodeStyle(kind: CreativeNodeKind) {
  return ['image', 'video', 'edit'].includes(kind)
    ? { width: 420, height: 300 }
    : undefined
}

function CreativeNodeCard({ data, selected }: NodeProps<CreativeNode>) {
  const Icon =
    data.kind === 'video'
      ? Video
      : data.kind === 'audio'
        ? Music2
        : data.kind === 'edit'
          ? Scissors
      : data.kind === 'image'
        ? ImageIcon
        : data.kind === 'asset'
          ? Boxes
        : data.kind === 'brief' || data.kind === 'task'
          ? Sparkles
          : FileText
  const hasMedia = Boolean(data.imageUrl || data.videoUrl || data.audioUrl)
  const showEmptyActions = !hasMedia && ['image', 'video', 'audio', 'asset', 'edit'].includes(data.kind)

  const panel = data.generationPanel
  const canGenerateVideo = Boolean(data.hasVideoReference)

  return (
    <div className="canvas-node-shell">
      <article
        className={`canvas-node-card kind-${data.kind} ${selected ? 'is-selected' : ''} ${data.isEditing ? 'is-editing' : ''} ${data.groupId ? 'is-grouped' : ''} ${data.generationState ? `is-${data.generationState}` : ''}`}
        onClick={(event) => {
          event.stopPropagation()
          if (data.isPanTool) return
          const additive = event.ctrlKey || event.metaKey || event.shiftKey
          data.onSelect?.(additive)
          if (additive) {
            data.onCloseGeneration?.()
            return
          }
          if (data.kind === 'text' || data.kind === 'image' || data.kind === 'video') {
            data.onOpenGenerator?.(data.kind === 'text' ? 'text' : data.kind === 'video' ? 'video' : 'image')
          }
        }}
        onDoubleClick={(event) => {
          event.stopPropagation()
          data.onStartEditing?.()
        }}
      >
      <NodeResizer
        isVisible={selected}
        minWidth={220}
        minHeight={150}
        lineClassName="canvas-node-resize-line"
        handleClassName="canvas-node-resize-handle"
        onResizeStart={() => data.onResizeStart?.()}
      />
      <Handle type="target" position={Position.Left} />
      {hasMedia && (
        <div className="canvas-node-media nowheel">
          {data.imageUrl && <img src={data.imageUrl} alt="" />}
          {data.videoUrl && <video className="nodrag" src={data.videoUrl} controls playsInline muted preload="metadata" />}
          {data.audioUrl && <audio className="nodrag" src={data.audioUrl} controls preload="metadata" />}
        </div>
      )}
      {data.isEditing ? (
        <div className="canvas-node-inline-editor nodrag nowheel" onDoubleClick={(event) => event.stopPropagation()}>
          <input
            autoFocus
            value={data.title}
            aria-label="节点标题"
            onChange={(event) => data.onUpdate?.({ title: event.target.value })}
          />
          <textarea
            value={data.body}
            aria-label="节点内容"
            onChange={(event) => data.onUpdate?.({ body: event.target.value })}
          />
          <button type="button" onClick={() => data.onFinishEditing?.()}>完成编辑</button>
        </div>
      ) : (
        <>
          <div className="canvas-node-heading">
            <span><Icon aria-hidden="true" /></span>
            <strong>{data.title}</strong>
          </div>
          <p>{data.body}</p>
          {showEmptyActions && (
            <div className="canvas-node-empty-actions nodrag nowheel">
              <button type="button" onClick={(event) => { event.stopPropagation(); data.onOpenMedia?.(data.kind === 'asset' ? undefined : data.kind === 'edit' ? 'video' : data.kind as 'image' | 'video' | 'audio') }}>
                  <Upload aria-hidden="true" />上传
              </button>
              <button type="button" onClick={(event) => { event.stopPropagation(); data.onOpenAssets?.() }}>
                <FolderOpen aria-hidden="true" />资产库
              </button>
            </div>
          )}
          {data.kind === 'text' && (
            <div className="canvas-node-empty-actions nodrag nowheel">
              <button type="button" onClick={(event) => { event.stopPropagation(); data.onImportText?.() }}><Upload aria-hidden="true" />导入文本</button>
              <button type="button" onClick={(event) => { event.stopPropagation(); data.onStartEditing?.() }}><FileText aria-hidden="true" />编辑</button>
            </div>
          )}
          {data.generationError && <small className="canvas-node-error">{data.generationError}</small>}
        </>
      )}
      <Handle type="source" position={Position.Right} />
      </article>

      {panel && (
        <section
          className={`canvas-node-generator nodrag nowheel ${panel.collapsed ? 'is-collapsed' : ''}`}
          aria-label="节点生成设置"
          onClick={(event) => event.stopPropagation()}
        >
          <header>
            <div className="canvas-node-generator-tabs">
              {data.kind === 'text' && (
                <button
                  className="is-active"
                  type="button"
                >文本</button>
              )}
              {data.kind === 'image' && (
                <>
                  <button className={panel.mode === 'image' ? 'is-active' : ''} type="button" onClick={() => data.onUpdateGenerationPanel?.({ mode: 'image' })}>图片</button>
                  <button className={panel.mode === 'video' ? 'is-active' : ''} type="button" onClick={() => data.onUpdateGenerationPanel?.({ mode: 'video' })}>视频</button>
                </>
              )}
              {data.kind === 'video' && (
                <button className="is-active" type="button">视频</button>
              )}
            </div>
            <div className="canvas-node-generator-actions">
              <button
                type="button"
                aria-label={panel.collapsed ? '展开生成设置' : '收起生成设置'}
                onClick={() => data.onUpdateGenerationPanel?.({ collapsed: !panel.collapsed })}
              ><Minus aria-hidden="true" /></button>
              <button type="button" aria-label="关闭生成设置" onClick={() => data.onCloseGeneration?.()}><X aria-hidden="true" /></button>
            </div>
          </header>
          {!panel.collapsed && (
            <>
              {panel.linkedPrompt && panel.mode !== 'text' && (
                <div className="canvas-node-linked-prompt"><span>关联文本</span><p>{panel.linkedPrompt}</p></div>
              )}
              <textarea
                value={panel.prompt}
                aria-label="提示词"
                placeholder={panel.mode === 'text' ? '描述文本主题、受众、渠道和语气' : panel.mode === 'image' ? '描述画面、风格、构图和光线' : '描述镜头运动、主体动作和节奏'}
                onChange={(event) => data.onUpdateGenerationPanel?.({ prompt: event.target.value })}
              />
              <div className="canvas-node-generator-controls">
                <select
                  aria-label="工作流或模型"
                  value={panel.workflowId}
                  onChange={(event) => data.onUpdateGenerationPanel?.({ workflowId: event.target.value })}
                >
                  {panel.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
                {panel.mode !== 'text' && (
                  <>
                    <select aria-label="画面比例" value={panel.aspectRatio} onChange={(event) => data.onUpdateGenerationPanel?.({ aspectRatio: event.target.value })}>
                      {['1:1', '4:3', '3:4', '16:9', '9:16'].map((ratio) => <option key={ratio} value={ratio}>{ratio}</option>)}
                    </select>
                    <select aria-label="清晰度" value={panel.quality} onChange={(event) => data.onUpdateGenerationPanel?.({ quality: event.target.value })}>
                      {['1K', '2K', '4K'].map((quality) => <option key={quality} value={quality}>{quality}</option>)}
                    </select>
                  </>
                )}
                <button
                  className="canvas-node-generator-submit"
                  type="button"
                  disabled={!panel.prompt.trim() || !panel.workflowId || (panel.mode === 'video' && !canGenerateVideo)}
                  onClick={() => data.onSubmitGeneration?.()}
                ><Sparkles aria-hidden="true" />生成</button>
              </div>
              {!panel.options.length && <small>请先在设置中添加对应工作流。</small>}
              {panel.mode === 'video' && !canGenerateVideo && <small>请先为节点导入参考图片，再生成视频。</small>}
            </>
          )}
        </section>
      )}
    </div>
  )
}

const nodeTypes = { creative: CreativeNodeCard }

function CreativeEdgePath({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  style,
  interactionWidth,
}: EdgeProps<CreativeEdge>) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  const isGenerating = data?.status === 'generating'
  return (
    <>
      <BaseEdge id={id} path={path} className="canvas-edge-line" style={style} interactionWidth={interactionWidth} />
      {isGenerating && <path d={path} pathLength={100} className="canvas-edge-generation-flow" />}
    </>
  )
}

const edgeTypes = { creative: CreativeEdgePath }

type CreativeCanvasProps = {
  projectId: string
  projectName: string
  assets: CanvasAsset[]
  generationOptions: CanvasGenerationOption[]
  onExit: () => void
  onRenameProject: (name: string) => void
  onProjectTouched: () => void
  onGenerateText: (prompt: string, sourceTitle: string) => Promise<CanvasAsset>
  onGenerateImage: (
    prompt: string,
    sourceTitle: string,
    workflowId?: string,
    imageUrl?: string,
    imageName?: string,
    mimeType?: string,
  ) => Promise<CanvasAsset>
  onGenerateVideo: (
    prompt: string,
    sourceTitle: string,
    imageUrl: string,
    imageName?: string,
    mimeType?: string,
    workflowId?: string,
  ) => Promise<CanvasAsset>
}

export default function CreativeCanvas({ projectId, projectName, assets, generationOptions, onExit, onRenameProject, onProjectTouched, onGenerateText, onGenerateImage, onGenerateVideo }: CreativeCanvasProps) {
  const fallbackNodes = useMemo(() => makeInitialNodes(), [])
  const nodesStorageKey = `${CANVAS_NODES_KEY}:${projectId}`
  const edgesStorageKey = `${CANVAS_EDGES_KEY}:${projectId}`
  const allowLegacyStorage = projectId === 'summer-drink'
  const [nodes, setNodes, onNodesChange] = useNodesState<CreativeNode>(
    readStoredNodes(nodesStorageKey, fallbackNodes, allowLegacyStorage),
  )
  const [edges, setEdges, onEdgesChange] = useEdgesState(
    readStoredEdges(edgesStorageKey, allowLegacyStorage),
  )
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([])
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<string[]>([])
  const [undoStack, setUndoStack] = useState<CanvasSnapshot[]>([])
  const [redoStack, setRedoStack] = useState<CanvasSnapshot[]>([])
  const [contextMenu, setContextMenu] = useState<CanvasMenu | null>(null)
  const [assetTrayOpen, setAssetTrayOpen] = useState(false)
  const [assetTargetNodeId, setAssetTargetNodeId] = useState<string | null>(null)
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null)
  const [mediaStatus, setMediaStatus] = useState('')
  const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null)
  const [generationDialog, setGenerationDialog] = useState<GenerationDialog | null>(null)
  const [canvasTool, setCanvasTool] = useState<'select' | 'pan'>('select')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const textFileInputRef = useRef<HTMLInputElement>(null)
  const replaceMediaNodeIdRef = useRef<string | null>(null)
  const requestedMediaKindRef = useRef<'image' | 'video' | 'audio' | null>(null)
  const textTargetNodeIdRef = useRef<string | null>(null)
  const mediaUrlsRef = useRef(new Map<string, string>())
  const flowInstanceRef = useRef<ReactFlowInstance<CreativeNode, CreativeEdge> | null>(null)
  const copiedNodesRef = useRef<CreativeNode[]>([])
  const nodesRef = useRef(nodes)
  const edgesRef = useRef(edges)
  const generatingSourceIdsRef = useRef(new Set<string>())
  const generationDraftsRef = useRef(new Map<string, Omit<GenerationDialog, 'nodeId'>>())
  const groupDragRef = useRef<{
    activeId: string
    memberIds: string[]
    startPosition: XYPosition
    originPositions: Record<string, XYPosition>
  } | null>(null)

  useEffect(() => { nodesRef.current = nodes }, [nodes])
  useEffect(() => { edgesRef.current = edges }, [edges])

  useEffect(() => {
    const nextIds = nodes.filter((node) => node.selected).map((node) => node.id)
    setSelectedNodeIds((currentIds) => (
      currentIds.length === nextIds.length && currentIds.every((id, index) => id === nextIds[index])
        ? currentIds
        : nextIds
    ))
  }, [nodes])

  useEffect(() => {
    const nextIds = edges.filter((edge) => edge.selected).map((edge) => edge.id)
    setSelectedEdgeIds((currentIds) => (
      currentIds.length === nextIds.length && currentIds.every((id, index) => id === nextIds[index])
        ? currentIds
        : nextIds
    ))
  }, [edges])

  useEffect(() => {
    window.localStorage.setItem(nodesStorageKey, JSON.stringify(serializeNodes(nodes)))
    onProjectTouched()
  }, [nodes, nodesStorageKey, onProjectTouched])

  useEffect(() => {
    window.localStorage.setItem(edgesStorageKey, JSON.stringify(edges))
    onProjectTouched()
  }, [edges, edgesStorageKey, onProjectTouched])

  useEffect(() => () => {
    mediaUrlsRef.current.forEach((url) => URL.revokeObjectURL(url))
    mediaUrlsRef.current.clear()
  }, [])

  useEffect(() => {
    let cancelled = false
    readCanvasMedia(projectId)
      .then((records) => {
        if (cancelled) return
        const recordsById = new Map(records.map((record) => [record.id, record]))
        setNodes((currentNodes) => currentNodes.map((node) => {
          if (!node.data.mediaId) return node
          const record = recordsById.get(node.data.mediaId)
          if (!record) return node
          const existingUrl = mediaUrlsRef.current.get(record.id)
          const mediaUrl = existingUrl ?? URL.createObjectURL(record.blob)
          if (!existingUrl) mediaUrlsRef.current.set(record.id, mediaUrl)
          return {
            ...node,
            data: {
              ...node.data,
              kind: record.kind,
              mediaName: record.name,
              mimeType: record.mimeType,
              imageUrl: record.kind === 'image' ? mediaUrl : undefined,
              videoUrl: record.kind === 'video' ? mediaUrl : undefined,
              audioUrl: record.kind === 'audio' ? mediaUrl : undefined,
            },
          }
        }))
      })
      .catch(() => setMediaStatus('媒体恢复失败，请重新选择文件'))
    return () => { cancelled = true }
  }, [projectId, setNodes])

  const recordSnapshot = useCallback(() => {
    const snapshot = { nodes: cloneNodes(nodesRef.current), edges: cloneEdges(edgesRef.current) }
    setUndoStack((current) => [...current.slice(-(MAX_UNDO_STEPS - 1)), snapshot])
    setRedoStack([])
  }, [])

  const undo = useCallback(() => {
    setUndoStack((current) => {
      const previous = current.at(-1)
      if (!previous) return current
      setRedoStack((redoItems) => [...redoItems, { nodes: cloneNodes(nodesRef.current), edges: cloneEdges(edgesRef.current) }])
      setNodes(cloneNodes(previous.nodes))
      setEdges(cloneEdges(previous.edges))
      setSelectedNodeIds([])
      setSelectedEdgeIds([])
      setEditingNodeId(null)
      return current.slice(0, -1)
    })
  }, [setEdges, setNodes])

  const redo = useCallback(() => {
    setRedoStack((current) => {
      const next = current.at(-1)
      if (!next) return current
      setUndoStack((undoItems) => [...undoItems, { nodes: cloneNodes(nodesRef.current), edges: cloneEdges(edgesRef.current) }])
      setNodes(cloneNodes(next.nodes))
      setEdges(cloneEdges(next.edges))
      setSelectedNodeIds([])
      setSelectedEdgeIds([])
      setEditingNodeId(null)
      return current.slice(0, -1)
    })
  }, [setEdges, setNodes])

  const selectOnly = useCallback((ids: string[]) => {
    const selectedIds = new Set(ids)
    setNodes((currentNodes) => currentNodes.map((node) => ({ ...node, selected: selectedIds.has(node.id) })))
    setEdges((currentEdges) => currentEdges.map((edge) => ({ ...edge, selected: false })))
    setSelectedNodeIds(ids)
    setSelectedEdgeIds([])
  }, [setEdges, setNodes])

  const selectEdge = useCallback((edgeId: string, additive: boolean) => {
    const nextIds = additive
      ? selectedEdgeIds.includes(edgeId)
        ? selectedEdgeIds.filter((id) => id !== edgeId)
        : [...selectedEdgeIds, edgeId]
      : [edgeId]
    const selectedIds = new Set(nextIds)
    setNodes((currentNodes) => currentNodes.map((node) => ({ ...node, selected: false })))
    setEdges((currentEdges) => currentEdges.map((edge) => ({ ...edge, selected: selectedIds.has(edge.id) })))
    setSelectedNodeIds([])
    setSelectedEdgeIds(nextIds)
  }, [selectedEdgeIds, setEdges, setNodes])

  const addNode = useCallback((kind: CreativeNodeKind, position?: XYPosition) => {
    recordSnapshot()
    const id = `${kind}-${Date.now()}`
    const nextPosition = position ?? flowInstanceRef.current?.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    }) ?? { x: 320, y: 180 }
    setNodes((currentNodes) => [
      ...currentNodes.map((node) => ({ ...node, selected: false })),
      { id, type: 'creative', selected: true, position: nextPosition, style: makeNodeStyle(kind), data: makeNodeData(kind) },
    ])
    setSelectedNodeIds([id])
    setEditingNodeId(null)
    setContextMenu(null)
  }, [recordSnapshot, setNodes])

  const addAssetNode = useCallback((asset: CanvasAsset, position?: XYPosition) => {
    recordSnapshot()
    if (assetTargetNodeId) {
      setNodes((currentNodes) => currentNodes.map((node) => node.id === assetTargetNodeId ? {
        ...node,
        data: {
          ...node.data,
          kind: asset.type,
          title: asset.title,
          body: asset.prompt,
          imageUrl: asset.type === 'image' ? asset.url : undefined,
          videoUrl: asset.type === 'video' ? asset.url : undefined,
          audioUrl: asset.type === 'audio' ? asset.url : undefined,
        },
      } : node))
      setSelectedNodeIds([assetTargetNodeId])
      setAssetTargetNodeId(null)
      setAssetTrayOpen(false)
      return
    }
    const id = `asset-drop-${asset.id}-${Date.now()}`
    const nextPosition = position ?? flowInstanceRef.current?.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    }) ?? { x: 420, y: 200 }
    setNodes((currentNodes) => [
      ...currentNodes.map((node) => ({ ...node, selected: false })),
      {
        id,
        type: 'creative',
        selected: true,
        position: nextPosition,
        data: {
          kind: asset.type,
          title: asset.title,
          body: asset.prompt,
          imageUrl: asset.type === 'image' ? asset.url : undefined,
          videoUrl: asset.type === 'video' ? asset.url : undefined,
          audioUrl: asset.type === 'audio' ? asset.url : undefined,
        },
      },
    ])
    setSelectedNodeIds([id])
    setAssetTrayOpen(false)
  }, [assetTargetNodeId, recordSnapshot, setNodes])

  const deleteNodes = useCallback((ids = selectedNodeIds) => {
    if (!ids.length) return
    recordSnapshot()
    const selectedIds = new Set(ids)
    setNodes((currentNodes) => currentNodes.filter((node) => !selectedIds.has(node.id)))
    setEdges((currentEdges) => currentEdges.filter((edge) => !selectedIds.has(edge.source) && !selectedIds.has(edge.target)))
    setSelectedNodeIds([])
    setSelectedEdgeIds([])
    setEditingNodeId(null)
    setContextMenu(null)
  }, [recordSnapshot, selectedNodeIds, setEdges, setNodes])

  const deleteEdges = useCallback((ids = selectedEdgeIds) => {
    if (!ids.length) return
    recordSnapshot()
    setEdges((currentEdges) => removeCanvasEdges(currentEdges, ids))
    setSelectedEdgeIds([])
    setContextMenu(null)
  }, [recordSnapshot, selectedEdgeIds, setEdges])

  const copyNodes = useCallback((ids = selectedNodeIds) => {
    const selectedIds = new Set(ids)
    copiedNodesRef.current = cloneNodes(nodesRef.current.filter((node) => selectedIds.has(node.id)))
    setContextMenu(null)
  }, [selectedNodeIds])

  const pasteNodes = useCallback((position?: XYPosition) => {
    const copiedNodes = copiedNodesRef.current
    if (!copiedNodes.length) return
    recordSnapshot()
    const stamp = Date.now()
    const firstPosition = copiedNodes[0]?.position ?? { x: 0, y: 0 }
    const pastedNodes = copiedNodes.map((node, index): CreativeNode => ({
      ...node,
      id: `copy-${stamp}-${index}`,
      selected: true,
      position: position
        ? { x: position.x + node.position.x - firstPosition.x, y: position.y + node.position.y - firstPosition.y }
        : { x: node.position.x + 36, y: node.position.y + 36 },
      data: { ...node.data },
    }))
    setNodes((currentNodes) => [
      ...currentNodes.map((node) => ({ ...node, selected: false })),
      ...pastedNodes,
    ])
    setSelectedNodeIds(pastedNodes.map((node) => node.id))
    setContextMenu(null)
  }, [recordSnapshot, setNodes])

  const duplicateNodes = useCallback((ids = selectedNodeIds) => {
    copyNodes(ids)
    window.requestAnimationFrame(() => pasteNodes())
  }, [copyNodes, pasteNodes, selectedNodeIds])

  const arrangeCanvas = useCallback(() => {
    recordSnapshot()
    setNodes((currentNodes) => currentNodes.map((node, index) => ({
      ...node,
      position: {
        x: 60 + (index % 3) * 330,
        y: 60 + Math.floor(index / 3) * 300,
      },
    })))
    window.requestAnimationFrame(() => {
      void flowInstanceRef.current?.fitView({ padding: 0.14, duration: 260 })
    })
  }, [recordSnapshot, setNodes])

  const alignSelected = useCallback((direction: 'horizontal' | 'vertical') => {
    if (selectedNodeIds.length < 2) return
    recordSnapshot()
    const selectedIds = new Set(selectedNodeIds)
    const anchor = nodesRef.current.find((node) => selectedIds.has(node.id))
    if (!anchor) return
    setNodes((currentNodes) => currentNodes.map((node) => {
      if (!selectedIds.has(node.id)) return node
      return {
        ...node,
        position: direction === 'horizontal'
          ? { ...node.position, y: anchor.position.y }
          : { ...node.position, x: anchor.position.x },
      }
    }))
    setContextMenu(null)
  }, [recordSnapshot, selectedNodeIds, setNodes])

  const groupSelectedNodes = useCallback(() => {
    if (selectedNodeIds.length < 2) return
    recordSnapshot()
    const groupId = `group-${Date.now()}`
    setNodes((currentNodes) => assignCanvasGroup(currentNodes, selectedNodeIds, groupId))
  }, [recordSnapshot, selectedNodeIds, setNodes])

  const ungroupSelectedNodes = useCallback(() => {
    const selectedIds = new Set(selectedNodeIds)
    const groupIds = Array.from(new Set(nodesRef.current
      .filter((node) => selectedIds.has(node.id))
      .map((node) => node.data.groupId)
      .filter((groupId): groupId is string => Boolean(groupId))))
    if (!groupIds.length) return
    recordSnapshot()
    setNodes((currentNodes) => clearCanvasGroups(currentNodes, groupIds))
  }, [recordSnapshot, selectedNodeIds, setNodes])

  const moveLayer = useCallback((nodeId: string, direction: 'front' | 'back') => {
    recordSnapshot()
    const zIndexes = nodesRef.current.map((node) => node.zIndex ?? 0)
    const nextZIndex = direction === 'front' ? Math.max(...zIndexes, 0) + 1 : Math.min(...zIndexes, 0) - 1
    setNodes((currentNodes) => currentNodes.map((node) => (
      node.id === nodeId ? { ...node, zIndex: nextZIndex } : node
    )))
    setContextMenu(null)
  }, [recordSnapshot, setNodes])

  const generateTextFromNode = useCallback(async (nodeId: string, promptOverride?: string) => {
    const source = nodesRef.current.find((node) => node.id === nodeId)
    if (!source || generatingSourceIdsRef.current.has(nodeId)) return
    const prompt = promptOverride?.trim() || source.data.body.trim() || source.data.title.trim()
    if (!prompt) return
    generatingSourceIdsRef.current.add(nodeId)
    recordSnapshot()
    setNodes((currentNodes) => currentNodes.map((node) => node.id === nodeId ? {
      ...node,
      data: { ...node.data, generationState: 'generating', generationError: undefined },
    } : node))
    try {
      const result = await onGenerateText(prompt, source.data.title)
      setNodes((currentNodes) => currentNodes.map((node) => node.id === nodeId ? {
        ...node,
        data: {
          ...node.data,
          kind: 'text',
          title: result.title,
          body: result.prompt,
          generationState: undefined,
          generationError: undefined,
        },
      } : node))
    } catch (error) {
      const message = error instanceof Error ? error.message : '文本生成失败，请稍后重试。'
      setNodes((currentNodes) => currentNodes.map((node) => node.id === nodeId ? {
        ...node,
        data: { ...node.data, generationState: 'failed', generationError: message },
      } : node))
    } finally {
      generatingSourceIdsRef.current.delete(nodeId)
    }
  }, [onGenerateText, recordSnapshot, setNodes])

  const generateImageFromNode = useCallback(async (nodeId: string, promptOverride?: string, workflowId?: string) => {
    const source = nodesRef.current.find((node) => node.id === nodeId)
    if (!source || ['video', 'audio', 'asset', 'edit'].includes(source.data.kind) || generatingSourceIdsRef.current.has(nodeId)) return
    const prompt = promptOverride?.trim() || source.data.body.trim() || source.data.title.trim()
    if (!prompt) return
    generatingSourceIdsRef.current.add(nodeId)
    recordSnapshot()
    const stamp = Date.now()
    const resultId = `task-${stamp}`
    const edgeId = `edge-${nodeId}-${resultId}`
    const optionLabel = generationOptions.find((option) => option.id === workflowId)?.label ?? '生成服务'
    setNodes((currentNodes) => [
      ...currentNodes.map((node) => ({ ...node, selected: false })),
      {
        id: resultId,
        type: 'creative',
        selected: true,
        position: { x: source.position.x + 330, y: source.position.y + 40 },
        data: {
          kind: 'task',
          title: '正在生成图片',
          body: `正在将“${source.data.title}”提交到 ${optionLabel}…`,
          generationState: 'generating',
        },
      },
    ])
    setEdges((currentEdges) => addEdge({
      id: edgeId,
      type: 'creative',
      source: nodeId,
      target: resultId,
      data: { status: 'generating' },
    }, currentEdges))
    setSelectedNodeIds([resultId])
    setContextMenu(null)
    try {
      const result = await onGenerateImage(
        prompt,
        source.data.title,
        workflowId,
        source.data.imageUrl,
        source.data.mediaName,
        source.data.mimeType,
      )
      setNodes((currentNodes) => currentNodes.map((node) => (
        node.id === resultId
          ? {
              ...node,
              data: {
                kind: 'image',
                title: result.title,
                body: result.prompt,
                imageUrl: result.url,
              },
            }
          : node
      )))
      setEdges((currentEdges) => setCanvasEdgeStatus(currentEdges, edgeId, 'idle'))
    } catch (error) {
      const message = error instanceof Error ? error.message : '图片生成失败，请稍后重试。'
      setNodes((currentNodes) => currentNodes.map((node) => (
        node.id === resultId
          ? {
              ...node,
              data: {
                kind: 'task',
                title: '图片生成失败',
                body: '请检查连接设置或工作流配置后重试。',
                generationState: 'failed',
                generationError: message,
              },
            }
          : node
      )))
      setEdges((currentEdges) => setCanvasEdgeStatus(currentEdges, edgeId, 'idle'))
    } finally {
      generatingSourceIdsRef.current.delete(nodeId)
    }
  }, [generationOptions, onGenerateImage, recordSnapshot, setEdges, setNodes])

  const generateVideoFromNode = useCallback(async (nodeId: string, promptOverride?: string, workflowId?: string) => {
    const source = nodesRef.current.find((node) => node.id === nodeId)
    const reference = getVideoReference(nodesRef.current, edgesRef.current, nodeId)
    if (!source || !reference?.data.imageUrl || generatingSourceIdsRef.current.has(nodeId)) return
    const prompt = promptOverride?.trim() || source.data.body.trim() || '保持主体一致，让画面自然运动，镜头平稳推进。'
    generatingSourceIdsRef.current.add(nodeId)
    recordSnapshot()
    const stamp = Date.now()
    const resultId = `video-task-${stamp}`
    const edgeId = `edge-${nodeId}-${resultId}`
    const optionLabel = generationOptions.find((option) => option.id === workflowId)?.label ?? 'RunningHub'
    setNodes((currentNodes) => [
      ...currentNodes.map((node) => ({ ...node, selected: false })),
      {
        id: resultId,
        type: 'creative',
        selected: true,
        position: { x: source.position.x + 330, y: source.position.y + 40 },
        data: {
          kind: 'task',
          title: '正在生成视频',
          body: `正在将“${source.data.title}”提交到 ${optionLabel}…`,
          generationState: 'generating',
        },
      },
    ])
    setEdges((currentEdges) => addEdge({
      id: edgeId,
      type: 'creative',
      source: nodeId,
      target: resultId,
      data: { status: 'generating' },
    }, currentEdges))
    setSelectedNodeIds([resultId])
    setContextMenu(null)
    try {
      const result = await onGenerateVideo(
        prompt,
        source.data.title,
        reference.data.imageUrl,
        reference.data.mediaName,
        reference.data.mimeType,
        workflowId,
      )
      setNodes((currentNodes) => currentNodes.map((node) => (
        node.id === resultId
          ? {
              ...node,
              data: {
                kind: 'video',
                title: result.title,
                body: result.prompt,
                videoUrl: result.url,
              },
            }
          : node
      )))
      setEdges((currentEdges) => setCanvasEdgeStatus(currentEdges, edgeId, 'idle'))
    } catch (error) {
      const message = error instanceof Error ? error.message : '视频生成失败，请稍后重试。'
      setNodes((currentNodes) => currentNodes.map((node) => (
        node.id === resultId
          ? {
              ...node,
              data: {
                kind: 'task',
                title: '视频生成失败',
                body: '请检查参考图片、连接设置或工作流配置后重试。',
                generationState: 'failed',
                generationError: message,
              },
            }
          : node
      )))
      setEdges((currentEdges) => setCanvasEdgeStatus(currentEdges, edgeId, 'idle'))
    } finally {
      generatingSourceIdsRef.current.delete(nodeId)
    }
  }, [generationOptions, onGenerateVideo, recordSnapshot, setEdges, setNodes])

  const openGenerationDialog = useCallback((nodeId: string, mode: CanvasGenerationMode) => {
    const source = nodesRef.current.find((node) => node.id === nodeId)
    if (!source) return
    const options = getGenerationOptions(generationOptions, mode)
    const linkedPrompt = getLinkedText(nodesRef.current, edgesRef.current, nodeId)
    const saved = generationDraftsRef.current.get(nodeId)
    const next: GenerationDialog = saved
      ? {
          nodeId,
          ...saved,
          mode,
          workflowId: saved.mode === mode ? saved.workflowId : options[0]?.id ?? '',
          linkedPrompt,
          prompt: linkedPrompt && !saved.promptTouched ? linkedPrompt : saved.prompt,
        }
      : {
          nodeId,
          mode,
          prompt: linkedPrompt || source.data.body.trim() || (mode === 'video'
            ? '保持主体一致，让画面自然运动，镜头平稳推进。'
            : source.data.title),
          workflowId: options[0]?.id ?? '',
          aspectRatio: '16:9',
          quality: '1K',
          collapsed: false,
          linkedPrompt,
          promptTouched: false,
        }
    generationDraftsRef.current.set(nodeId, toGenerationDraft(next))
    setGenerationDialog(next)
    setContextMenu(null)
  }, [generationOptions])

  const updateGenerationDialog = useCallback((patch: Partial<Omit<GenerationDialog, 'nodeId'>>) => {
    setGenerationDialog((current) => {
      if (!current) return current
      const promptTouched = patch.prompt !== undefined ? true : current.promptTouched
      if (patch.mode && patch.mode !== current.mode) {
        const options = getGenerationOptions(generationOptions, patch.mode)
        const next = { ...current, ...patch, workflowId: options[0]?.id ?? '', promptTouched }
        generationDraftsRef.current.set(current.nodeId, toGenerationDraft(next))
        return next
      }
      const next = { ...current, ...patch, promptTouched }
      generationDraftsRef.current.set(current.nodeId, toGenerationDraft(next))
      return next
    })
  }, [generationOptions])

  const submitGenerationDialog = useCallback(() => {
    if (!generationDialog) return
    const { nodeId, mode, prompt, workflowId, linkedPrompt } = generationDialog
    const effectivePrompt = linkedPrompt && !prompt.includes(linkedPrompt)
      ? `${linkedPrompt}\n\n${prompt}`
      : prompt
    setGenerationDialog(null)
    if (mode === 'text') void generateTextFromNode(nodeId, effectivePrompt)
    else if (mode === 'video') void generateVideoFromNode(nodeId, effectivePrompt, workflowId)
    else void generateImageFromNode(nodeId, effectivePrompt, workflowId)
  }, [generateImageFromNode, generateTextFromNode, generateVideoFromNode, generationDialog])

  const updateNodeById = useCallback((nodeId: string, patch: Partial<Pick<CreativeNodeData, 'title' | 'body'>>) => {
    setNodes((currentNodes) => currentNodes.map((node) => (
      node.id === nodeId ? { ...node, data: { ...node.data, ...patch } } : node
    )))
  }, [setNodes])

  const openMediaPicker = useCallback((replaceNodeId?: string, kind?: 'image' | 'video' | 'audio') => {
    replaceMediaNodeIdRef.current = replaceNodeId ?? null
    requestedMediaKindRef.current = kind ?? null
    fileInputRef.current?.click()
  }, [])

  const openTextPicker = useCallback((nodeId: string) => {
    textTargetNodeIdRef.current = nodeId
    textFileInputRef.current?.click()
  }, [])

  const openAssetTray = useCallback((nodeId?: string) => {
    setAssetTargetNodeId(nodeId ?? null)
    setAssetTrayOpen(true)
    setContextMenu(null)
  }, [])

  const selectNode = useCallback((nodeId: string, additive: boolean) => {
    if (!additive) {
      const groupedIds = getCanvasGroupMemberIds(nodesRef.current, nodeId)
      selectOnly(groupedIds.length > 1 ? groupedIds : [nodeId])
      return
    }
    const selectedIds = nodesRef.current.filter((node) => node.selected).map((node) => node.id)
    const nextIds = selectedIds.includes(nodeId)
      ? selectedIds.filter((id) => id !== nodeId)
      : [...selectedIds, nodeId]
    selectOnly(nextIds)
  }, [selectOnly])

  const handleNodeDragStart = useCallback<OnNodeDrag<CreativeNode>>((_, node) => {
    recordSnapshot()
    if (!node.data.groupId) {
      groupDragRef.current = null
      return
    }
    const memberIds = getCanvasGroupMemberIds(nodesRef.current, node.id)
    const memberSet = new Set(memberIds)
    groupDragRef.current = {
      activeId: node.id,
      memberIds,
      startPosition: { ...node.position },
      originPositions: Object.fromEntries(nodesRef.current
        .filter((currentNode) => memberSet.has(currentNode.id))
        .map((currentNode) => [currentNode.id, { ...currentNode.position }])),
    }
    selectOnly(memberIds)
  }, [recordSnapshot, selectOnly])

  const handleNodeDrag = useCallback<OnNodeDrag<CreativeNode>>((_, node) => {
    const groupDrag = groupDragRef.current
    if (!groupDrag || groupDrag.activeId !== node.id) return
    const delta = {
      x: node.position.x - groupDrag.startPosition.x,
      y: node.position.y - groupDrag.startPosition.y,
    }
    setNodes((currentNodes) => translateCanvasNodes(
      currentNodes,
      groupDrag.memberIds,
      groupDrag.originPositions,
      delta,
    ))
  }, [setNodes])

  const displayNodes = useMemo(() => nodes.map((node): CreativeNode => ({
    ...node,
    data: {
      ...node.data,
      isEditing: editingNodeId === node.id,
      onUpdate: (patch) => updateNodeById(node.id, patch),
      onFinishEditing: () => setEditingNodeId(null),
      onSelect: (additive) => selectNode(node.id, additive),
      onStartEditing: () => {
        recordSnapshot()
        selectOnly([node.id])
        setEditingNodeId(node.id)
      },
      onResizeStart: recordSnapshot,
      onImportText: () => openTextPicker(node.id),
      onOpenMedia: (kind) => openMediaPicker(node.id, kind),
      onOpenAssets: () => openAssetTray(node.id),
      onOpenGenerator: (mode) => openGenerationDialog(node.id, mode),
      hasVideoReference: Boolean(getVideoReference(nodes, edges, node.id)?.data.imageUrl),
      generationPanel: generationDialog?.nodeId === node.id
        ? { ...generationDialog, options: getGenerationOptions(generationOptions, generationDialog.mode) }
        : undefined,
      onUpdateGenerationPanel: updateGenerationDialog,
      onSubmitGeneration: submitGenerationDialog,
      onCloseGeneration: () => setGenerationDialog(null),
      isPanTool: canvasTool === 'pan',
    },
  })), [canvasTool, edges, editingNodeId, generationDialog, generationOptions, nodes, openAssetTray, openGenerationDialog, openMediaPicker, openTextPicker, recordSnapshot, selectNode, selectOnly, submitGenerationDialog, updateGenerationDialog, updateNodeById])

  const onConnect = useCallback((connection: Connection) => {
    recordSnapshot()
    setEdges((currentEdges) => addEdge({
      ...connection,
      type: 'creative',
      data: { status: 'idle' },
    }, currentEdges))
  }, [recordSnapshot, setEdges])

  const handleConnectEnd = useCallback<OnConnectEnd>((_, connectionState) => {
    if (connectionState.isValid || connectionState.toNode || connectionState.fromHandle?.type !== 'source' || !connectionState.pointer) return
    const pointer = connectionState.pointer
    const position = flowInstanceRef.current?.screenToFlowPosition(pointer) ?? pointer
    setPendingConnection({
      sourceNodeId: connectionState.fromNode.id,
      sourceHandle: connectionState.fromHandle.id ?? null,
      position,
      x: Math.min(pointer.x, window.innerWidth - 220),
      y: Math.min(pointer.y, window.innerHeight - 300),
    })
    setContextMenu(null)
  }, [])

  const createConnectedNode = useCallback((kind: CreativeNodeKind) => {
    if (!pendingConnection) return
    recordSnapshot()
    const id = `${kind}-${Date.now()}`
    setNodes((currentNodes) => [
      ...currentNodes.map((node) => ({ ...node, selected: false })),
      { id, type: 'creative', selected: true, position: pendingConnection.position, style: makeNodeStyle(kind), data: makeNodeData(kind) },
    ])
    setEdges((currentEdges) => addEdge({
      id: `edge-${pendingConnection.sourceNodeId}-${id}`,
      source: pendingConnection.sourceNodeId,
      sourceHandle: pendingConnection.sourceHandle,
      target: id,
      type: 'creative',
      data: { status: 'idle' },
    }, currentEdges))
    setSelectedNodeIds([id])
    setSelectedEdgeIds([])
    setEditingNodeId(null)
    setPendingConnection(null)
  }, [pendingConnection, recordSnapshot, setEdges, setNodes])

  const openPaneMenu = useCallback((event: ContextMenuEvent) => {
    event.preventDefault()
    const position = flowInstanceRef.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      ?? { x: 0, y: 0 }
    setContextMenu({
      kind: 'pane',
      x: Math.min(event.clientX, window.innerWidth - 218),
      y: Math.min(event.clientY, window.innerHeight - 310),
      position,
    })
    setEditingNodeId(null)
  }, [])

  const openNodeMenu = useCallback((event: ContextMenuEvent, node: CreativeNode) => {
    event.preventDefault()
    if (!selectedNodeIds.includes(node.id)) selectOnly([node.id])
    setContextMenu({
      kind: 'node',
      nodeId: node.id,
      x: Math.min(event.clientX, window.innerWidth - 218),
      y: Math.min(event.clientY, window.innerHeight - 360),
      position: node.position,
    })
    setEditingNodeId(null)
  }, [selectOnly, selectedNodeIds])

  const openEdgeMenu = useCallback((event: ContextMenuEvent, edge: Edge) => {
    event.preventDefault()
    selectEdge(edge.id, false)
    setContextMenu({
      kind: 'edge',
      edgeId: edge.id,
      x: Math.min(event.clientX, window.innerWidth - 218),
      y: Math.min(event.clientY, window.innerHeight - 150),
      position: { x: 0, y: 0 },
    })
    setEditingNodeId(null)
  }, [selectEdge])

  const handleDrop = useCallback((event: ReactDragEvent) => {
    event.preventDefault()
    const assetId = event.dataTransfer.getData(ASSET_DRAG_TYPE)
    const asset = assets.find((item) => item.id === assetId)
    if (!asset) return
    const position = flowInstanceRef.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY })
    addAssetNode(asset, position)
  }, [addAssetNode, assets])

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.matches('input, textarea, [contenteditable="true"]')) return
      const modifier = event.ctrlKey || event.metaKey
      if (modifier && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      } else if (modifier && event.key.toLowerCase() === 'y') {
        event.preventDefault()
        redo()
      } else if (modifier && event.key.toLowerCase() === 'c') {
        event.preventDefault()
        copyNodes()
      } else if (modifier && event.key.toLowerCase() === 'v') {
        event.preventDefault()
        pasteNodes()
      } else if (modifier && event.key.toLowerCase() === 'd') {
        event.preventDefault()
        duplicateNodes()
      } else if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault()
        if (selectedEdgeIds.length) deleteEdges()
        else deleteNodes()
      } else if (event.key === 'Escape') {
        setContextMenu(null)
        setPendingConnection(null)
        setEditingNodeId(null)
      } else if (!modifier && event.key.toLowerCase() === 'v') {
        setCanvasTool('select')
      }
    }
    window.addEventListener('keydown', handleKeyboard)
    return () => window.removeEventListener('keydown', handleKeyboard)
  }, [copyNodes, deleteEdges, deleteNodes, duplicateNodes, pasteNodes, redo, selectedEdgeIds.length, undo])

  const createMediaNode = useCallback((record: CanvasMediaRecord, index: number): CreativeNode => {
    const currentUrl = mediaUrlsRef.current.get(record.id)
    const mediaUrl = currentUrl ?? URL.createObjectURL(record.blob)
    if (!currentUrl) mediaUrlsRef.current.set(record.id, mediaUrl)
    const basePosition = flowInstanceRef.current?.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    }) ?? { x: 420, y: 200 }
    return {
      id: `media-${record.id}`,
      type: 'creative',
      selected: true,
      position: { x: basePosition.x + index * 42, y: basePosition.y + index * 42 },
      data: {
        kind: record.kind,
        title: record.name.replace(/\.[^.]+$/, ''),
        body: record.kind === 'image' ? '本地上传的图片素材' : record.kind === 'video' ? '本地上传的视频素材' : '本地上传的音频素材',
        mediaId: record.id,
        mediaName: record.name,
        mimeType: record.mimeType,
        imageUrl: record.kind === 'image' ? mediaUrl : undefined,
        videoUrl: record.kind === 'video' ? mediaUrl : undefined,
        audioUrl: record.kind === 'audio' ? mediaUrl : undefined,
      },
    }
  }, [])

  const handleMediaUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length) return
    const requestedKind = requestedMediaKindRef.current
    requestedMediaKindRef.current = null
    const supportedFiles = files.filter((file) => {
      const kind = getCanvasMediaKind(file)
      return kind && (!requestedKind || kind === requestedKind) && file.size <= MAX_MEDIA_FILE_SIZE
    })
    if (!supportedFiles.length) {
      setMediaStatus('请选择类型匹配且不超过 200MB 的媒体文件')
      return
    }

    const replaceNodeId = replaceMediaNodeIdRef.current
    replaceMediaNodeIdRef.current = null
    setMediaStatus('正在保存媒体…')
    try {
      recordSnapshot()
      if (replaceNodeId) {
        const targetNode = nodesRef.current.find((node) => node.id === replaceNodeId)
        const record = await saveCanvasMedia(projectId, supportedFiles[0], targetNode?.data.mediaId)
        const oldUrl = mediaUrlsRef.current.get(record.id)
        if (oldUrl) URL.revokeObjectURL(oldUrl)
        const mediaUrl = URL.createObjectURL(record.blob)
        mediaUrlsRef.current.set(record.id, mediaUrl)
        setNodes((currentNodes) => currentNodes.map((node) => node.id === replaceNodeId ? {
          ...node,
          data: {
            ...node.data,
            kind: targetNode?.data.kind === 'edit' && record.kind === 'video' ? 'edit' : record.kind,
            title: record.name.replace(/\.[^.]+$/, ''),
            body: targetNode?.data.kind === 'edit' ? '视频粗剪草稿' : record.kind === 'image' ? '本地上传的图片素材' : record.kind === 'video' ? '本地上传的视频素材' : '本地上传的音频素材',
            mediaId: record.id,
            mediaName: record.name,
            mimeType: record.mimeType,
            imageUrl: record.kind === 'image' ? mediaUrl : undefined,
            videoUrl: record.kind === 'video' ? mediaUrl : undefined,
            audioUrl: record.kind === 'audio' ? mediaUrl : undefined,
          },
        } : node))
        setMediaStatus('媒体已替换并保存')
        return
      }

      const records = await Promise.all(supportedFiles.map((file) => saveCanvasMedia(projectId, file)))
      const newNodes = records.map(createMediaNode)
      setNodes((currentNodes) => [
        ...currentNodes.map((node) => ({ ...node, selected: false })),
        ...newNodes,
      ])
      setSelectedNodeIds(newNodes.map((node) => node.id))
      setMediaStatus(`已添加 ${newNodes.length} 个媒体节点`)
    } catch {
      setMediaStatus('媒体保存失败，可能是浏览器存储空间不足')
    }
  }

  const handleTextImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    const targetNodeId = textTargetNodeIdRef.current
    textTargetNodeIdRef.current = null
    if (!file || !targetNodeId) return
    try {
      const content = await file.text()
      recordSnapshot()
      setNodes((currentNodes) => currentNodes.map((node) => node.id === targetNodeId ? {
        ...node,
        data: {
          ...node.data,
          kind: 'text',
          title: file.name.replace(/\.[^.]+$/, '') || '导入文本',
          body: content,
        },
      } : node))
      setMediaStatus('文本已导入')
    } catch {
      setMediaStatus('文本读取失败，请使用 TXT 或 Markdown 文件')
    }
  }

  const clearCanvas = () => {
    if (!nodes.length && !edges.length) return
    recordSnapshot()
    setNodes([])
    setEdges([])
    setSelectedNodeIds([])
    setSelectedEdgeIds([])
    setContextMenu(null)
    setGenerationDialog(null)
    setMediaStatus('画布已清空，可使用撤销恢复')
  }

  const contextNodeId = contextMenu?.nodeId
  const contextEdgeId = contextMenu?.edgeId
  return (
    <section className="creative-canvas" aria-label="自由创作画布">
      <header className="canvas-toolbar">
        <div className="canvas-toolbar-title">
          <button className="canvas-back-button" type="button" onClick={onExit} aria-label="返回工作台" title="返回工作台"><ArrowLeft aria-hidden="true" /></button>
          <div>
            <input className="canvas-project-name" value={projectName} onChange={(event) => onRenameProject(event.target.value)} onBlur={(event) => onRenameProject(event.target.value)} aria-label="项目名称" />
            <small><span className="canvas-live-dot" />已自动保存 · 右键打开菜单</small>
          </div>
        </div>
        <div className="canvas-toolbar-actions">
          <button type="button" disabled={!undoStack.length} onClick={undo} aria-label="撤销" title="撤销 Ctrl+Z"><Undo2 aria-hidden="true" /></button>
          <button type="button" disabled={!redoStack.length} onClick={redo} aria-label="重做" title="重做 Ctrl+Shift+Z"><Redo2 aria-hidden="true" /></button>
          <button className="is-danger" type="button" disabled={!selectedNodeIds.length && !selectedEdgeIds.length} onClick={() => selectedEdgeIds.length ? deleteEdges() : deleteNodes()}><Trash2 aria-hidden="true" />删除</button>
          <button className="is-danger" type="button" disabled={!nodes.length && !edges.length} onClick={clearCanvas}><Trash2 aria-hidden="true" />清空画布</button>
          <button type="button" onClick={arrangeCanvas}><LayoutGrid aria-hidden="true" />自动整理</button>
          {mediaStatus && <span className="canvas-media-status" role="status">{mediaStatus}</span>}
        </div>
      </header>
      <input ref={fileInputRef} className="canvas-file-input" type="file" accept="image/*,video/*,audio/*" multiple onChange={handleMediaUpload} />
      <input ref={textFileInputRef} className="canvas-file-input" type="file" accept=".txt,.md,text/plain,text/markdown" onChange={handleTextImport} />
      <div className={`canvas-surface is-tool-${canvasTool}`}>
        <ReactFlow
          nodes={displayNodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onConnectEnd={handleConnectEnd}
          onEdgeClick={(event, edge) => selectEdge(edge.id, event.ctrlKey || event.metaKey || event.shiftKey)}
          onSelectionStart={() => {
            setContextMenu(null)
            setPendingConnection(null)
            setGenerationDialog(null)
          }}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={() => { groupDragRef.current = null }}
          onNodeContextMenu={openNodeMenu}
          onEdgeContextMenu={openEdgeMenu}
          onPaneContextMenu={openPaneMenu}
          onPaneClick={() => { selectOnly([]); setContextMenu(null); setPendingConnection(null); setGenerationDialog(null) }}
          onDrop={handleDrop}
          onDragOver={(event) => {
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }}
          onInit={(instance) => { flowInstanceRef.current = instance }}
          elementsSelectable={canvasTool === 'select'}
          nodesDraggable={canvasTool === 'select'}
          selectionOnDrag={canvasTool === 'select'}
          selectionMode={SelectionMode.Partial}
          selectionKeyCode={null}
          multiSelectionKeyCode={['Control', 'Meta', 'Shift']}
          panOnDrag={canvasTool === 'pan'}
          panActivationKeyCode="Space"
          deleteKeyCode={null}
          fitView
          minZoom={0.2}
          maxZoom={2.4}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="rgba(255,255,255,.14)" />
          <MiniMap nodeColor="#e58ab8" maskColor="rgba(4,5,10,.72)" />
          <Controls showInteractive={false} />
        </ReactFlow>

        <div className="canvas-tool-switcher" role="toolbar" aria-label="画布工具">
          <button
            className={canvasTool === 'select' ? 'is-active' : ''}
            type="button"
            onClick={() => setCanvasTool('select')}
            aria-label="选择工具"
            title="选择工具（V）"
          ><MousePointer2 aria-hidden="true" /></button>
          <button
            className={canvasTool === 'pan' ? 'is-active' : ''}
            type="button"
            onClick={() => setCanvasTool('pan')}
            aria-label="拖手工具"
            title="拖手工具（空格可临时拖动）"
          ><Hand aria-hidden="true" /></button>
        </div>

        {assetTrayOpen && (
          <aside className="canvas-asset-tray" aria-label="项目资产">
            <div><strong>项目资产</strong><button type="button" onClick={() => { setAssetTrayOpen(false); setAssetTargetNodeId(null) }} aria-label="关闭项目资产"><X aria-hidden="true" /></button></div>
            <p>{assetTargetNodeId ? '选择后会放入当前节点' : '拖到画布，或点击快速添加'}</p>
            <div>
              {assets.map((asset) => (
                <button
                  type="button"
                  draggable
                  key={asset.id}
                  onDragStart={(event) => {
                    event.dataTransfer.setData(ASSET_DRAG_TYPE, asset.id)
                    event.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => addAssetNode(asset)}
                >
                  <span>{asset.type === 'image' ? <ImageIcon aria-hidden="true" /> : asset.type === 'video' ? <Video aria-hidden="true" /> : asset.type === 'audio' ? <Music2 aria-hidden="true" /> : <FileText aria-hidden="true" />}</span>
                  <div><strong>{asset.title}</strong><small>{asset.type === 'image' ? '图片' : asset.type === 'video' ? '视频' : asset.type === 'audio' ? '音频' : '文本'}</small></div>
                </button>
              ))}
              {!assets.length && <span className="canvas-assets-empty">暂无项目资产</span>}
            </div>
          </aside>
        )}

        {selectedNodeIds.length > 1 ? (
          <aside className="canvas-inspector canvas-multi-inspector" aria-label="多选节点操作">
            <div><strong>已选择 {selectedNodeIds.length} 个节点</strong><small>可以组合、对齐、复制或删除</small></div>
            <div className="canvas-inspector-grid">
              {selectedNodeIds.some((id) => nodes.find((node) => node.id === id)?.data.groupId)
                ? <button type="button" onClick={ungroupSelectedNodes}><Ungroup aria-hidden="true" />取消组合</button>
                : <button type="button" onClick={groupSelectedNodes}><Group aria-hidden="true" />组合节点</button>}
              <button type="button" onClick={() => alignSelected('horizontal')}>水平对齐</button>
              <button type="button" onClick={() => alignSelected('vertical')}>垂直对齐</button>
              <button type="button" onClick={() => duplicateNodes()}><Copy aria-hidden="true" />复制一份</button>
              <button className="is-danger" type="button" onClick={() => deleteNodes()}><Trash2 aria-hidden="true" />批量删除</button>
            </div>
          </aside>
        ) : null}

        {contextMenu && (
          <div className="canvas-context-menu" role="menu" style={{ left: contextMenu.x, top: contextMenu.y }}>
            {contextMenu.kind === 'pane' ? (
              <>
                <span>添加节点</span>
                <button type="button" role="menuitem" onClick={() => addNode('text', contextMenu.position)}><FileText aria-hidden="true" />文本</button>
                <button type="button" role="menuitem" onClick={() => addNode('image', contextMenu.position)}><ImageIcon aria-hidden="true" />图片</button>
                <button type="button" role="menuitem" onClick={() => addNode('video', contextMenu.position)}><Video aria-hidden="true" />视频</button>
                <button type="button" role="menuitem" onClick={() => addNode('asset', contextMenu.position)}><Boxes aria-hidden="true" />资产</button>
                <button type="button" role="menuitem" onClick={() => addNode('audio', contextMenu.position)}><Music2 aria-hidden="true" />音频</button>
                <button type="button" role="menuitem" onClick={() => addNode('edit', contextMenu.position)}><Scissors aria-hidden="true" />剪辑</button>
              </>
            ) : contextMenu.kind === 'edge' && contextEdgeId ? (
              <>
                <span>连线操作</span>
                <button className="is-danger" type="button" role="menuitem" onClick={() => deleteEdges([contextEdgeId])}><Trash2 aria-hidden="true" />删除连线 <kbd>Del</kbd></button>
              </>
            ) : contextNodeId ? (
              <>
                <span>节点操作</span>
                <button type="button" role="menuitem" onClick={() => duplicateNodes([contextNodeId])}><Copy aria-hidden="true" />复制节点 <kbd>Ctrl D</kbd></button>
                <button type="button" role="menuitem" onClick={() => copyNodes([contextNodeId])}>复制 <kbd>Ctrl C</kbd></button>
                <div />
                <button type="button" role="menuitem" onClick={() => moveLayer(contextNodeId, 'front')}>移到最上层</button>
                <button type="button" role="menuitem" onClick={() => moveLayer(contextNodeId, 'back')}>移到最下层</button>
                {selectedNodeIds.length > 1 && <button type="button" role="menuitem" onClick={() => alignSelected('horizontal')}>水平对齐所选节点</button>}
                <div />
                <button className="is-danger" type="button" role="menuitem" onClick={() => deleteNodes([contextNodeId])}><Trash2 aria-hidden="true" />删除节点 <kbd>Del</kbd></button>
              </>
            ) : null}
          </div>
        )}

        {pendingConnection && (
          <div className="canvas-context-menu connection-node-picker" role="menu" style={{ left: pendingConnection.x, top: pendingConnection.y }}>
            <span>连接到新节点</span>
            <button type="button" role="menuitem" onClick={() => createConnectedNode('text')}><FileText aria-hidden="true" />文本</button>
            <button type="button" role="menuitem" onClick={() => createConnectedNode('image')}><ImageIcon aria-hidden="true" />图片</button>
            <button type="button" role="menuitem" onClick={() => createConnectedNode('video')}><Video aria-hidden="true" />视频</button>
            <button type="button" role="menuitem" onClick={() => createConnectedNode('asset')}><Boxes aria-hidden="true" />资产</button>
            <button type="button" role="menuitem" onClick={() => createConnectedNode('audio')}><Music2 aria-hidden="true" />音频</button>
            <button type="button" role="menuitem" onClick={() => createConnectedNode('edit')}><Scissors aria-hidden="true" />剪辑</button>
          </div>
        )}
      </div>
    </section>
  )
}
