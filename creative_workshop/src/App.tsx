import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot,
  Boxes,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  Download,
  FileText,
  FolderKanban,
  Image as ImageIcon,
  LayoutGrid,
  Minus,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scan,
  Settings2,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react'
import {
  defaultRunningHubSettings,
  type RunningHubSettings,
  type RunningHubStatus,
} from './providers/runninghub'
import {
  arkAdapter,
  defaultArkSettings,
  defaultGeminiSettings,
  defaultVolinkSettings,
  generateVolinkText,
  geminiAdapter,
  getGeminiProtocolDescription,
  isVolinkConfigured,
  listVolinkModels,
  normalizeVolinkError,
  type ArkSettings,
  type GeminiSettings,
  type ProviderId,
  type ProviderMedia,
  type ProviderTask,
  type VolinkModel,
  type VolinkSettings,
  runningHubAdapter,
} from './providers'
import AuroraBackground from './components/AuroraBackground'
import CreativeCanvas, { type CanvasAsset } from './components/CreativeCanvas'
import { runCanvasImageGeneration, runCanvasVideoGeneration } from './canvasGeneration'
import { buildCanvasProviderOptions, resolveCanvasImageTarget } from './canvasProviderRouting'
import { resolveGenerationMode, type GenerationMode } from './generation'
import { upsertHistoryItem } from './history'
import {
  appendTextVersion,
  createAgentRun,
  createEmptyWorkspaceProject,
  createTextAsset,
  readWorkspaceProject,
  readWorkspaceProjects,
  restoreTextVersion,
  TEXT_TEMPLATES,
  upsertWorkspaceAssets,
  upsertWorkspaceProject,
  WORKSPACE_PROJECT_KEY,
  WORKSPACE_PROJECTS_KEY,
  type TextTemplateId,
  type WorkspaceAsset,
  type WorkspaceAssetType,
} from './workspace'
import { deleteCanvasMedia, deleteProjectCanvasMedia, readCanvasMedia, saveCanvasMedia } from './canvasMedia'
import {
  ACTIVE_RUNNINGHUB_WORKFLOW_KEY,
  builtInRunningHubWorkflows,
  cloneBuiltInWorkflows,
  createWorkflowDraft,
  getAvailableRunningHubWorkflows,
  getBuiltInWorkflowForCapability,
  getWorkflowOrFallback,
  migrateLegacyRunningHubWorkflow,
  readRunningHubWorkflows,
  removeRunningHubWorkflow,
  RUNNINGHUB_WORKFLOWS_KEY,
  type RunningHubWorkflow,
  upsertRunningHubWorkflow,
  validateRunningHubWorkflow,
} from './workflows/runninghub'
import './App.css'

type GenerationStatus = RunningHubStatus | 'PENDING_RESULT'

type GenerationItem = {
  id: string
  projectId?: string
  title: string
  prompt: string
  providerId?: ProviderId
  mode?: GenerationMode
  workflow?: RunningHubWorkflow
  status: GenerationStatus
  taskId?: string
  resultUrls: string[]
  errorMessage?: string
  createdAt: string
}

type ReferenceImage = {
  name: string
  url: string
  file: File
}

type ViewerImage = {
  url: string
  alt: string
  index: number
}

type WorkspaceView = 'agent' | 'canvas' | 'assets' | 'creations' | 'projects'
type CreationMode = 'agent' | 'text' | 'image' | 'video'
type SettingsProvider = ProviderId | 'volink'
type AgentStepStatus = 'waiting' | 'running' | 'done'

type AgentStep = {
  id: string
  title: string
  description: string
  status: AgentStepStatus
}

type AssetFilter = 'all' | WorkspaceAssetType

type StyledSelectOption = {
  value: string
  label: string
}

type StyledSelectProps = {
  label: string
  value: string
  options: StyledSelectOption[]
  onChange: (value: string) => void
  className?: string
}

function StyledSelect({ label, value, options, onChange, className = '' }: StyledSelectProps) {
  const [open, setOpen] = useState(false)
  const selectedOption = options.find((option) => option.value === value) ?? options[0]

  return (
    <div
      className={`styled-select ${className} ${open ? 'is-open' : ''}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false)
      }}
    >
      <button
        className="styled-select-trigger"
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{selectedOption?.label ?? label}</span><ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <div className="styled-select-menu" role="listbox" aria-label={label}>
          {options.map((option) => (
            <button
              className={option.value === value ? 'is-selected' : ''}
              type="button"
              role="option"
              aria-selected={option.value === value}
              key={option.value}
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
            >
              <span>{option.label}</span>{option.value === value && <Check aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const RUNNINGHUB_SETTINGS_KEY = 'cw-runninghub-settings'
const GEMINI_SETTINGS_KEY = 'cw-gemini-settings'
const GEMINI_SESSION_KEY = 'cw-gemini-session-key'
const GEMINI_REMEMBERED_KEY = 'cw-gemini-remembered-key'
const VOLINK_SETTINGS_KEY = 'cw-volink-settings'
const VOLINK_SESSION_KEY = 'cw-volink-session-key'
const VOLINK_REMEMBERED_KEY = 'cw-volink-remembered-key'
const ARK_SETTINGS_KEY = 'cw-ark-settings'
const ARK_SESSION_KEY = 'cw-ark-session-key'
const ARK_REMEMBERED_KEY = 'cw-ark-remembered-key'
const ACTIVE_PROVIDER_KEY = 'cw-active-provider'
const HISTORY_KEY = 'cw-generation-history'
const NEW_API_IMAGE_PRESET = {
  baseUrl: 'http://38.145.218.40:12001',
  protocol: 'newapi-gemini' as const,
}
const ASPECT_RATIO_OPTIONS = ['1:1', '4:3', '3:4', '16:9', '9:16'].map((value) => ({ value, label: value }))
const QUALITY_OPTIONS = ['1K', '2K', '4K'].map((value) => ({ value, label: value }))
const ARK_RESOLUTION_OPTIONS = ['480p', '720p', '1080p', '4k'].map((value) => ({ value, label: value === '4k' ? '4K' : value }))
const ARK_DURATION_OPTIONS = [5, 10].map((value) => ({ value: String(value), label: `${value} 秒` }))
const POLL_INTERVAL_MS = 2500
const MAX_POLL_ATTEMPTS = Math.ceil((30 * 60 * 1000) / POLL_INTERVAL_MS)
const INITIAL_AGENT_STEPS: AgentStep[] = [
  { id: 'brief', title: '理解创作目标', description: '提取受众、渠道、风格和交付内容', status: 'waiting' },
  { id: 'copy', title: '生成文本方案', description: '形成标题、正文和视觉方向', status: 'waiting' },
  { id: 'visual', title: '组织视觉任务', description: '拆分图片与视频提示词', status: 'waiting' },
  { id: 'archive', title: '整理创作内容', description: '分类文本、图片和视频，等待手动归档', status: 'waiting' },
]

const TEXT_TEMPLATE_PROMPTS: Record<TextTemplateId, string> = {
  brand: '你是一名资深品牌文案策划。请根据用户要求输出可直接使用的核心主张、社媒正文和行动引导，不要解释创作过程。',
  story: '你是一名故事策划。请根据用户要求输出世界观、主要人物、核心冲突和完整故事梗概，不要解释创作过程。',
  script: '你是一名编剧。请根据用户要求按场景输出人物、动作、对白和情绪推进，形成可继续修改的剧情脚本。',
  storyboard: '你是一名分镜师。请根据用户要求按镜号输出景别、时长、画面、动作、对白或声音，形成可拍摄的分镜脚本。',
}

type VolinkAgentPlan = {
  copy: string
  imagePlan: string
  videoPlan: string
}

function parseVolinkAgentPlan(value: string): VolinkAgentPlan {
  const json = value.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  let parsed: Partial<VolinkAgentPlan>
  try {
    parsed = JSON.parse(json) as Partial<VolinkAgentPlan>
  } catch {
    throw new Error('文本模型没有返回可识别的创作方案，请更换支持 JSON 输出的模型后重试。')
  }
  if (![parsed.copy, parsed.imagePlan, parsed.videoPlan].every((item) => typeof item === 'string' && item.trim())) {
    throw new Error('文本模型返回的创作方案不完整，请重试。')
  }
  return parsed as VolinkAgentPlan
}

function buildVolinkAgentAssets(brief: string, plan: VolinkAgentPlan, now: string): WorkspaceAsset[] {
  const title = brief.trim().slice(0, 16) || '本次创作'
  const stamp = Date.parse(now) || Date.now()
  return [
    {
      ...createTextAsset(`${title}｜创作方案`, plan.copy, 'agent', now),
      id: `agent-plan-${stamp}`,
    },
    {
      id: `agent-visual-${stamp}`,
      type: 'image',
      title: `${title}｜主视觉方案`,
      content: plan.imagePlan,
      source: 'agent',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `agent-video-${stamp}`,
      type: 'video',
      title: `${title}｜短视频方案`,
      content: plan.videoPlan,
      source: 'agent',
      createdAt: now,
      updatedAt: now,
    },
  ]
}

function App() {
  const [prompt, setPrompt] = useState('')
  const [referenceImage, setReferenceImage] = useState<ReferenceImage | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [activeProvider, setActiveProvider] = useState<ProviderId>('runninghub')
  const [settingsProvider, setSettingsProvider] = useState<SettingsProvider>('runninghub')
  const [runningHubSettings, setRunningHubSettings] = useState<RunningHubSettings>(defaultRunningHubSettings)
  const [runningHubWorkflows, setRunningHubWorkflows] = useState<RunningHubWorkflow[]>(cloneBuiltInWorkflows)
  const [activeWorkflowId, setActiveWorkflowId] = useState(builtInRunningHubWorkflows[0].id)
  const [editingWorkflow, setEditingWorkflow] = useState<RunningHubWorkflow | null>(null)
  const [geminiSettings, setGeminiSettings] = useState<GeminiSettings>(defaultGeminiSettings)
  const [arkSettings, setArkSettings] = useState<ArkSettings>(defaultArkSettings)
  const [volinkSettings, setVolinkSettings] = useState<VolinkSettings>(defaultVolinkSettings)
  const [volinkModels, setVolinkModels] = useState<VolinkModel[]>([])
  const [volinkModelsLoading, setVolinkModelsLoading] = useState(false)
  const [savedNotice, setSavedNotice] = useState('')
  const [history, setHistory] = useState<GenerationItem[]>([])
  const [activeJob, setActiveJob] = useState<GenerationItem | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [downloadingUrl, setDownloadingUrl] = useState('')
  const [viewerImage, setViewerImage] = useState<ViewerImage | null>(null)
  const [toastMessage, setToastMessage] = useState('')
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('agent')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [creationMode, setCreationMode] = useState<CreationMode>('agent')
  const [aspectRatio, setAspectRatio] = useState('16:9')
  const [quality, setQuality] = useState('1K')
  const [agentSteps, setAgentSteps] = useState<AgentStep[]>(INITIAL_AGENT_STEPS)
  const [agentRunning, setAgentRunning] = useState(false)
  const [workspaceProject, setWorkspaceProject] = useState(() =>
    readWorkspaceProject(window.localStorage.getItem(WORKSPACE_PROJECT_KEY)),
  )
  const [workspaceProjects, setWorkspaceProjects] = useState(() =>
    readWorkspaceProjects(window.localStorage.getItem(WORKSPACE_PROJECTS_KEY), workspaceProject),
  )
  const [selectedTextVersionId, setSelectedTextVersionId] = useState(
    workspaceProject.textDocument.activeVersionId,
  )
  const [assetFilter, setAssetFilter] = useState<AssetFilter>('all')
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
  const [selectedCreationIds, setSelectedCreationIds] = useState<string[]>([])
  const [assetMediaUrls, setAssetMediaUrls] = useState<Record<string, string>>({})
  const [expandedCreationTypes, setExpandedCreationTypes] = useState<Record<WorkspaceAssetType, boolean>>({
    text: true,
    image: true,
    video: true,
  })
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const assetUploadInputRef = useRef<HTMLInputElement | null>(null)
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null)
  const downloadInProgressRef = useRef(false)
  const historyRef = useRef<GenerationItem[]>([])
  const initialProjectIdRef = useRef(workspaceProject.id)
  const dismissedJobIdsRef = useRef(new Set<string>())

  useEffect(() => {
    const savedRunningHubSettings = window.localStorage.getItem(RUNNINGHUB_SETTINGS_KEY)
    let legacyWorkflow: RunningHubWorkflow | null = null
    if (savedRunningHubSettings) {
      try {
        const storedSettings = JSON.parse(savedRunningHubSettings) as Partial<RunningHubSettings>
        legacyWorkflow = migrateLegacyRunningHubWorkflow(storedSettings)
        setRunningHubSettings({
          apiKey: storedSettings.apiKey ?? '',
          instanceType: storedSettings.instanceType === 'plus' ? 'plus' : 'default',
        })
      } catch {
        window.localStorage.removeItem(RUNNINGHUB_SETTINGS_KEY)
      }
    }

    const storedWorkflowValue = window.localStorage.getItem(RUNNINGHUB_WORKFLOWS_KEY)
    const savedWorkflows = readRunningHubWorkflows(storedWorkflowValue)
    const migratedWorkflows =
      !storedWorkflowValue && legacyWorkflow ? [legacyWorkflow, ...savedWorkflows] : savedWorkflows
    const savedWorkflowId = window.localStorage.getItem(ACTIVE_RUNNINGHUB_WORKFLOW_KEY) ?? ''
    const selectedWorkflow = getWorkflowOrFallback(
      migratedWorkflows,
      savedWorkflowId || legacyWorkflow?.id || '',
    )
    setRunningHubWorkflows(migratedWorkflows)
    setActiveWorkflowId(selectedWorkflow?.id ?? '')
    if (legacyWorkflow && !storedWorkflowValue) {
      window.localStorage.setItem(RUNNINGHUB_WORKFLOWS_KEY, JSON.stringify(migratedWorkflows))
      window.localStorage.setItem(ACTIVE_RUNNINGHUB_WORKFLOW_KEY, legacyWorkflow.id)
    }

    const savedGeminiSettings = readStoredObject<Partial<GeminiSettings>>(GEMINI_SETTINGS_KEY)
    const rememberApiKey = savedGeminiSettings?.rememberApiKey ?? false
    const apiKey = rememberApiKey
      ? window.localStorage.getItem(GEMINI_REMEMBERED_KEY) ?? ''
      : window.sessionStorage.getItem(GEMINI_SESSION_KEY) ?? ''
    const resolvedGeminiSettings = {
      ...defaultGeminiSettings,
      ...savedGeminiSettings,
      apiKey,
      rememberApiKey,
    }
    if (
      resolvedGeminiSettings.protocol === 'openai-images'
      && resolvedGeminiSettings.baseUrl.includes('generativelanguage.googleapis.com')
    ) {
      resolvedGeminiSettings.baseUrl = NEW_API_IMAGE_PRESET.baseUrl
    }
    if (
      resolvedGeminiSettings.protocol === 'openai-images'
      && /gemini/i.test(resolvedGeminiSettings.modelId)
    ) {
      resolvedGeminiSettings.protocol = 'newapi-gemini'
    }
    if (
      resolvedGeminiSettings.baseUrl === NEW_API_IMAGE_PRESET.baseUrl
      && savedGeminiSettings
      && (
        savedGeminiSettings.baseUrl !== resolvedGeminiSettings.baseUrl
        || savedGeminiSettings.protocol !== resolvedGeminiSettings.protocol
      )
    ) {
      window.localStorage.setItem(
        GEMINI_SETTINGS_KEY,
        JSON.stringify({ ...resolvedGeminiSettings, apiKey: undefined }),
      )
    }
    setGeminiSettings(resolvedGeminiSettings)

    const savedVolinkSettings = readStoredObject<Partial<VolinkSettings>>(VOLINK_SETTINGS_KEY)
    const rememberVolinkKey = savedVolinkSettings?.rememberApiKey ?? false
    const volinkApiKey = rememberVolinkKey
      ? window.localStorage.getItem(VOLINK_REMEMBERED_KEY) ?? ''
      : window.sessionStorage.getItem(VOLINK_SESSION_KEY) ?? ''
    setVolinkSettings({
      ...defaultVolinkSettings,
      ...savedVolinkSettings,
      apiKey: volinkApiKey,
      rememberApiKey: rememberVolinkKey,
    })

    const savedArkSettings = readStoredObject<Partial<ArkSettings>>(ARK_SETTINGS_KEY)
    const rememberArkKey = savedArkSettings?.rememberApiKey ?? false
    const arkApiKey = rememberArkKey
      ? window.localStorage.getItem(ARK_REMEMBERED_KEY) ?? ''
      : window.sessionStorage.getItem(ARK_SESSION_KEY) ?? ''
    setArkSettings({
      ...defaultArkSettings,
      ...savedArkSettings,
      apiKey: arkApiKey,
      rememberApiKey: rememberArkKey,
    })

    const savedProvider = window.localStorage.getItem(ACTIVE_PROVIDER_KEY)
    if (savedProvider === 'runninghub' || savedProvider === 'gemini' || savedProvider === 'ark') {
      setActiveProvider(savedProvider)
      setSettingsProvider(savedProvider)
    }

    const savedHistory = window.localStorage.getItem(HISTORY_KEY)
    if (savedHistory) {
      try {
        const parsedHistory = (JSON.parse(savedHistory) as GenerationItem[])
          .map((item) => ({ ...item, projectId: item.projectId ?? initialProjectIdRef.current }))
        setHistory(parsedHistory)
        historyRef.current = parsedHistory
        setSelectedId(parsedHistory[0]?.id ?? '')
      } catch {
        window.localStorage.removeItem(HISTORY_KEY)
      }
    }
  }, [])

  useEffect(() => {
    return () => {
      if (referenceImage) {
        URL.revokeObjectURL(referenceImage.url)
      }
    }
  }, [referenceImage])

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_PROJECT_KEY, JSON.stringify(workspaceProject))
      setWorkspaceProjects((currentProjects) => upsertWorkspaceProject(currentProjects, workspaceProject))
    } catch {
      setToastMessage('项目存储空间不足，部分内容可能无法保留')
    }
  }, [workspaceProject])

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKSPACE_PROJECTS_KEY, JSON.stringify(workspaceProjects))
    } catch {
      setToastMessage('项目列表存储空间不足')
    }
  }, [workspaceProjects])

  useEffect(() => {
    let cancelled = false
    const objectUrls: string[] = []
    readCanvasMedia(workspaceProject.id)
      .then((records) => {
        if (cancelled) return
        const urls: Record<string, string> = {}
        records.forEach((record) => {
          const url = URL.createObjectURL(record.blob)
          urls[record.id] = url
          objectUrls.push(url)
        })
        setAssetMediaUrls(urls)
      })
      .catch(() => setAssetMediaUrls({}))
    return () => {
      cancelled = true
      objectUrls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [workspaceProject.id, workspaceProject.assets, workspaceProject.generatedAssets])

  useEffect(() => {
    setSelectedTextVersionId(workspaceProject.textDocument.activeVersionId)
  }, [workspaceProject.textDocument.activeVersionId])

  useEffect(() => {
    const closeDrawers = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSettingsOpen(false)
        setHistoryOpen(false)
      }
    }

    window.addEventListener('keydown', closeDrawers)
    return () => window.removeEventListener('keydown', closeDrawers)
  }, [])

  useEffect(() => {
    const textarea = promptInputRef.current
    if (!textarea) return

    textarea.style.height = 'auto'
    const nextHeight = Math.min(Math.max(textarea.scrollHeight, 40), 300)
    textarea.style.height = `${nextHeight}px`
    textarea.style.overflowY = textarea.scrollHeight > 300 ? 'auto' : 'hidden'
  }, [prompt])

  const selectedHistory = useMemo(
    () => history.find((item) => item.id === selectedId) ?? history[0] ?? null,
    [history, selectedId],
  )

  const displayJob = activeJob ?? selectedHistory
  const activeWorkflow = useMemo(
    () => getWorkflowOrFallback(runningHubWorkflows, activeWorkflowId),
    [activeWorkflowId, runningHubWorkflows],
  )
  const canvasGenerationOptions = useMemo(
    () => [
      ...(volinkSettings.modelId.trim()
        ? [{ id: 'volink:text', label: `Volink · ${volinkSettings.modelId.trim()}`, mode: 'text' as const }]
        : []),
      ...buildCanvasProviderOptions(getAvailableRunningHubWorkflows(runningHubWorkflows), activeProvider),
      { id: 'ark:video', label: `Seedance · ${arkSettings.modelId.trim() || '视频生成'}`, mode: 'video' as const },
    ],
    [activeProvider, arkSettings.modelId, runningHubWorkflows, volinkSettings.modelId],
  )
  const textModelOptions = useMemo(() => {
    const modelIds = new Set(volinkModels.map((model) => model.id))
    if (volinkSettings.modelId.trim()) modelIds.add(volinkSettings.modelId.trim())
    return modelIds.size
      ? Array.from(modelIds).map((modelId) => ({ value: modelId, label: modelId }))
      : [{ value: '', label: '请先在设置中选择文本模型' }]
  }, [volinkModels, volinkSettings.modelId])
  const canvasAssets = useMemo<CanvasAsset[]>(() => {
    return workspaceProject.assets.map((asset) => ({
      id: asset.id,
      title: asset.title,
      prompt: asset.content,
      type: asset.type,
      url: asset.url ?? (asset.mediaId ? assetMediaUrls[asset.mediaId] : undefined),
    }))
  }, [assetMediaUrls, workspaceProject.assets])

  const filteredAssets = useMemo(
    () => canvasAssets.filter((asset) => assetFilter === 'all' || asset.type === assetFilter),
    [assetFilter, canvasAssets],
  )
  const allFilteredAssetsSelected = filteredAssets.length > 0
    && filteredAssets.every((asset) => selectedAssetIds.includes(asset.id))

  const lastAgentAssets = useMemo(() => {
    const deliverableIds = new Set(workspaceProject.lastAgentRun?.deliverableIds ?? [])
    return workspaceProject.generatedAssets.filter((asset) => deliverableIds.has(asset.id))
  }, [workspaceProject.generatedAssets, workspaceProject.lastAgentRun])

  const creationItems = useMemo(() => {
    const byId = new Map<string, WorkspaceAsset>()
    workspaceProject.generatedAssets.forEach((asset) => byId.set(asset.id, {
      ...asset,
      url: asset.url ?? (asset.mediaId ? assetMediaUrls[asset.mediaId] : undefined),
    }))
    history.forEach((item) => {
      if (item.status === 'SUCCESS' && !item.resultUrls.length) {
        const id = `history-${item.id}-missing`
        byId.set(id, {
          id,
          type: isVideoResult('', item.mode) ? 'video' : 'image',
          title: item.title,
          content: `${item.prompt}${item.errorMessage ? `\n${item.errorMessage}` : ''}`,
          source: 'generation',
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
        })
      }
      item.resultUrls.forEach((url, index) => {
        const id = `history-${item.id}-${index}`
        const existingAsset = byId.get(id)
        if (existingAsset) {
          if (!existingAsset.url) byId.set(id, { ...existingAsset, url })
          return
        }
        byId.set(id, {
          id,
          type: isVideoResult(url, item.mode) ? 'video' : 'image',
          title: item.title,
          content: item.prompt,
          source: 'generation',
          url,
          createdAt: item.createdAt,
          updatedAt: item.createdAt,
        })
      })
    })
    return Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }, [assetMediaUrls, history, workspaceProject.generatedAssets])

  const selectedTextVersion = useMemo(
    () => workspaceProject.textDocument.versions.find((version) => version.id === selectedTextVersionId)
      ?? workspaceProject.textDocument.versions[0],
    [selectedTextVersionId, workspaceProject.textDocument.versions],
  )

  useEffect(() => {
    if (!workspaceProject.lastAgentRun?.id) return
    setAgentSteps((currentSteps) => currentSteps.every((step) => step.status === 'done')
      ? currentSteps
      : currentSteps.map((step) => ({ ...step, status: 'done' })))
  }, [workspaceProject.lastAgentRun?.id])

  const saveSettings = () => {
    if (settingsProvider === 'runninghub') {
      window.localStorage.setItem(RUNNINGHUB_SETTINGS_KEY, JSON.stringify(runningHubSettings))
    } else if (settingsProvider === 'gemini') {
      const { apiKey: _apiKey, ...publicSettings } = geminiSettings
      window.localStorage.setItem(GEMINI_SETTINGS_KEY, JSON.stringify(publicSettings))

      if (!geminiSettings.apiKey.trim()) {
        window.sessionStorage.removeItem(GEMINI_SESSION_KEY)
        window.localStorage.removeItem(GEMINI_REMEMBERED_KEY)
      } else if (geminiSettings.rememberApiKey) {
        window.localStorage.setItem(GEMINI_REMEMBERED_KEY, geminiSettings.apiKey)
        window.sessionStorage.removeItem(GEMINI_SESSION_KEY)
      } else {
        window.sessionStorage.setItem(GEMINI_SESSION_KEY, geminiSettings.apiKey)
        window.localStorage.removeItem(GEMINI_REMEMBERED_KEY)
      }
    } else if (settingsProvider === 'volink') {
      const { apiKey: _apiKey, ...publicSettings } = volinkSettings
      window.localStorage.setItem(VOLINK_SETTINGS_KEY, JSON.stringify(publicSettings))
      if (!volinkSettings.apiKey.trim()) {
        window.sessionStorage.removeItem(VOLINK_SESSION_KEY)
        window.localStorage.removeItem(VOLINK_REMEMBERED_KEY)
      } else if (volinkSettings.rememberApiKey) {
        window.localStorage.setItem(VOLINK_REMEMBERED_KEY, volinkSettings.apiKey)
        window.sessionStorage.removeItem(VOLINK_SESSION_KEY)
      } else {
        window.sessionStorage.setItem(VOLINK_SESSION_KEY, volinkSettings.apiKey)
        window.localStorage.removeItem(VOLINK_REMEMBERED_KEY)
      }
    } else {
      const { apiKey: _apiKey, ...publicSettings } = arkSettings
      window.localStorage.setItem(ARK_SETTINGS_KEY, JSON.stringify(publicSettings))
      if (!arkSettings.apiKey.trim()) {
        window.sessionStorage.removeItem(ARK_SESSION_KEY)
        window.localStorage.removeItem(ARK_REMEMBERED_KEY)
      } else if (arkSettings.rememberApiKey) {
        window.localStorage.setItem(ARK_REMEMBERED_KEY, arkSettings.apiKey)
        window.sessionStorage.removeItem(ARK_SESSION_KEY)
      } else {
        window.sessionStorage.setItem(ARK_SESSION_KEY, arkSettings.apiKey)
        window.localStorage.removeItem(ARK_REMEMBERED_KEY)
      }
    }

    const remembered = settingsProvider === 'gemini'
      ? geminiSettings.rememberApiKey
      : settingsProvider === 'volink'
        ? volinkSettings.rememberApiKey
        : settingsProvider === 'ark' && arkSettings.rememberApiKey
    showSavedNotice(remembered ? '设置已保存到此设备' : '设置已保存')
  }

  const refreshVolinkModels = async () => {
    setVolinkModelsLoading(true)
    try {
      const models = await listVolinkModels(volinkSettings)
      setVolinkModels(models)
      if (!models.length) {
        showSavedNotice('Volink 未返回可用模型')
        return
      }
      const currentModel = models.find((model) => model.id === volinkSettings.modelId)
      const preferredModel = models.find((model) => /deepseek/i.test(model.id)) ?? models[0]
      if (!currentModel) setVolinkSettings((current) => ({ ...current, modelId: preferredModel.id }))
      showSavedNotice(`已读取 ${models.length} 个模型`)
    } catch (error) {
      showSavedNotice(getErrorMessage(normalizeVolinkError(error)))
    } finally {
      setVolinkModelsLoading(false)
    }
  }

  const saveHistory = (nextHistory: GenerationItem[]) => {
    historyRef.current = nextHistory
    setHistory(nextHistory)
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(sanitizeHistoryForStorage(nextHistory)))
    } catch {
      showToast('历史记录空间不足，本次结果仅在当前页面保留')
    }
  }

  const upsertHistory = (item: GenerationItem, allowInsert = true) => {
    if (dismissedJobIdsRef.current.has(item.id)) return
    const nextHistory = upsertHistoryItem(historyRef.current, item, allowInsert)
    if (nextHistory === historyRef.current) return
    saveHistory(nextHistory)
    setSelectedId(item.id)
  }

  const persistGeneratedResults = async (item: GenerationItem) => {
    if (item.status !== 'SUCCESS' || !item.resultUrls.length) return
    const projectId = item.projectId ?? workspaceProject.id
    let persistenceFailed = false
    const now = new Date().toISOString()
    const generatedAssets = await Promise.all(item.resultUrls.map(async (url, index): Promise<WorkspaceAsset> => {
      const type = isVideoResult(url, item.mode) ? 'video' : 'image'
      const baseAsset: WorkspaceAsset = {
        id: `history-${item.id}-${index}`,
        type,
        title: item.title,
        content: item.prompt,
        source: 'generation',
        createdAt: item.createdAt,
        updatedAt: now,
      }
      if (!url.startsWith('data:')) return { ...baseAsset, url }
      try {
        const blob = await fetch(url).then((response) => response.blob())
        const extension = blob.type.split('/')[1]?.split(/[;+]/)[0] || (type === 'video' ? 'mp4' : 'png')
        const file = new File([blob], `${item.title || '生成内容'}-${index + 1}.${extension}`, { type: blob.type })
        const media = await saveCanvasMedia(projectId, file, `generated-${item.id}-${index}`)
        return { ...baseAsset, mediaId: media.id }
      } catch {
        persistenceFailed = true
        return baseAsset
      }
    }))
    setWorkspaceProject((currentProject) => currentProject.id === projectId ? {
      ...currentProject,
      generatedAssets: upsertWorkspaceAssets(currentProject.generatedAssets, generatedAssets),
      updatedAt: now,
    } : currentProject)
    if (persistenceFailed) showToast('内容已生成，但本地图片保存失败，请及时下载')
  }

  const startNewChat = () => {
    if (activeJob) dismissedJobIdsRef.current.add(activeJob.id)
    setPrompt('')
    clearReferenceImage()
    setActiveJob(null)
    setSelectedId('')
    setHistoryOpen(false)
  }

  const clearHistory = () => {
    historyRef.current.forEach((item) => dismissedJobIdsRef.current.add(item.id))
    if (activeJob) dismissedJobIdsRef.current.add(activeJob.id)
    saveHistory([])
    setSelectedId('')
    setActiveJob(null)
  }

  const removeHistoryItem = (itemId: string) => {
    dismissedJobIdsRef.current.add(itemId)
    const nextHistory = historyRef.current.filter((item) => item.id !== itemId)
    saveHistory(nextHistory)

    if (selectedId === itemId) {
      setSelectedId(nextHistory[0]?.id ?? '')
    }

    setActiveJob((currentJob) => (currentJob?.id === itemId ? null : currentJob))
  }

  const selectHistoryItem = (item: GenerationItem) => {
    setSelectedId(item.id)
    setActiveJob(null)
    setPrompt(item.prompt)

    if (item.providerId) {
      selectProvider(item.providerId)
    }

    if ((item.providerId ?? 'runninghub') === 'runninghub' && item.workflow) {
      selectRunningHubWorkflow(item.workflow.id)
    } else if ((item.providerId ?? 'runninghub') === 'runninghub' && item.mode && item.mode !== 'text-to-video') {
      const builtInWorkflow = getBuiltInWorkflowForCapability(item.mode)
      if (builtInWorkflow) selectRunningHubWorkflow(builtInWorkflow.id)
    }

    setHistoryOpen(false)
  }

  const retryJob = (item: GenerationItem) => {
    setPrompt(item.prompt)
    setActiveJob(null)

    if (item.providerId) {
      selectProvider(item.providerId)
    }

    if ((item.mode === 'image-to-image' || item.mode === 'image-to-video') && !referenceImage) {
      showToast('重新生成需要先重新上传参考图')
      return
    }

    const legacyWorkflow =
      (item.providerId ?? 'runninghub') === 'runninghub' && !item.workflow && item.mode && item.mode !== 'text-to-video'
        ? getBuiltInWorkflowForCapability(item.mode)
        : undefined

    window.setTimeout(() => {
      void runWorkflow(item.prompt, item.providerId ?? 'runninghub', item.workflow ?? legacyWorkflow, item.mode)
    }, 0)
  }

  const showSavedNotice = (message: string) => {
    setSavedNotice(message)
    window.setTimeout(() => setSavedNotice(''), 2400)
  }

  const showToast = (message: string) => {
    setToastMessage(message)
    window.setTimeout(() => setToastMessage(''), 2400)
  }

  const createNewProject = () => {
    const now = new Date().toISOString()
    const project = createEmptyWorkspaceProject(`project-${crypto.randomUUID()}`, now)
    startNewChat()
    setWorkspaceProject(project)
    setWorkspaceProjects((currentProjects) => upsertWorkspaceProject(currentProjects, project))
    setSelectedAssetIds([])
    setWorkspaceView('canvas')
  }

  const openProject = (project: typeof workspaceProject) => {
    setWorkspaceProject(project)
    setSelectedAssetIds([])
    setWorkspaceView('canvas')
  }

  const removeProject = (projectId: string) => {
    const remainingProjects = workspaceProjects.filter((project) => project.id !== projectId)
    window.localStorage.removeItem(`cw-agent-canvas-nodes:${projectId}`)
    window.localStorage.removeItem(`cw-agent-canvas-edges:${projectId}`)
    void deleteProjectCanvasMedia(projectId)
    if (workspaceProject.id === projectId) {
      const nextProject = remainingProjects[0]
        ?? createEmptyWorkspaceProject(`project-${crypto.randomUUID()}`)
      setWorkspaceProject(nextProject)
      setWorkspaceProjects(nextProject === remainingProjects[0] ? remainingProjects : [nextProject])
    } else {
      setWorkspaceProjects(remainingProjects)
    }
    showToast('项目已删除')
  }

  const renameWorkspaceProject = useCallback((name: string) => {
    const now = new Date().toISOString()
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      name: name.trim() || '未命名项目',
      updatedAt: now,
    }))
  }, [])

  const touchWorkspaceProject = useCallback(() => {
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      updatedAt: new Date().toISOString(),
    }))
  }, [])

  const addToAssetLibrary = (asset: WorkspaceAsset) => {
    const now = new Date().toISOString()
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      assets: upsertWorkspaceAssets(currentProject.assets, [{ ...asset, updatedAt: now }]),
      updatedAt: now,
    }))
    showToast('已添加到资产库')
  }

  const handleAssetUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length) return
    const now = new Date().toISOString()
    const incomingAssets: WorkspaceAsset[] = []
    for (const [index, file] of files.entries()) {
      if (file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name)) {
        incomingAssets.push({
          id: `upload-text-${Date.now()}-${index}`,
          type: 'text',
          title: file.name.replace(/\.[^.]+$/, '') || '导入文本',
          content: await file.text(),
          source: 'upload',
          createdAt: now,
          updatedAt: now,
        })
        continue
      }
      if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) continue
      const record = await saveCanvasMedia(workspaceProject.id, file)
      incomingAssets.push({
        id: `upload-${record.id}`,
        type: record.kind === 'video' ? 'video' : 'image',
        title: file.name.replace(/\.[^.]+$/, '') || '导入素材',
        content: `外部导入的${record.kind === 'video' ? '视频' : '图片'}资产`,
        source: 'upload',
        mediaId: record.id,
        createdAt: now,
        updatedAt: now,
      })
    }
    if (!incomingAssets.length) {
      showToast('请选择文本、图片或视频文件')
      return
    }
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      assets: upsertWorkspaceAssets(currentProject.assets, incomingAssets),
      updatedAt: now,
    }))
    showToast(`已导入 ${incomingAssets.length} 个资产`)
  }

  const deleteSelectedAssets = () => {
    if (!selectedAssetIds.length) return
    const selectedIds = new Set(selectedAssetIds)
    workspaceProject.assets
      .filter((asset) => selectedIds.has(asset.id) && asset.mediaId)
      .forEach((asset) => { void deleteCanvasMedia(asset.mediaId as string) })
    const now = new Date().toISOString()
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      assets: currentProject.assets.filter((asset) => !selectedIds.has(asset.id)),
      updatedAt: now,
    }))
    setSelectedAssetIds([])
    showToast('所选资产已删除')
  }

  const deleteSelectedCreations = () => {
    if (!selectedCreationIds.length) return
    const selectedIds = new Set(selectedCreationIds)
    workspaceProject.generatedAssets
      .filter((asset) => selectedIds.has(asset.id) && asset.mediaId)
      .forEach((asset) => { void deleteCanvasMedia(asset.mediaId as string) })
    const now = new Date().toISOString()
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      generatedAssets: currentProject.generatedAssets.filter((asset) => !selectedIds.has(asset.id)),
      updatedAt: now,
    }))
    const nextHistory = historyRef.current.flatMap((item) => {
      if (selectedIds.has(`history-${item.id}-missing`)) return []
      const resultUrls = item.resultUrls.filter((_, index) => !selectedIds.has(`history-${item.id}-${index}`))
      if (resultUrls.length === item.resultUrls.length) return [item]
      return resultUrls.length ? [{ ...item, resultUrls }] : []
    })
    saveHistory(nextHistory)
    setSelectedCreationIds([])
    showToast(`已删除 ${selectedIds.size} 条创作内容`)
  }

  const updateTextDocument = (
    patch: Partial<{ title: string; content: string; templateId: TextTemplateId }>,
  ) => {
    const now = new Date().toISOString()
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      textDocument: { ...currentProject.textDocument, ...patch, updatedAt: now },
      updatedAt: now,
    }))
  }

  const saveTextDocument = (openCanvas = false) => {
    const document = workspaceProject.textDocument
    if (!document.content.trim()) {
      showToast('请先生成或输入文本内容')
      return
    }

    const now = new Date().toISOString()
    const existingAsset = workspaceProject.assets.find((asset) => asset.id === `text-${document.id}`)
    const nextAsset = {
      ...createTextAsset(document.title, document.content, 'text', now),
      id: `text-${document.id}`,
      createdAt: existingAsset?.createdAt ?? now,
    }
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      assets: upsertWorkspaceAssets(currentProject.assets, [nextAsset]),
      updatedAt: now,
    }))
    showToast(openCanvas ? '文本已保存到资产库，可在画布中手动添加' : '文本已保存到资产库')
    if (openCanvas) setWorkspaceView('canvas')
  }

  const saveTextVersion = () => {
    const now = new Date().toISOString()
    const nextDocument = appendTextVersion(workspaceProject.textDocument, now)
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      textDocument: nextDocument,
      updatedAt: now,
    }))
    showToast('当前内容已保存为新版本')
  }

  const restoreSelectedTextVersion = () => {
    if (!selectedTextVersion) return
    const now = new Date().toISOString()
    const nextDocument = restoreTextVersion(workspaceProject.textDocument, selectedTextVersion.id, now)
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      textDocument: nextDocument,
      updatedAt: now,
    }))
    showToast('已恢复该版本，并保留为新的当前版本')
  }

  const openAgentDeliverable = (asset: WorkspaceAsset) => {
    if (asset.type !== 'text') {
      setWorkspaceView('creations')
      showToast('可在创作内容中手动添加到资产库')
      return
    }

    const now = new Date().toISOString()
    setWorkspaceProject((currentProject) => ({
      ...currentProject,
      textDocument: appendTextVersion({
        ...currentProject.textDocument,
        title: asset.title,
        content: asset.content,
        templateId: 'brand',
      }, now),
      updatedAt: now,
    }))
    setCreationMode('text')
    showToast('已载入文本工作台，并保留为新版本')
  }

  const startAgentCreation = async (mode: 'agent' | 'text') => {
    const cleanPrompt = prompt.trim()
    if (!cleanPrompt) {
      promptInputRef.current?.focus()
      showToast('请先描述这次创作目标')
      return
    }
    if (!isVolinkConfigured(volinkSettings)) {
      setSettingsProvider('volink')
      setSettingsOpen(true)
      showSavedNotice(volinkSettings.apiKey.trim() ? '请选择 Volink 文本模型' : '请先填写 Volink API Key')
      return
    }

    setAgentRunning(true)
    setAgentSteps(INITIAL_AGENT_STEPS.map((step, index) => ({ ...step, status: index === 0 ? 'running' : 'waiting' })))
    try {
      const now = new Date().toISOString()
      setAgentSteps((steps) => steps.map((step, index) => ({ ...step, status: index === 0 ? 'done' : index === 1 ? 'running' : 'waiting' })))
      if (mode === 'text') {
        const document = workspaceProject.textDocument
        const generatedText = await generateVolinkText(volinkSettings, {
          prompt: cleanPrompt,
          systemPrompt: TEXT_TEMPLATE_PROMPTS[document.templateId],
        })
        const generatedAsset = createTextAsset(cleanPrompt.slice(0, 22) || '未命名文本', generatedText, 'agent', now)
        setWorkspaceProject((currentProject) => ({
          ...currentProject,
          brief: cleanPrompt,
          generatedAssets: upsertWorkspaceAssets(currentProject.generatedAssets, [generatedAsset]),
          textDocument: appendTextVersion({
            ...currentProject.textDocument,
            title: cleanPrompt.slice(0, 22) || currentProject.textDocument.title,
            content: generatedText,
            updatedAt: now,
          }, now),
          updatedAt: now,
        }))
        showToast('Volink 文本已生成，可继续编辑或发送到画布')
      } else {
        const response = await generateVolinkText(volinkSettings, {
          prompt: cleanPrompt,
          jsonMode: true,
          systemPrompt: '你是一名创意总监。请根据用户目标输出 JSON 对象，且只能包含 copy、imagePlan、videoPlan 三个字符串字段。copy 是完整文案方案；imagePlan 是可直接用于生图的主视觉提示与构图方案；videoPlan 是可直接用于生成视频的镜头、动作和节奏方案。不要输出 Markdown。',
        })
        const assets = buildVolinkAgentAssets(cleanPrompt, parseVolinkAgentPlan(response), now)
        setWorkspaceProject((currentProject) => ({
          ...currentProject,
          brief: cleanPrompt,
          generatedAssets: upsertWorkspaceAssets(currentProject.generatedAssets, assets),
          lastAgentRun: createAgentRun(cleanPrompt, assets, now),
          updatedAt: now,
        }))
        showToast('Volink 创作方案已生成，可在创作内容中查看')
        void runWorkflow(cleanPrompt)
      }
      setAgentSteps((steps) => steps.map((step) => ({ ...step, status: 'done' })))
    } catch (error) {
      showToast(getErrorMessage(normalizeVolinkError(error)))
      setAgentSteps(INITIAL_AGENT_STEPS)
    } finally {
      setAgentRunning(false)
    }
  }

  const handleCreate = () => {
    if (creationMode === 'agent' || creationMode === 'text') {
      void startAgentCreation(creationMode)
      return
    }
    void runWorkflow()
  }

  const selectProvider = (providerId: ProviderId) => {
    setActiveProvider(providerId)
    setSettingsProvider(providerId)
    window.localStorage.setItem(ACTIVE_PROVIDER_KEY, providerId)
  }

  const selectRunningHubWorkflow = (workflowId: string) => {
    const workflow = getAvailableRunningHubWorkflows(runningHubWorkflows).find((item) => item.id === workflowId)
    if (!workflow) return
    try {
      persistActiveWorkflow(workflow.id)
    } catch {
      showToast('浏览器无法保存工作流选择')
    }
  }

  const persistRunningHubWorkflows = (workflows: RunningHubWorkflow[]) => {
    window.localStorage.setItem(RUNNINGHUB_WORKFLOWS_KEY, JSON.stringify(workflows))
    setRunningHubWorkflows(workflows)
  }

  const persistActiveWorkflow = (workflowId: string) => {
    if (workflowId) {
      window.localStorage.setItem(ACTIVE_RUNNINGHUB_WORKFLOW_KEY, workflowId)
    } else {
      window.localStorage.removeItem(ACTIVE_RUNNINGHUB_WORKFLOW_KEY)
    }
    setActiveWorkflowId(workflowId)
  }

  const saveWorkflowEditor = () => {
    if (!editingWorkflow) return
    const validationMessage = validateRunningHubWorkflow(editingWorkflow)
    if (validationMessage) {
      showSavedNotice(validationMessage)
      return
    }

    try {
      const nextWorkflows = upsertRunningHubWorkflow(runningHubWorkflows, editingWorkflow)
      persistRunningHubWorkflows(nextWorkflows)
      const selectedWorkflow = getWorkflowOrFallback(nextWorkflows, activeWorkflowId)
      if (!selectedWorkflow || selectedWorkflow.id !== activeWorkflowId) {
        const fallbackId = selectedWorkflow?.id ?? ''
        persistActiveWorkflow(fallbackId)
      }
      setEditingWorkflow(null)
      showSavedNotice('工作流已保存')
    } catch (error) {
      showSavedNotice(getErrorMessage(error))
    }
  }

  const deleteWorkflow = (workflowId: string) => {
    try {
      const nextWorkflows = removeRunningHubWorkflow(runningHubWorkflows, workflowId)
      persistRunningHubWorkflows(nextWorkflows)

      if (workflowId === activeWorkflowId) {
        const fallback = getWorkflowOrFallback(nextWorkflows, '')
        persistActiveWorkflow(fallback?.id ?? '')
      }

      if (editingWorkflow?.id === workflowId) setEditingWorkflow(null)
      showSavedNotice('工作流已删除')
    } catch {
      showSavedNotice('浏览器无法保存更改，请检查存储权限或空间')
    }
  }

  const restoreBuiltInWorkflows = () => {
    try {
      const customWorkflows = runningHubWorkflows.filter(
        (workflow) => !builtInRunningHubWorkflows.some((builtIn) => builtIn.id === workflow.id),
      )
      const nextWorkflows = [...cloneBuiltInWorkflows(), ...customWorkflows]
      persistRunningHubWorkflows(nextWorkflows)
      const fallback = getWorkflowOrFallback(nextWorkflows, activeWorkflowId)
      persistActiveWorkflow(fallback?.id ?? '')
      showSavedNotice('内置工作流已恢复')
    } catch {
      showSavedNotice('浏览器无法保存更改，请检查存储权限或空间')
    }
  }

  const copyImage = async (url: string) => {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('Clipboard API is unavailable')
      }

      const imageBlob = await fetchImageAsPng(url)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': imageBlob })])
      showToast('图片已复制')
    } catch {
      showToast('复制图片失败，请使用下载')
    }
  }

  const downloadResult = async (url: string, index: number) => {
    if (downloadInProgressRef.current) return

    downloadInProgressRef.current = true
    setDownloadingUrl(url)
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      const blob = await response.blob()
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = makeDownloadFilename(url, blob.type, index)
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      showToast('下载已开始')
    } catch {
      showToast('下载失败，请稍后重试或在图片上右键保存')
    } finally {
      downloadInProgressRef.current = false
      setDownloadingUrl('')
    }
  }

  const refreshJobResult = async (item: GenerationItem) => {
    const providerId = item.providerId ?? 'runninghub'
    if (providerId === 'gemini') {
      showToast('NanoBanana 请求会同步返回，不需要刷新任务')
      return
    }

    const adapter = providerId === 'ark' ? arkAdapter : runningHubAdapter
    const settings = providerId === 'ark' ? arkSettings : runningHubSettings
    if (!settings.apiKey.trim()) {
      setSettingsProvider(providerId)
      setSettingsOpen(true)
      showSavedNotice(`请先填写${providerId === 'ark' ? '火山方舟' : ' RunningHub'} API Key`)
      return
    }

    if (!item.taskId) {
      showToast('这个任务没有保存 Task ID，无法刷新结果')
      return
    }

    setIsGenerating(true)
    setActiveJob({ ...item, errorMessage: undefined })

    try {
      const queryData = providerId === 'ark'
        ? await arkAdapter.queryTask?.(arkSettings, item.taskId)
        : await runningHubAdapter.queryTask?.(runningHubSettings, item.taskId)
      if (!queryData) throw new Error(`${adapter.name} 未提供任务查询能力。`)
      const refreshedJob = mergeProviderTask(item, queryData)

      setActiveJob(refreshedJob)
      upsertHistory(refreshedJob)
      await persistGeneratedResults(refreshedJob)
      showToast(refreshedJob.status === 'SUCCESS' ? '结果已刷新' : '任务仍在生成')
    } catch (error) {
      const failedJob: GenerationItem = {
        ...item,
        status: 'FAILED',
        errorMessage: getErrorMessage(error),
      }
      setActiveJob(failedJob)
      upsertHistory(failedJob)
    } finally {
      setIsGenerating(false)
    }
  }

  const openReferencePicker = () => {
    fileInputRef.current?.click()
  }

  const selectReferenceImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''

    if (!file) {
      return
    }

    if (!file.type.startsWith('image/')) {
      showToast('请上传图片文件')
      return
    }

    if (referenceImage) {
      URL.revokeObjectURL(referenceImage.url)
    }

    setReferenceImage({
      name: file.name,
      url: URL.createObjectURL(file),
      file,
    })
    showToast(activeProvider === 'gemini' ? '参考图已添加，将使用图生图' : '参考图已添加')
  }

  const clearReferenceImage = () => {
    setReferenceImage((currentImage) => {
      if (currentImage) {
        URL.revokeObjectURL(currentImage.url)
      }

      return null
    })
  }

  const runWorkflow = async (
    promptOverride?: string,
    providerOverride?: ProviderId,
    workflowOverride?: RunningHubWorkflow,
    modeOverride?: GenerationMode,
  ) => {
    const cleanPrompt = (promptOverride ?? prompt).trim()
    const providerId = providerOverride ?? activeProvider
    const workflow = providerId === 'runninghub' ? workflowOverride ?? activeWorkflow : undefined
    const runningHubRequestSettings = { ...runningHubSettings, workflow }

    const configured = providerId === 'gemini'
      ? geminiAdapter.isConfigured(geminiSettings)
      : providerId === 'ark'
        ? arkAdapter.isConfigured(arkSettings)
        : runningHubAdapter.isConfigured(runningHubRequestSettings)

    if (!configured) {
      setSettingsProvider(providerId)
      setSettingsOpen(true)
      showSavedNotice(
        providerId === 'gemini'
          ? '请补全 NanoBanana 连接设置'
          : providerId === 'ark'
            ? '请补全火山方舟视频模型设置'
            : runningHubSettings.apiKey.trim()
            ? '请先添加并选择 RunningHub 工作流'
            : '请先填写 RunningHub API Key',
      )
      return
    }

    if (!cleanPrompt) {
      setActiveJob({
        id: crypto.randomUUID(),
        title: '请输入创作描述',
        prompt: '',
        status: 'FAILED',
        resultUrls: [],
        errorMessage: '先描述你想生成的内容，再开始生成。',
        createdAt: new Date().toISOString(),
      })
      return
    }

    const imageInput = referenceImage
    const mode = resolveGenerationMode(providerId, Boolean(imageInput), workflow?.capability, modeOverride)

    if (providerId === 'runninghub' && mode !== 'text-to-image' && !imageInput) {
      showToast('当前工作流需要先上传参考图')
      return
    }

    const job: GenerationItem = {
      id: crypto.randomUUID(),
        projectId: workspaceProject.id,
      title: makeTitle(cleanPrompt),
      prompt: cleanPrompt,
      providerId,
      mode,
      workflow: providerId === 'runninghub' ? workflow : undefined,
      status: 'RUNNING',
      resultUrls: [],
      createdAt: new Date().toISOString(),
    }

    setIsGenerating(true)
    setActiveJob(job)
    dismissedJobIdsRef.current.delete(job.id)

    let trackedJob = job

    try {
      if (imageInput) {
        showToast(providerId === 'gemini' ? '正在读取参考图' : providerId === 'ark' ? '正在读取首帧图片' : '正在上传参考图到 RunningHub')
      }

      const submitData =
        providerId === 'gemini'
          ? await submitGeminiWorkflow(geminiSettings, cleanPrompt, mode, imageInput?.file)
          : providerId === 'ark'
            ? await submitArkWorkflow(arkSettings, cleanPrompt, mode, imageInput?.file)
            : await submitRunningHubWorkflow(runningHubRequestSettings, cleanPrompt, mode, imageInput?.file)

      trackedJob = mergeProviderTask(job, submitData)
      setActiveJob(trackedJob)
      upsertHistory(trackedJob)
      await persistGeneratedResults(trackedJob)

      if (providerId === 'runninghub' || providerId === 'ark') {
        if (!trackedJob.taskId) {
          throw new Error(`提交成功，但 ${providerId === 'ark' ? '火山方舟' : 'RunningHub'} 没有返回任务 ID。`)
        }

        const completedJob = await pollAsyncTask(trackedJob, providerId)
        if (!dismissedJobIdsRef.current.has(completedJob.id)) {
          setActiveJob(completedJob)
          upsertHistory(completedJob, false)
          await persistGeneratedResults(completedJob)
        }
      }
    } catch (error) {
      const adapter = providerId === 'gemini' ? geminiAdapter : providerId === 'ark' ? arkAdapter : runningHubAdapter
      const failedJob: GenerationItem = {
        ...trackedJob,
        status: 'FAILED',
        errorMessage: getErrorMessage(adapter.normalizeError(error)),
      }
      if (!dismissedJobIdsRef.current.has(failedJob.id)) {
        setActiveJob(failedJob)
        upsertHistory(failedJob)
      }
    } finally {
      setIsGenerating(false)
    }
  }

  const pollAsyncTask = async (job: GenerationItem, providerId: 'runninghub' | 'ark'): Promise<GenerationItem> => {
    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
      await wait(POLL_INTERVAL_MS)

      if (!job.taskId) {
        throw new Error(`${providerId === 'ark' ? '火山方舟' : 'RunningHub'} 未提供可查询的任务 ID。`)
      }

      const queryData = providerId === 'ark'
        ? await arkAdapter.queryTask!(arkSettings, job.taskId)
        : await runningHubAdapter.queryTask!(runningHubSettings, job.taskId)

      const nextStatus = queryData.status
      const nextJob = { ...job, status: nextStatus }
      setActiveJob(nextJob)

      if (nextStatus === 'SUCCESS') {
        const resultUrls = extractProviderUrls(queryData)

        return {
          ...nextJob,
          resultUrls,
          errorMessage: resultUrls.length ? undefined : '任务成功，但没有返回结果链接。',
        }
      }

      if (nextStatus === 'FAILED') {
        throw new Error(queryData.errorMessage || `${providerId === 'ark' ? '火山方舟' : 'RunningHub'} 任务生成失败。`)
      }
    }

    return {
      ...job,
      status: 'PENDING_RESULT',
      errorMessage: `仍在生成，可稍后刷新结果。${providerId === 'ark' ? '方舟' : 'RunningHub'}任务会继续运行。`,
    }
  }

  const generateCanvasText = async (canvasPrompt: string, sourceTitle: string): Promise<CanvasAsset> => {
    if (!isVolinkConfigured(volinkSettings)) {
      setSettingsProvider('volink')
      setSettingsOpen(true)
      showSavedNotice(volinkSettings.apiKey.trim() ? '请选择 Volink 文本模型' : '请先填写 Volink API Key')
      throw new Error('请先完成 Volink 文本模型设置。')
    }
    try {
      const result = await generateVolinkText(volinkSettings, {
        prompt: canvasPrompt,
        systemPrompt: '你是画布中的创作文本助手。请结合输入内容生成可直接交给下游图片或视频节点使用的清晰文本；只输出最终文本，不解释过程。',
      })
      const now = new Date().toISOString()
      const asset = createTextAsset(`${sourceTitle.trim() || '文本节点'}｜生成文本`, result, 'agent', now)
      setWorkspaceProject((currentProject) => ({
        ...currentProject,
        generatedAssets: upsertWorkspaceAssets(currentProject.generatedAssets, [asset]),
        updatedAt: now,
      }))
      showToast('文本已生成，并保留在创作内容中')
      return { id: asset.id, title: asset.title, prompt: asset.content, type: 'text' }
    } catch (error) {
      throw normalizeVolinkError(error)
    }
  }

  const generateCanvasImage = async (
    canvasPrompt: string,
    sourceTitle: string,
    workflowId?: string,
    imageUrl?: string,
    imageName?: string,
    mimeType?: string,
  ): Promise<CanvasAsset> => {
    const availableWorkflows = getAvailableRunningHubWorkflows(runningHubWorkflows)
    const target = resolveCanvasImageTarget(workflowId, activeProvider, availableWorkflows)
    const providerId = target.providerId
    const workflow = target.providerId === 'runninghub' ? target.workflow : undefined
    const mode: GenerationMode = providerId === 'gemini'
      ? imageUrl ? 'image-to-image' : 'text-to-image'
      : workflow?.capability === 'image-to-image' ? 'image-to-image' : 'text-to-image'
    const runningHubRequestSettings = { ...runningHubSettings, workflow }

    const configured = providerId === 'gemini'
      ? geminiAdapter.isConfigured(geminiSettings)
      : runningHubAdapter.isConfigured(runningHubRequestSettings)
    if (!configured) {
      setSettingsProvider(providerId)
      setSettingsOpen(true)
      showSavedNotice(providerId === 'gemini'
        ? '请补全 NanoBanana 连接设置'
        : runningHubSettings.apiKey.trim() ? '请先添加并启用生图工作流' : '请先填写 RunningHub API Key')
      throw new Error(`请先完成 ${providerId === 'gemini' ? 'NanoBanana' : 'RunningHub'} 生图设置。`)
    }
    if (mode === 'image-to-image' && !imageUrl) {
      throw new Error('当前图生图工作流需要先导入参考图片。')
    }

    const jobId = crypto.randomUUID()
    const title = `${sourceTitle.trim() || makeTitle(canvasPrompt)}｜生成图片`
    const startedAt = new Date().toISOString()
    const runningJob: GenerationItem = {
      id: jobId,
      projectId: workspaceProject.id,
      title,
      prompt: canvasPrompt,
      providerId,
      mode,
      workflow,
      status: 'RUNNING',
      resultUrls: [],
      createdAt: startedAt,
    }
    upsertHistory(runningJob)

    try {
      const media = mode === 'image-to-image' && imageUrl
        ? [providerId === 'gemini'
            ? await prepareCanvasGeminiImageMedia(geminiSettings, imageUrl, imageName, mimeType)
            : await prepareCanvasImageMedia(runningHubRequestSettings, imageUrl, imageName, mimeType)]
        : undefined
      const result = providerId === 'gemini'
        ? await runCanvasImageGeneration({
            adapter: geminiAdapter,
            settings: geminiSettings,
            capability: mode,
            prompt: canvasPrompt,
            media,
          })
        : await runCanvasImageGeneration({
            adapter: runningHubAdapter,
            settings: runningHubRequestSettings,
            capability: mode,
            prompt: canvasPrompt,
            media,
          })
      const asset: WorkspaceAsset = {
        id: `generation-${result.taskId ?? jobId}`,
        type: 'image',
        title,
        content: canvasPrompt,
        source: 'generation',
        url: result.url,
        createdAt: startedAt,
        updatedAt: new Date().toISOString(),
      }
      const completedJob: GenerationItem = {
        ...runningJob,
        taskId: result.taskId,
        status: 'SUCCESS',
        resultUrls: [result.url],
      }
      upsertHistory(completedJob)
      await persistGeneratedResults(completedJob)
      showToast('图片已生成，可在创作内容中手动归档')
      return {
        id: asset.id,
        title: asset.title,
        prompt: asset.content,
        type: 'image',
        url: asset.url,
      }
    } catch (error) {
      const adapter = providerId === 'gemini' ? geminiAdapter : runningHubAdapter
      const normalizedError = adapter.normalizeError(error)
      upsertHistory({
        ...runningJob,
        status: 'FAILED',
        errorMessage: getErrorMessage(normalizedError),
      })
      throw normalizedError
    }
  }

  const generateCanvasVideo = async (
    canvasPrompt: string,
    sourceTitle: string,
    imageUrl: string,
    imageName?: string,
    mimeType?: string,
    workflowId?: string,
  ): Promise<CanvasAsset> => {
    const useArk = workflowId === 'ark:video'
    const availableWorkflows = getAvailableRunningHubWorkflows(runningHubWorkflows)
    const workflow = useArk
      ? undefined
      : availableWorkflows.find((item) => item.id === workflowId && item.capability === 'image-to-video')
        ?? availableWorkflows.find((item) => item.capability === 'image-to-video')
    const settings = { ...runningHubSettings, workflow }

    const configured = useArk ? arkAdapter.isConfigured(arkSettings) : runningHubAdapter.isConfigured(settings)
    if (!configured) {
      setSettingsProvider(useArk ? 'ark' : 'runninghub')
      setSettingsOpen(true)
      showSavedNotice(useArk
        ? '请先填写火山方舟 API Key 和视频模型 ID'
        : runningHubSettings.apiKey.trim() ? '请先添加并启用图生视频工作流' : '请先填写 RunningHub API Key')
      throw new Error(`请先完成${useArk ? '火山方舟视频模型' : ' RunningHub API Key 和图生视频工作流'}设置。`)
    }

    const jobId = crypto.randomUUID()
    const title = `${sourceTitle.trim() || makeTitle(canvasPrompt)}｜生成视频`
    const startedAt = new Date().toISOString()
    const runningJob: GenerationItem = {
      id: jobId,
      projectId: workspaceProject.id,
      title,
      prompt: canvasPrompt,
      providerId: useArk ? 'ark' : 'runninghub',
      mode: 'image-to-video',
      workflow,
      status: 'RUNNING',
      resultUrls: [],
      createdAt: startedAt,
    }
    upsertHistory(runningJob)

    try {
      const result = useArk
        ? await runCanvasVideoGeneration({
            adapter: arkAdapter,
            settings: arkSettings,
            prompt: canvasPrompt,
            media: [await prepareCanvasArkImageMedia(arkSettings, imageUrl, imageName, mimeType)],
          })
        : await runCanvasVideoGeneration({
            adapter: runningHubAdapter,
            settings,
            prompt: canvasPrompt,
            media: [await prepareCanvasImageMedia(settings, imageUrl, imageName, mimeType)],
          })
      const asset: WorkspaceAsset = {
        id: `generation-${result.taskId ?? jobId}`,
        type: 'video',
        title,
        content: canvasPrompt,
        source: 'generation',
        url: result.url,
        createdAt: startedAt,
        updatedAt: new Date().toISOString(),
      }
      const completedJob: GenerationItem = {
        ...runningJob,
        taskId: result.taskId,
        status: 'SUCCESS',
        resultUrls: [result.url],
      }
      upsertHistory(completedJob)
      await persistGeneratedResults(completedJob)
      showToast('视频已生成，可在创作内容中手动归档')
      return {
        id: asset.id,
        title: asset.title,
        prompt: asset.content,
        type: 'video',
        url: asset.url,
      }
    } catch (error) {
      const normalizedError = (useArk ? arkAdapter : runningHubAdapter).normalizeError(error)
      upsertHistory({
        ...runningJob,
        status: 'FAILED',
        errorMessage: getErrorMessage(normalizedError),
      })
      throw normalizedError
    }
  }

  return (
    <main className={`app-shell ${workspaceView === 'canvas' ? 'is-canvas-mode' : ''} ${sidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}>
      <div className="scene" aria-hidden="true">
        <AuroraBackground />
        <div className="grid-glow" />
      </div>
      <aside className="main-sidebar">
        <div className="sidebar-brand">
          <img src="/favicon.png" alt="" />
          <span>Agent</span>
          <button
            className="sidebar-collapse-button"
            type="button"
            aria-label={sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'}
            title={sidebarCollapsed ? '展开侧边栏' : '折叠侧边栏'}
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
          >
            {sidebarCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          </button>
        </div>
        <button
          className="new-project-button"
          type="button"
          onClick={createNewProject}
        >
          <Plus aria-hidden="true" />新建项目
        </button>

        <nav className="sidebar-nav" aria-label="工作区导航">
          <button className={workspaceView === 'agent' ? 'is-active' : ''} type="button" onClick={() => setWorkspaceView('agent')}>
            <Bot aria-hidden="true" />Agent 工作台
          </button>
          <button className={workspaceView === 'canvas' ? 'is-active' : ''} type="button" onClick={() => setWorkspaceView('canvas')}>
            <MousePointer2 aria-hidden="true" />创作画布
          </button>
          <button className={workspaceView === 'assets' ? 'is-active' : ''} type="button" onClick={() => setWorkspaceView('assets')}>
            <Boxes aria-hidden="true" />资产库存
          </button>
          <button className={workspaceView === 'creations' ? 'is-active' : ''} type="button" onClick={() => setWorkspaceView('creations')}>
            <Sparkles aria-hidden="true" />创作内容
          </button>
          <button type="button" onClick={() => { setSettingsOpen(false); setHistoryOpen(true) }}>
            <Clock3 aria-hidden="true" />创作记录
          </button>
          <button className={workspaceView === 'projects' ? 'is-active' : ''} type="button" onClick={() => setWorkspaceView('projects')}>
            <FolderKanban aria-hidden="true" />我的项目
          </button>
          <button type="button" onClick={() => { setHistoryOpen(false); setSettingsOpen(true) }}>
            <Settings2 aria-hidden="true" />设置
          </button>
        </nav>

      </aside>

      <section className="app-main">
        {workspaceView !== 'canvas' && (
          <header className="workspace-header">
            <p>Creative Workshop</p>
          </header>
        )}
        <div className="main-content">
          {workspaceView === 'agent' && (
            <div className="agent-layout">
              <section className="agent-center">
                <section className="creation-panel" aria-label="Agent 创作入口">
                  <div className="creation-tabs">
                    <button className={creationMode === 'agent' ? 'is-active' : ''} type="button" onClick={() => setCreationMode('agent')}><Bot aria-hidden="true" />Agent 创作</button>
                    <button className={creationMode === 'text' ? 'is-active' : ''} type="button" onClick={() => setCreationMode('text')}><Type aria-hidden="true" />文本创作</button>
                    <button className="canvas-entry-tab" type="button" onClick={() => setWorkspaceView('canvas')}><LayoutGrid aria-hidden="true" />进入画布</button>
                  </div>

                  {referenceImage && (
                    <div className="reference-preview">
                      <img src={referenceImage.url} alt="" />
                      <button type="button" onClick={clearReferenceImage} aria-label="移除参考图">×</button>
                    </div>
                  )}
                  <textarea
                    ref={promptInputRef}
                    value={prompt}
                    maxLength={2000}
                    onChange={(event) => setPrompt(event.target.value)}
                    placeholder={creationMode === 'agent'
                      ? '描述完整创作目标，例如：为夏季饮品制作小红书文案、三张海报和一条短视频…'
                      : creationMode === 'text'
                        ? '描述文本主题、受众、渠道和语气…'
                        : creationMode === 'video'
                          ? '描述画面如何运动、镜头语言和节奏…'
                          : '描述想生成的画面，或上传参考图片…'}
                  />
                  <div className="creation-options">
                    <div>
                      {creationMode === 'text' ? (
                        <>
                          <StyledSelect
                            className="model-select"
                            label="文本模型"
                            value={volinkSettings.modelId}
                            options={textModelOptions}
                            onChange={(value) => setVolinkSettings((current) => ({ ...current, modelId: value }))}
                          />
                          <StyledSelect
                            className="workflow-select"
                            label="文本模板"
                            value={workspaceProject.textDocument.templateId}
                            options={TEXT_TEMPLATES.map((template) => ({ value: template.id, label: template.label }))}
                            onChange={(value) => updateTextDocument({ templateId: value as TextTemplateId })}
                          />
                        </>
                      ) : (
                        <>
                          <button type="button" onClick={openReferencePicker}><Plus aria-hidden="true" />参考图</button>
                          <StyledSelect
                            className="provider-select"
                            label="创作平台"
                            value={activeProvider}
                            options={[
                              { value: 'runninghub', label: 'RunningHub' },
                              { value: 'gemini', label: 'NanoBanana' },
                              { value: 'ark', label: 'Seedance 视频' },
                            ]}
                            onChange={(value) => selectProvider(value as ProviderId)}
                          />
                          {activeProvider === 'runninghub' && (
                            <StyledSelect
                              className="workflow-select"
                              label="工作流"
                              value={activeWorkflow?.id ?? ''}
                              options={getAvailableRunningHubWorkflows(runningHubWorkflows).map((workflow) => ({ value: workflow.id, label: workflow.name }))}
                              onChange={selectRunningHubWorkflow}
                            />
                          )}
                          {activeProvider === 'ark' ? (
                            <>
                              <StyledSelect
                                className="aspect-select"
                                label="视频比例"
                                value={arkSettings.ratio}
                                options={ASPECT_RATIO_OPTIONS}
                                onChange={(value) => setArkSettings((current) => ({ ...current, ratio: value as ArkSettings['ratio'] }))}
                              />
                              <StyledSelect
                                className="quality-select"
                                label="视频清晰度"
                                value={arkSettings.resolution}
                                options={ARK_RESOLUTION_OPTIONS}
                                onChange={(value) => setArkSettings((current) => ({ ...current, resolution: value as ArkSettings['resolution'] }))}
                              />
                              <StyledSelect
                                className="quality-select"
                                label="视频时长"
                                value={String(arkSettings.duration)}
                                options={ARK_DURATION_OPTIONS}
                                onChange={(value) => setArkSettings((current) => ({ ...current, duration: Number(value) }))}
                              />
                            </>
                          ) : (
                            <>
                              <StyledSelect className="aspect-select" label="画面比例" value={aspectRatio} options={ASPECT_RATIO_OPTIONS} onChange={setAspectRatio} />
                              <StyledSelect className="quality-select" label="清晰度" value={quality} options={QUALITY_OPTIONS} onChange={setQuality} />
                            </>
                          )}
                        </>
                      )}
                    </div>
                    <button className="create-button" type="button" disabled={agentRunning || isGenerating} onClick={handleCreate}>
                      {agentRunning || isGenerating ? <span className="create-spinner" /> : <Sparkles aria-hidden="true" />}
                      {agentRunning ? '正在创作' : isGenerating ? '正在生成' : creationMode === 'agent' ? '开始创作' : creationMode === 'text' ? '生成草稿' : '生成内容'}
                    </button>
                  </div>
                </section>

                {creationMode === 'text' && (
                  <section className="text-workspace" aria-label="文本创作工作台">
                    <div className="text-workspace-heading">
                      <div><p>文本工作台</p><span>{agentRunning ? '正在组织文本结构…' : '内容会自动保存到当前项目'}</span></div>
                      <span className="text-template-badge">
                        {TEXT_TEMPLATES.find((template) => template.id === workspaceProject.textDocument.templateId)?.label}
                      </span>
                    </div>
                    <div className="text-template-list" aria-label="文本模板">
                      {TEXT_TEMPLATES.map((template) => (
                        <button
                          className={workspaceProject.textDocument.templateId === template.id ? 'is-active' : ''}
                          type="button"
                          key={template.id}
                          onClick={() => updateTextDocument({ templateId: template.id })}
                        >
                          <strong>{template.label}</strong><span>{template.description}</span>
                        </button>
                      ))}
                    </div>
                    <section className="text-version-panel" aria-label="文本版本记录">
                      <div className="text-version-heading">
                        <div><strong>版本记录</strong><span>{workspaceProject.textDocument.versions.length} 个版本，最多保留 20 个</span></div>
                        <button type="button" onClick={saveTextVersion}><Plus aria-hidden="true" />保存版本</button>
                      </div>
                      <div className="text-version-list">
                        {workspaceProject.textDocument.versions.map((version, index) => (
                          <button
                            className={version.id === selectedTextVersion?.id ? 'is-active' : ''}
                            type="button"
                            key={version.id}
                            onClick={() => setSelectedTextVersionId(version.id)}
                          >
                            <strong>版本 {workspaceProject.textDocument.versions.length - index}</strong>
                            <span>{new Date(version.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                          </button>
                        ))}
                      </div>
                      {selectedTextVersion && (
                        <div className="text-version-preview">
                          <div><strong>{selectedTextVersion.title}</strong><span>{selectedTextVersion.content.length} 字</span></div>
                          <p>{selectedTextVersion.content || '这个版本暂无正文内容'}</p>
                          <button type="button" onClick={restoreSelectedTextVersion}><RotateCcw aria-hidden="true" />恢复此版本</button>
                        </div>
                      )}
                    </section>
                    <label className="text-title-field">
                      <span>文档标题</span>
                      <input
                        value={workspaceProject.textDocument.title}
                        onChange={(event) => updateTextDocument({ title: event.target.value })}
                      />
                    </label>
                    <textarea
                      className="text-document-editor"
                      value={workspaceProject.textDocument.content}
                      onChange={(event) => updateTextDocument({ content: event.target.value })}
                      placeholder="生成草稿后，可以继续在这里编辑内容…"
                    />
                    <div className="text-workspace-footer">
                      <span>{workspaceProject.textDocument.content.length} 字 · 已自动保存</span>
                      <div>
                        <button type="button" onClick={() => saveTextDocument(false)}><FileText aria-hidden="true" />保存到资产库</button>
                        <button className="is-primary" type="button" onClick={() => saveTextDocument(true)}><MousePointer2 aria-hidden="true" />发送到画布</button>
                      </div>
                    </div>
                  </section>
                )}

                {creationMode === 'agent' && <section className="agent-progress" aria-label="Agent 执行计划">
                  <div className="section-heading-row">
                    <div>
                      <p>Agent 执行计划</p>
                      <span>{agentRunning ? '正在组织创作任务…' : workspaceProject.lastAgentRun ? `最近完成：${workspaceProject.lastAgentRun.brief}` : '前端演示模式'}</span>
                    </div>
                    <div className="agent-heading-actions">
                      <button type="button" onClick={() => setWorkspaceView('creations')}>查看创作内容</button>
                      <button type="button" onClick={() => setWorkspaceView('canvas')}>进入画布</button>
                    </div>
                  </div>
                  <div className="agent-step-grid">
                    {agentSteps.map((step, index) => (
                      <article className={`agent-step is-${step.status}`} key={step.id}>
                        <span>{step.status === 'done' ? '✓' : index + 1}</span>
                        <div><strong>{step.title}</strong><p>{step.description}</p></div>
                      </article>
                    ))}
                  </div>
                  {agentSteps.every((step) => step.status === 'done') && (
                    <div className="agent-deliverables">
                      {lastAgentAssets.map((asset) => (
                        <article key={asset.id}>
                          <span>{asset.type === 'text' ? <FileText aria-hidden="true" /> : asset.type === 'image' ? <ImageIcon aria-hidden="true" /> : <Play aria-hidden="true" />}</span>
                          <div><small>{asset.type === 'text' ? '文本' : asset.type === 'image' ? '图片方案' : '视频方案'}</small><strong>{asset.title}</strong><p>{asset.content}</p></div>
                          <button type="button" onClick={() => openAgentDeliverable(asset)}>{asset.type === 'text' ? '继续编辑' : '在画布查看'}</button>
                        </article>
                      ))}
                    </div>
                  )}
                </section>}

                {displayJob && (
                  <article className={`result-stage ${displayJob.status === 'FAILED' ? 'is-error' : ''}`}>
                    <div className="section-heading-row"><div><p>最近生成</p><span>{displayJob.title}</span></div></div>
                    {displayJob.status === 'SUCCESS' && displayJob.resultUrls.length > 0 ? (
                      <div className={`result-grid ${displayJob.mode === 'image-to-video' ? 'has-video' : ''}`}>
                        {displayJob.resultUrls.map((url, index) => (
                          <figure className="result-image" key={`${displayJob.id}-${index}`}>
                            {isVideoResult(url, displayJob.mode) ? <video src={url} controls playsInline /> : (
                              <button className="result-image-button" type="button" onClick={() => setViewerImage({ url, alt: displayJob.prompt, index })} aria-label={`查看完整图片${index + 1}`} title="查看完整图片"><img src={url} alt={displayJob.prompt} /></button>
                            )}
                          </figure>
                        ))}
                      </div>
                    ) : <div className="task-state"><div className={`task-orb ${displayJob.status === 'FAILED' ? 'is-error' : ''}`} /><p>{getJobMessage(displayJob)}</p></div>}
                    <div className="result-actions">
                      <button type="button" onClick={() => retryJob(displayJob)} disabled={isGenerating} aria-label="重新生成" title="重新生成"><RotateCcw aria-hidden="true" /></button>
                      {displayJob.taskId && <button type="button" onClick={() => refreshJobResult(displayJob)} disabled={isGenerating} aria-label="刷新结果" title="刷新结果"><RefreshCw aria-hidden="true" /></button>}
                      {displayJob.resultUrls.map((url, index) => (
                        <span className="image-actions" key={url}>
                          <button
                            type="button"
                            onClick={() => addToAssetLibrary({
                              id: `history-${displayJob.id}-${index}`,
                              type: isVideoResult(url, displayJob.mode) ? 'video' : 'image',
                              title: displayJob.title,
                              content: displayJob.prompt,
                              source: 'generation',
                              url,
                              createdAt: displayJob.createdAt,
                              updatedAt: displayJob.createdAt,
                            })}
                            aria-label={`添加结果${index + 1}到资产库`}
                            title="添加到资产库"
                          ><Plus aria-hidden="true" /></button>
                          {!isVideoResult(url, displayJob.mode) && <button type="button" onClick={() => copyImage(url)} aria-label={`复制图片${index + 1}`} title="复制图片"><Copy aria-hidden="true" /></button>}
                          <button type="button" disabled={Boolean(downloadingUrl)} onClick={() => downloadResult(url, index)} aria-label={`下载结果${index + 1}`} title="下载"><Download aria-hidden="true" /></button>
                        </span>
                      ))}
                    </div>
                  </article>
                )}
              </section>

            </div>
          )}

          {workspaceView === 'canvas' && (
            <CreativeCanvas
              key={workspaceProject.id}
              projectId={workspaceProject.id}
              projectName={workspaceProject.name}
              assets={canvasAssets}
              generationOptions={canvasGenerationOptions}
              onExit={() => setWorkspaceView('agent')}
              onRenameProject={renameWorkspaceProject}
              onProjectTouched={touchWorkspaceProject}
              onGenerateText={generateCanvasText}
              onGenerateImage={generateCanvasImage}
              onGenerateVideo={generateCanvasVideo}
            />
          )}

          {workspaceView === 'assets' && (
            <section className="asset-library">
              <input ref={assetUploadInputRef} className="file-input" type="file" multiple accept=".txt,.md,text/plain,text/markdown,image/*,video/*" onChange={handleAssetUpload} />
              <div className="library-heading"><div><p>资产库存</p><h1>当前项目的可用素材</h1><span>仅保存你手动导入或选择归档的文本、图片和视频</span></div><div className="library-heading-actions"><button type="button" onClick={() => assetUploadInputRef.current?.click()}><Upload aria-hidden="true" />外部上传</button><button type="button" disabled={!filteredAssets.length} onClick={() => setSelectedAssetIds((ids) => allFilteredAssetsSelected ? ids.filter((id) => !filteredAssets.some((asset) => asset.id === id)) : Array.from(new Set([...ids, ...filteredAssets.map((asset) => asset.id)])))}><Check aria-hidden="true" />{allFilteredAssetsSelected ? '取消全选' : '全选当前'}</button><button type="button" disabled={!selectedAssetIds.length} onClick={deleteSelectedAssets}><Trash2 aria-hidden="true" />删除所选{selectedAssetIds.length ? `（${selectedAssetIds.length}）` : ''}</button><button type="button" onClick={() => setWorkspaceView('canvas')}><MousePointer2 aria-hidden="true" />进入画布</button></div></div>
              <div className="library-filters">
                {([
                  ['all', '全部'],
                  ['text', '文本'],
                  ['image', '图片'],
                  ['video', '视频'],
                ] as Array<[AssetFilter, string]>).map(([value, label]) => (
                  <button className={assetFilter === value ? 'is-active' : ''} type="button" key={value} onClick={() => setAssetFilter(value)}>{label}</button>
                ))}
              </div>
              <div className="asset-grid">
                {filteredAssets.map((asset) => asset.type === 'text' ? (
                  <article className={`text-asset-card ${selectedAssetIds.includes(asset.id) ? 'is-selected' : ''}`} key={asset.id}>
                    <button className="asset-select-button" type="button" onClick={() => setSelectedAssetIds((ids) => ids.includes(asset.id) ? ids.filter((id) => id !== asset.id) : [...ids, asset.id])} aria-label={`选择${asset.title}`}>{selectedAssetIds.includes(asset.id) ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}</button>
                    <span><FileText aria-hidden="true" />文本</span><h2>{asset.title}</h2><p>{asset.prompt}</p><small>已保存到当前项目</small>
                  </article>
                ) : (
                  <article className={`media-asset-card ${selectedAssetIds.includes(asset.id) ? 'is-selected' : ''}`} key={asset.id}>
                    <button className="asset-select-button" type="button" onClick={() => setSelectedAssetIds((ids) => ids.includes(asset.id) ? ids.filter((id) => id !== asset.id) : [...ids, asset.id])} aria-label={`选择${asset.title}`}>{selectedAssetIds.includes(asset.id) ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}</button>
                    {asset.type === 'image' && asset.url ? <img src={asset.url} alt={asset.title} /> : asset.type === 'video' && asset.url ? <video src={asset.url} controls playsInline /> : <div className="video-placeholder">{asset.type === 'image' ? <ImageIcon aria-hidden="true" /> : <Play aria-hidden="true" />}</div>}
                    <div><span>{asset.type === 'image' ? '图片' : '视频'}</span><h2>{asset.title}</h2><p>{asset.prompt}</p></div>
                  </article>
                ))}
                {!filteredAssets.length && <article className="media-asset-card placeholder-card"><div className="placeholder-visual"><ImageIcon aria-hidden="true" /></div><div><span>{assetFilter === 'all' ? '资产' : assetFilter === 'text' ? '文本' : assetFilter === 'image' ? '图片' : '视频'}</span><h2>暂无对应内容</h2><p>可从外部上传，或在创作内容中手动添加。</p></div></article>}
              </div>
            </section>
          )}

          {workspaceView === 'creations' && (
            <section className="asset-library creation-library">
              <div className="library-heading"><div><p>创作内容</p><h1>生成结果集中查看</h1><span>满意的内容可手动添加到资产库存</span></div><div className="library-heading-actions"><button type="button" disabled={!creationItems.length} onClick={() => setSelectedCreationIds(selectedCreationIds.length === creationItems.length ? [] : creationItems.map((asset) => asset.id))}><Check aria-hidden="true" />{selectedCreationIds.length === creationItems.length && creationItems.length ? '取消全选' : '全选全部'}</button><button type="button" disabled={!selectedCreationIds.length} onClick={deleteSelectedCreations}><Trash2 aria-hidden="true" />删除所选{selectedCreationIds.length ? `（${selectedCreationIds.length}）` : ''}</button><button type="button" onClick={() => setWorkspaceView('assets')}><Boxes aria-hidden="true" />查看资产库存</button></div></div>
              <div className="creation-groups">
                {(['text', 'image', 'video'] as WorkspaceAssetType[]).map((type) => {
                  const items = creationItems.filter((item) => item.type === type)
                  const label = type === 'text' ? '文本' : type === 'image' ? '图片' : '视频'
                  return <section className="creation-group" key={type}>
                    <button className="creation-group-heading" type="button" onClick={() => setExpandedCreationTypes((current) => ({ ...current, [type]: !current[type] }))}>
                      <span>{label}</span><small>{items.length} 项</small><ChevronDown className={expandedCreationTypes[type] ? 'is-open' : ''} aria-hidden="true" />
                    </button>
                    {expandedCreationTypes[type] && <div className="asset-grid">
                      {items.map((asset) => <article className={`${type === 'text' ? 'text-asset-card' : 'media-asset-card'} ${selectedCreationIds.includes(asset.id) ? 'is-selected' : ''}`} key={asset.id}>
                        <button className="asset-select-button" type="button" onClick={() => setSelectedCreationIds((ids) => ids.includes(asset.id) ? ids.filter((id) => id !== asset.id) : [...ids, asset.id])} aria-label={`选择创作内容${asset.title}`}>{selectedCreationIds.includes(asset.id) ? <Check aria-hidden="true" /> : <Plus aria-hidden="true" />}</button>
                        {type === 'image' && asset.url ? <img src={asset.url} alt={asset.title} /> : type === 'video' && asset.url ? <video src={asset.url} controls playsInline /> : type !== 'text' ? <div className="video-placeholder">{type === 'image' ? <ImageIcon aria-hidden="true" /> : <Play aria-hidden="true" />}</div> : null}
                        <div className="creation-card-content"><span>{label}</span><h2>{asset.title}</h2><p>{asset.content}</p><button type="button" disabled={workspaceProject.assets.some((item) => item.id === asset.id)} onClick={() => addToAssetLibrary(asset)}>{workspaceProject.assets.some((item) => item.id === asset.id) ? '已在资产库' : '添加到资产库'}</button></div>
                      </article>)}
                      {!items.length && <p className="library-empty">暂无{label}生成内容</p>}
                    </div>}
                  </section>
                })}
              </div>
            </section>
          )}

          {workspaceView === 'projects' && (
            <section className="asset-library project-library">
              <div className="library-heading"><div><p>我的项目</p><h1>已保存的画布</h1><span>打开项目会恢复对应的节点、连线和资产</span></div><button type="button" onClick={createNewProject}><Plus aria-hidden="true" />新建项目</button></div>
              <div className="project-card-grid">
                {workspaceProjects.map((project) => <article className="project-card" key={project.id}>
                  <div><FolderKanban aria-hidden="true" /><span>{project.id === workspaceProject.id ? '当前项目' : '已保存'}</span></div>
                  <h2>{project.name || '未命名项目'}</h2>
                  <p>{project.assets.length} 个资产 · {project.generatedAssets.length} 条创作内容</p>
                  <small>{new Date(project.updatedAt).toLocaleString('zh-CN')}</small>
                  <div><button type="button" onClick={() => openProject(project)}>打开画布</button><button className="is-danger" type="button" onClick={() => removeProject(project.id)} aria-label={`删除${project.name}`}><Trash2 aria-hidden="true" /></button></div>
                </article>)}
              </div>
            </section>
          )}
        </div>
      </section>

      <div
        className={`drawer-backdrop ${settingsOpen || historyOpen ? 'is-open' : ''}`}
        onClick={() => {
          setSettingsOpen(false)
          setHistoryOpen(false)
        }}
        aria-hidden="true"
      />
      <aside className={`history-drawer ${historyOpen ? 'is-open' : ''}`} aria-label="历史记录">
        <div className="history-heading">
          <div>
            <p className="section-label">历史记录</p>
            <span>{history.length} 条创作</span>
          </div>
          <div className="history-heading-actions">
            {history.length > 0 && (
              <button className="icon-button" type="button" onClick={clearHistory} aria-label="清空历史" title="清空历史">
                <Trash2 aria-hidden="true" />
              </button>
            )}
            <button className="icon-button" type="button" onClick={() => setHistoryOpen(false)} aria-label="关闭历史记录" title="关闭">
              <X aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="history-list">
          {history.length ? (
            history.map((item) => (
              <div className={`history-row ${item.id === selectedId ? 'is-active' : ''}`} key={item.id}>
                <button className="history-item" type="button" onClick={() => selectHistoryItem(item)}>
                  <span className="history-thumb">
                    {getThumbnail(item) ? <img src={getThumbnail(item)} alt="" /> : <span />}
                  </span>
                  <span className="history-copy">
                    <span className="history-title">{item.title}</span>
                    <span className="history-meta">
                      {formatTime(item.createdAt)} · {formatStatus(item.status)}
                    </span>
                  </span>
                </button>
                <button
                  className="history-delete"
                  type="button"
                  aria-label={`删除历史记录：${item.title}`}
                  title="删除"
                  onClick={() => removeHistoryItem(item.id)}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </div>
            ))
          ) : (
            <p className="empty-history">暂无历史记录</p>
          )}
        </div>
      </aside>
      <aside className={`settings-drawer ${settingsOpen ? 'is-open' : ''}`} aria-label="平台连接设置">
        <div className="drawer-header">
          <div>
            <p>连接设置</p>
            <h2>{settingsProvider === 'gemini' ? 'NanoBanana' : settingsProvider === 'volink' ? 'Volink' : settingsProvider === 'ark' ? 'Seedance 视频' : 'RunningHub'}</h2>
          </div>
          <button className="icon-button" type="button" aria-label="关闭设置" onClick={() => setSettingsOpen(false)}>
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="provider-tabs" aria-label="选择设置平台">
          <button
            className={settingsProvider === 'runninghub' ? 'is-active' : ''}
            type="button"
            aria-pressed={settingsProvider === 'runninghub'}
            onClick={() => setSettingsProvider('runninghub')}
          >
            RunningHub
          </button>
          <button
            className={settingsProvider === 'gemini' ? 'is-active' : ''}
            type="button"
            aria-pressed={settingsProvider === 'gemini'}
            onClick={() => setSettingsProvider('gemini')}
          >
            NanoBanana
          </button>
          <button
            className={settingsProvider === 'volink' ? 'is-active' : ''}
            type="button"
            aria-pressed={settingsProvider === 'volink'}
            onClick={() => setSettingsProvider('volink')}
          >
            Volink
          </button>
          <button
            className={settingsProvider === 'ark' ? 'is-active' : ''}
            type="button"
            aria-pressed={settingsProvider === 'ark'}
            onClick={() => setSettingsProvider('ark')}
          >
            Seedance
          </button>
        </div>

        {settingsProvider === 'runninghub' ? (
          <>
            <label>
              API Key
              <span className={`key-state ${runningHubSettings.apiKey.trim() ? 'is-connected' : ''}`}>
                {runningHubSettings.apiKey.trim() ? '已连接，密钥保存在当前浏览器' : '未连接'}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={runningHubSettings.apiKey}
                placeholder="粘贴你的 RunningHub API Key"
                onChange={(event) => setRunningHubSettings({ ...runningHubSettings, apiKey: event.target.value })}
              />
            </label>

            <section className="workflow-manager" aria-label="RunningHub 工作流管理">
              <div className="workflow-manager-heading">
                <div>
                  <p>工作流管理</p>
                  <span>{runningHubWorkflows.length} 个工作流</span>
                </div>
                <button
                  className="workflow-add-button"
                  type="button"
                  onClick={() => setEditingWorkflow(createWorkflowDraft())}
                >
                  <Plus aria-hidden="true" />
                  添加
                </button>
              </div>

              <div className="workflow-list">
                {runningHubWorkflows.map((workflow) => (
                  <div className={`workflow-row ${workflow.id === activeWorkflow?.id ? 'is-active' : ''}`} key={workflow.id}>
                    <button
                      className="workflow-select"
                      type="button"
                      disabled={!workflow.enabled}
                      onClick={() => selectRunningHubWorkflow(workflow.id)}
                    >
                      <span>{workflow.name}</span>
                      <small>
                        {getCapabilityLabel(workflow.capability)}
                        {!workflow.enabled ? ' · 已停用' : workflow.id === activeWorkflow?.id ? ' · 当前使用' : ''}
                      </small>
                    </button>
                    <div className="workflow-row-actions">
                      <button
                        type="button"
                        aria-label={`编辑工作流：${workflow.name}`}
                        title="编辑"
                        onClick={() =>
                          setEditingWorkflow({
                            ...workflow,
                            promptNode: { ...workflow.promptNode },
                            imageNode: workflow.imageNode ? { ...workflow.imageNode } : undefined,
                          })
                        }
                      >
                        <Pencil aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除工作流：${workflow.name}`}
                        title="删除"
                        onClick={() => deleteWorkflow(workflow.id)}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
                {!runningHubWorkflows.length && <p className="workflow-empty">暂无工作流，请先添加。</p>}
              </div>

              {editingWorkflow && (
                <div className="workflow-editor">
                  <div className="workflow-editor-heading">
                    <strong>{runningHubWorkflows.some((item) => item.id === editingWorkflow.id) ? '编辑工作流' : '添加工作流'}</strong>
                    <button type="button" aria-label="关闭工作流编辑" onClick={() => setEditingWorkflow(null)}>
                      <X aria-hidden="true" />
                    </button>
                  </div>
                  <label>
                    工作流名称
                    <input
                      type="text"
                      value={editingWorkflow.name}
                      placeholder="例如：产品摄影"
                      onChange={(event) => setEditingWorkflow({ ...editingWorkflow, name: event.target.value })}
                    />
                  </label>
                  <label>
                    功能类型
                    <select
                      value={editingWorkflow.capability}
                      onChange={(event) => {
                        const capability = event.target.value as RunningHubWorkflow['capability']
                        setEditingWorkflow({
                          ...editingWorkflow,
                          capability,
                          imageNode:
                            capability === 'text-to-image'
                              ? undefined
                              : editingWorkflow.imageNode ?? { nodeId: '', fieldName: 'image' },
                        })
                      }}
                    >
                      <option value="text-to-image">文生图</option>
                      <option value="image-to-image">图生图</option>
                      <option value="image-to-video">图生视频</option>
                    </select>
                  </label>
                  <label>
                    Workflow ID
                    <input
                      type="text"
                      inputMode="numeric"
                      value={editingWorkflow.workflowId}
                      placeholder="RunningHub 工作流 ID"
                      onChange={(event) => setEditingWorkflow({ ...editingWorkflow, workflowId: event.target.value })}
                    />
                  </label>
                  <div className="workflow-node-grid">
                    <label>
                      提示词节点 ID
                      <input
                        type="text"
                        value={editingWorkflow.promptNode.nodeId}
                        onChange={(event) =>
                          setEditingWorkflow({
                            ...editingWorkflow,
                            promptNode: { ...editingWorkflow.promptNode, nodeId: event.target.value },
                          })
                        }
                      />
                    </label>
                    <label>
                      提示词字段名
                      <input
                        type="text"
                        value={editingWorkflow.promptNode.fieldName}
                        onChange={(event) =>
                          setEditingWorkflow({
                            ...editingWorkflow,
                            promptNode: { ...editingWorkflow.promptNode, fieldName: event.target.value },
                          })
                        }
                      />
                    </label>
                  </div>
                  {editingWorkflow.capability !== 'text-to-image' && editingWorkflow.imageNode && (
                    <div className="workflow-node-grid">
                      <label>
                        参考图节点 ID
                        <input
                          type="text"
                          value={editingWorkflow.imageNode.nodeId}
                          onChange={(event) =>
                            setEditingWorkflow({
                              ...editingWorkflow,
                              imageNode: { ...editingWorkflow.imageNode!, nodeId: event.target.value },
                            })
                          }
                        />
                      </label>
                      <label>
                        参考图字段名
                        <input
                          type="text"
                          value={editingWorkflow.imageNode.fieldName}
                          onChange={(event) =>
                            setEditingWorkflow({
                              ...editingWorkflow,
                              imageNode: { ...editingWorkflow.imageNode!, fieldName: event.target.value },
                            })
                          }
                        />
                      </label>
                    </div>
                  )}
                  <label className="remember-key">
                    <input
                      type="checkbox"
                      checked={editingWorkflow.enabled}
                      onChange={(event) => setEditingWorkflow({ ...editingWorkflow, enabled: event.target.checked })}
                    />
                    <span>启用这个工作流</span>
                  </label>
                  <button className="workflow-save-button" type="button" onClick={saveWorkflowEditor}>
                    保存工作流
                  </button>
                </div>
              )}

              <button className="workflow-restore-button" type="button" onClick={restoreBuiltInWorkflows}>
                <RotateCcw aria-hidden="true" />
                恢复内置工作流
              </button>
            </section>
          </>
        ) : settingsProvider === 'gemini' ? (
          <>
            <p className="provider-scope">{getGeminiProtocolDescription(geminiSettings.protocol)}</p>
            <button
              className="provider-preset-button"
              type="button"
              onClick={() => setGeminiSettings({ ...geminiSettings, ...NEW_API_IMAGE_PRESET })}
            >使用 New API Gemini 配置</button>
            <label>
              接口协议
              <select
                value={geminiSettings.protocol}
                onChange={(event) =>
                  setGeminiSettings({
                    ...geminiSettings,
                    protocol: event.target.value as GeminiSettings['protocol'],
                  })
                }
              >
                <option value="google-interactions">Google Gemini Interactions</option>
                <option value="newapi-gemini">New API 原生 Gemini</option>
                <option value="openai-images">New API 图像（OpenAI 兼容）</option>
              </select>
            </label>
            <label>
              API Base URL
              <input
                type="url"
                spellCheck="false"
                value={geminiSettings.baseUrl}
                placeholder="https://generativelanguage.googleapis.com/v1"
                onChange={(event) => setGeminiSettings({ ...geminiSettings, baseUrl: event.target.value })}
              />
            </label>
            <label>
              Model ID
              <input
                type="text"
                spellCheck="false"
                value={geminiSettings.modelId}
                placeholder="gemini-3.1-flash-image"
                onChange={(event) => setGeminiSettings({ ...geminiSettings, modelId: event.target.value })}
              />
            </label>
            <label>
              API Key
              <span className={`key-state ${geminiSettings.apiKey.trim() ? 'is-connected' : ''}`}>
                {geminiSettings.apiKey.trim() ? '已填写，将由浏览器发送到接口地址' : '未连接'}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={geminiSettings.apiKey}
                placeholder="粘贴你的 API Key"
                onChange={(event) => setGeminiSettings({ ...geminiSettings, apiKey: event.target.value })}
              />
            </label>
            <label className="remember-key">
              <input
                type="checkbox"
                checked={geminiSettings.rememberApiKey}
                onChange={(event) =>
                  setGeminiSettings({ ...geminiSettings, rememberApiKey: event.target.checked })
                }
              />
              <span>在此设备记住密钥</span>
            </label>
            <p className="key-guidance">
              第三方 New API 密钥必须使用服务商地址，并选择与模型匹配的协议；Gemini 图像模型使用原生 Gemini。默认仅保存到当前浏览器会话。
            </p>
          </>
        ) : settingsProvider === 'volink' ? (
          <>
            <p className="provider-scope">通过 Volink 的 OpenAI 兼容聊天接口生成文本，供 Agent、文本工作台和画布文本节点共同使用。</p>
            <label>
              API Base URL
              <input type="url" value={volinkSettings.baseUrl} readOnly />
            </label>
            <label>
              API Key
              <span className={`key-state ${volinkSettings.apiKey.trim() ? 'is-connected' : ''}`}>
                {volinkSettings.apiKey.trim() ? '已填写，默认仅保存在当前会话' : '未连接'}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={volinkSettings.apiKey}
                placeholder="粘贴你的 Volink API Key"
                onChange={(event) => setVolinkSettings({ ...volinkSettings, apiKey: event.target.value })}
              />
            </label>
            <button
              className="provider-preset-button"
              type="button"
              disabled={volinkModelsLoading || !volinkSettings.apiKey.trim()}
              onClick={() => { void refreshVolinkModels() }}
            >{volinkModelsLoading ? '正在读取模型…' : '读取可用模型'}</button>
            <label>
              文本模型
              <input
                type="text"
                list="volink-model-options"
                spellCheck="false"
                value={volinkSettings.modelId}
                placeholder="先读取模型，或填写账户中的模型 ID"
                onChange={(event) => setVolinkSettings({ ...volinkSettings, modelId: event.target.value })}
              />
              <datalist id="volink-model-options">
                {volinkModels.map((model) => <option key={model.id} value={model.id} />)}
              </datalist>
            </label>
            <label className="remember-key">
              <input
                type="checkbox"
                checked={volinkSettings.rememberApiKey}
                onChange={(event) => setVolinkSettings({ ...volinkSettings, rememberApiKey: event.target.checked })}
              />
              <span>在此设备记住密钥</span>
            </label>
            <p className="key-guidance">请求会经本站的 Vercel 无状态代理转发到 api.volink.org；密钥不会写入代码或项目文件。</p>
          </>
        ) : (
          <>
            <p className="provider-scope">通过火山方舟异步生成视频，支持文生视频和首帧图生视频。</p>
            <label>
              API Base URL
              <input type="url" value={arkSettings.baseUrl} readOnly />
            </label>
            <label>
              视频模型 ID
              <input
                type="text"
                spellCheck="false"
                value={arkSettings.modelId}
                placeholder="doubao-seedance-2-5-260628"
                onChange={(event) => setArkSettings({ ...arkSettings, modelId: event.target.value })}
              />
            </label>
            <label>
              API Key
              <span className={`key-state ${arkSettings.apiKey.trim() ? 'is-connected' : ''}`}>
                {arkSettings.apiKey.trim() ? '已填写，默认仅保存在当前会话' : '未连接'}
              </span>
              <input
                type="password"
                autoComplete="off"
                value={arkSettings.apiKey}
                placeholder="粘贴你的火山方舟 API Key"
                onChange={(event) => setArkSettings({ ...arkSettings, apiKey: event.target.value })}
              />
            </label>
            <label>
              默认清晰度
              <select value={arkSettings.resolution} onChange={(event) => setArkSettings({ ...arkSettings, resolution: event.target.value as ArkSettings['resolution'] })}>
                {ARK_RESOLUTION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label>
              默认时长
              <select value={arkSettings.duration} onChange={(event) => setArkSettings({ ...arkSettings, duration: Number(event.target.value) })}>
                {ARK_DURATION_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="remember-key">
              <input
                type="checkbox"
                checked={arkSettings.generateAudio}
                onChange={(event) => setArkSettings({ ...arkSettings, generateAudio: event.target.checked })}
              />
              <span>同时生成音频（模型支持时）</span>
            </label>
            <label className="remember-key">
              <input
                type="checkbox"
                checked={arkSettings.rememberApiKey}
                onChange={(event) => setArkSettings({ ...arkSettings, rememberApiKey: event.target.checked })}
              />
              <span>在此设备记住密钥</span>
            </label>
            <p className="key-guidance">请求经本站 Vercel 无状态代理转发；生成结果链接通常只短期有效，请及时下载或保存到项目。</p>
          </>
        )}

        <button
          className="save-button"
          type="button"
          onClick={() => {
            saveSettings()
            if (settingsProvider !== 'volink') selectProvider(settingsProvider)
          }}
        >
          保存并使用
        </button>
        {savedNotice && <p className="saved-notice">{savedNotice}</p>}
      </aside>

      <input ref={fileInputRef} className="file-input" type="file" accept="image/*" onChange={selectReferenceImage} />
      {viewerImage && (
        <ImageViewer
          image={viewerImage}
          downloading={downloadingUrl === viewerImage.url}
          onClose={() => setViewerImage(null)}
          onDownload={() => downloadResult(viewerImage.url, viewerImage.index)}
        />
      )}
      {toastMessage && <div className="toast-message">{toastMessage}</div>}
    </main>
  )
}

type ImageViewerProps = {
  image: ViewerImage
  downloading: boolean
  onClose: () => void
  onDownload: () => void
}

function ImageViewer({ image, downloading, onClose, onDownload }: ImageViewerProps) {
  const [scale, setScale] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [onClose])

  const updateScale = (nextScale: number) => {
    const boundedScale = Math.min(4, Math.max(0.25, nextScale))
    setScale(boundedScale)
    if (boundedScale <= 1) setPan({ x: 0, y: 0 })
  }

  const resetView = () => {
    setScale(1)
    setPan({ x: 0, y: 0 })
  }

  return (
    <div
      className="image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="图片查看器"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="image-viewer-toolbar">
        <button
          type="button"
          disabled={downloading}
          onClick={onDownload}
          aria-label={downloading ? '正在下载图片' : '下载图片'}
          title={downloading ? '正在下载' : '下载图片'}
        >
          <Download aria-hidden="true" />
        </button>
        <button ref={closeButtonRef} type="button" onClick={onClose} aria-label="关闭图片查看器" title="关闭">
          <X aria-hidden="true" />
        </button>
      </div>

      <div
        className={`image-viewer-stage ${dragOrigin ? 'is-dragging' : ''}`}
        onWheel={(event) => {
          event.preventDefault()
          updateScale(scale + (event.deltaY < 0 ? 0.15 : -0.15))
        }}
        onPointerDown={(event) => {
          if (scale <= 1) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setDragOrigin({
            x: event.clientX - pan.x,
            y: event.clientY - pan.y,
          })
        }}
        onPointerMove={(event) => {
          if (!dragOrigin) return
          setPan({
            x: event.clientX - dragOrigin.x,
            y: event.clientY - dragOrigin.y,
          })
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
          }
          setDragOrigin(null)
        }}
        onPointerCancel={() => setDragOrigin(null)}
      >
        <img
          className="image-viewer-image"
          src={image.url}
          alt={image.alt}
          draggable={false}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${scale})`,
          }}
        />
      </div>

      <div className="image-viewer-controls" aria-label="图片缩放控制">
        <button type="button" onClick={() => updateScale(scale - 0.25)} aria-label="缩小图片" title="缩小">
          <Minus aria-hidden="true" />
        </button>
        <output aria-live="polite">{Math.round(scale * 100)}%</output>
        <button type="button" onClick={() => updateScale(scale + 0.25)} aria-label="放大图片" title="放大">
          <Plus aria-hidden="true" />
        </button>
        <button type="button" onClick={resetView} aria-label="适应窗口" title="适应窗口">
          <Scan aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

async function fetchImageAsPng(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)

  const sourceBlob = await response.blob()
  if (sourceBlob.type === 'image/png') return sourceBlob

  const bitmap = await createImageBitmap(sourceBlob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is unavailable')
    context.drawImage(bitmap, 0, 0)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Image conversion failed'))
      }, 'image/png')
    })
  } finally {
    bitmap.close()
  }
}

function wait(ms: number) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function makeDownloadFilename(url: string, mimeType: string, index: number) {
  const extensionFromUrl = url.match(/\.([a-zA-Z0-9]{2,5})(?:[?#]|$)/)?.[1]?.toLowerCase()
  const extensionFromMime = mimeType.split('/')[1]?.split(';')[0]?.replace('jpeg', 'jpg')
  const extension = extensionFromUrl || extensionFromMime || 'png'
  return `creative-workshop-${Date.now()}-${index + 1}.${extension}`
}

async function submitGeminiWorkflow(
  settings: GeminiSettings,
  prompt: string,
  mode: GenerationMode,
  file?: File,
) {
  const media =
    mode === 'image-to-image' && file && geminiAdapter.uploadMedia
      ? [await geminiAdapter.uploadMedia(settings, file)]
      : undefined
  return geminiAdapter.submitTask(settings, { prompt, capability: mode, media })
}

async function submitRunningHubWorkflow(
  settings: RunningHubSettings,
  prompt: string,
  mode: GenerationMode,
  file?: File,
) {
  const media =
    mode !== 'text-to-image' && file && runningHubAdapter.uploadMedia
      ? [await runningHubAdapter.uploadMedia(settings, file)]
      : undefined
  return runningHubAdapter.submitTask(settings, { prompt, capability: mode, media })
}

async function submitArkWorkflow(
  settings: ArkSettings,
  prompt: string,
  mode: GenerationMode,
  file?: File,
) {
  const media = file && arkAdapter.uploadMedia
    ? [await arkAdapter.uploadMedia(settings, file)]
    : undefined
  return arkAdapter.submitTask(settings, { prompt, capability: mode, media })
}

async function prepareCanvasImageMedia(
  settings: RunningHubSettings,
  imageUrl: string,
  imageName?: string,
  mimeType?: string,
): Promise<ProviderMedia> {
  if (/^https?:\/\//i.test(imageUrl)) {
    return { kind: 'url', url: imageUrl, name: imageName, mimeType }
  }
  if (!runningHubAdapter.uploadMedia) {
    throw new Error('当前 RunningHub 接入不支持上传图片。')
  }

  const file = await readCanvasImageFile(imageUrl, imageName, mimeType)
  return runningHubAdapter.uploadMedia(settings, file)
}

async function prepareCanvasGeminiImageMedia(
  settings: GeminiSettings,
  imageUrl: string,
  imageName?: string,
  mimeType?: string,
): Promise<ProviderMedia> {
  if (!geminiAdapter.uploadMedia) {
    throw new Error('当前 NanoBanana 接入不支持读取参考图片。')
  }
  const file = await readCanvasImageFile(imageUrl, imageName, mimeType)
  return geminiAdapter.uploadMedia(settings, file)
}

async function prepareCanvasArkImageMedia(
  settings: ArkSettings,
  imageUrl: string,
  imageName?: string,
  mimeType?: string,
): Promise<ProviderMedia> {
  if (/^(https?:|data:)\/\//i.test(imageUrl) || imageUrl.startsWith('data:')) {
    return { kind: 'url', url: imageUrl, name: imageName, mimeType }
  }
  if (!arkAdapter.uploadMedia) throw new Error('当前火山方舟接入不支持读取首帧图片。')
  const file = await readCanvasImageFile(imageUrl, imageName, mimeType)
  return arkAdapter.uploadMedia(settings, file)
}

async function readCanvasImageFile(imageUrl: string, imageName?: string, mimeType?: string) {
  let response: Response
  try {
    response = await fetch(imageUrl)
  } catch {
    throw new Error('无法读取该图片用于图生视频，请先下载后重新上传到画布。')
  }
  if (!response.ok) {
    throw new Error('无法读取该图片用于图生视频，请先下载后重新上传到画布。')
  }

  const blob = await response.blob()
  const fileType = blob.type || mimeType || 'image/png'
  const extension = fileType.split('/')[1]?.split('+')[0] || 'png'
  return new File([blob], imageName || `canvas-input.${extension}`, { type: fileType })
}

function getCapabilityLabel(capability: RunningHubWorkflow['capability']) {
  if (capability === 'image-to-image') return '图生图'
  if (capability === 'image-to-video') return '图生视频'
  return '文生图'
}

function makeTitle(prompt: string) {
  return prompt.replace(/[，。,.!！?？]/g, ' ').trim().split(/\s+/).join('').slice(0, 12) || '新的创作'
}

function getErrorMessage(error: unknown) {
  if (error instanceof TypeError && error.message === 'Failed to fetch') {
    return '请求被浏览器拦截或网络不可用。如果 API Key 正确，可能需要增加代理接口。'
  }

  if (error instanceof Error) {
    return error.message
  }

  return '生成失败，请稍后重试。'
}

function mergeProviderTask(job: GenerationItem, task: ProviderTask): GenerationItem {
  const nextStatus = task.status

  if (nextStatus === 'SUCCESS') {
    const resultUrls = extractProviderUrls(task)

    return {
      ...job,
      taskId: task.taskId ?? job.taskId,
      status: 'SUCCESS',
      resultUrls,
      errorMessage: resultUrls.length ? undefined : '任务成功，但没有返回结果链接。',
    }
  }

  if (nextStatus === 'FAILED') {
    return {
      ...job,
      taskId: task.taskId ?? job.taskId,
      status: 'FAILED',
      errorMessage: task.errorMessage || '平台生成任务失败。',
    }
  }

  return {
    ...job,
    taskId: task.taskId ?? job.taskId,
    status: nextStatus,
    errorMessage: task.errorMessage,
  }
}

function extractProviderUrls(task: ProviderTask) {
  return task.outputs.map((output) => output.url).filter((url): url is string => Boolean(url))
}

function sanitizeHistoryForStorage(history: GenerationItem[]) {
  return history.map((item) => ({
    ...item,
    resultUrls: item.resultUrls.filter((url) => !url.startsWith('data:')),
    errorMessage:
      item.status === 'SUCCESS' && item.resultUrls.some((url) => url.startsWith('data:'))
        ? 'NanoBanana 图片只保留在生成时的页面中，请及时下载。'
        : item.errorMessage,
  }))
}

function readStoredObject<T>(key: string): T | null {
  const value = window.localStorage.getItem(key)
  if (!value) return null

  try {
    return JSON.parse(value) as T
  } catch {
    window.localStorage.removeItem(key)
    return null
  }
}

function formatStatus(status: GenerationStatus) {
  const statusMap: Record<GenerationStatus, string> = {
    IDLE: '待开始',
    QUEUED: '排队中',
    RUNNING: '生成中',
    SUCCESS: '完成',
    FAILED: '失败',
    PENDING_RESULT: '等待结果',
  }

  return statusMap[status]
}

function formatTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return '刚刚'
  }

  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function getJobMessage(job: GenerationItem) {
  if (job.errorMessage) {
    return job.errorMessage
  }

  if (job.status === 'QUEUED') {
    return '任务已提交，正在排队。'
  }

  if (job.status === 'RUNNING') {
    const providerName = (job.providerId ?? 'runninghub') === 'gemini'
      ? 'NanoBanana'
      : job.providerId === 'ark' ? 'Seedance' : 'RunningHub'
    return job.mode === 'image-to-video' || job.mode === 'text-to-video'
      ? `${providerName} 正在生成视频，请稍等。`
      : `${providerName} 正在生成图片，请稍等。`
  }

  if (job.status === 'PENDING_RESULT') {
    return '仍在生成，可稍后点击刷新结果。'
  }

  return '准备开始生成。'
}

function getThumbnail(item: GenerationItem) {
  return item.resultUrls[0]
}

function isVideoResult(url: string, mode?: GenerationMode) {
  return mode === 'image-to-video' || mode === 'text-to-video' || /\.(mp4|webm|mov)(\?|#|$)/i.test(url)
}

export default App
