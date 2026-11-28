export const WORKSPACE_PROJECT_KEY = 'cw-workspace-project-v1'
export const WORKSPACE_PROJECTS_KEY = 'cw-workspace-projects-v1'

export type WorkspaceAssetType = 'text' | 'image' | 'video'
export type WorkspaceAssetSource = 'agent' | 'text' | 'generation' | 'upload'
export type TextTemplateId = 'brand' | 'story' | 'script' | 'storyboard'

export type WorkspaceAsset = {
  id: string
  type: WorkspaceAssetType
  title: string
  content: string
  source: WorkspaceAssetSource
  url?: string
  mediaId?: string
  createdAt: string
  updatedAt: string
}

export type WorkspaceTextDocument = {
  id: string
  title: string
  templateId: TextTemplateId
  content: string
  updatedAt: string
  activeVersionId: string
  versions: WorkspaceTextVersion[]
}

export type WorkspaceTextVersion = {
  id: string
  title: string
  templateId: TextTemplateId
  content: string
  createdAt: string
}

export type WorkspaceAgentRun = {
  id: string
  brief: string
  deliverableIds: string[]
  createdAt: string
}

export type WorkspaceProject = {
  id: string
  name: string
  brief: string
  assets: WorkspaceAsset[]
  generatedAssets: WorkspaceAsset[]
  textDocument: WorkspaceTextDocument
  lastAgentRun?: WorkspaceAgentRun
  updatedAt: string
}

export const TEXT_TEMPLATES: Array<{ id: TextTemplateId; label: string; description: string }> = [
  { id: 'brand', label: '品牌文案', description: '核心主张与社媒正文' },
  { id: 'story', label: '故事设定', description: '世界观、人物与冲突' },
  { id: 'script', label: '剧情脚本', description: '按场景组织对白与动作' },
  { id: 'storyboard', label: '分镜脚本', description: '镜头、画面与声音设计' },
]

export function createInitialWorkspaceProject(
  id = 'summer-drink',
  now = new Date().toISOString(),
): WorkspaceProject {
  const initialCopy = '把清爽装进夏天，让每一次停留都成为灵感发生的瞬间。'
  return {
    id,
    name: '夏日饮品推广',
    brief: '',
    assets: [
      {
        id: 'starter-copy',
        type: 'text',
        title: '夏日饮品推广文案',
        content: initialCopy,
        source: 'agent',
        createdAt: now,
        updatedAt: now,
      },
    ],
    generatedAssets: [],
    textDocument: {
      id: 'primary-document',
      title: '夏日饮品推广文案',
      templateId: 'brand',
      content: initialCopy,
      updatedAt: now,
      activeVersionId: 'version-initial',
      versions: [
        {
          id: 'version-initial',
          title: '夏日饮品推广文案',
          templateId: 'brand',
          content: initialCopy,
          createdAt: now,
        },
      ],
    },
    updatedAt: now,
  }
}

export function readWorkspaceProject(value: string | null): WorkspaceProject {
  if (!value) return createEmptyWorkspaceProject('default-project')

  try {
    const parsed = JSON.parse(value) as Partial<WorkspaceProject>
    const fallback = createEmptyWorkspaceProject('default-project')
    if (!parsed.id || !parsed.textDocument || !Array.isArray(parsed.assets)) return fallback
    const storedDocument = { ...fallback.textDocument, ...parsed.textDocument }
    const storedVersions = Array.isArray(parsed.textDocument.versions)
      ? parsed.textDocument.versions.filter(isWorkspaceTextVersion)
      : []
    const versions = storedVersions.length
      ? storedVersions
      : [createTextVersion(storedDocument, storedDocument.updatedAt, 'version-migrated')]
    const activeVersionId = versions.some((version) => version.id === parsed.textDocument?.activeVersionId)
      ? parsed.textDocument.activeVersionId as string
      : versions[0].id
    return {
      ...fallback,
      ...parsed,
      assets: parsed.assets.filter(isWorkspaceAsset),
      generatedAssets: Array.isArray(parsed.generatedAssets)
        ? parsed.generatedAssets.filter(isWorkspaceAsset)
        : [],
      textDocument: { ...storedDocument, activeVersionId, versions },
    }
  } catch {
    return createEmptyWorkspaceProject('default-project')
  }
}

export function createEmptyWorkspaceProject(
  id = `project-${Date.now()}`,
  now = new Date().toISOString(),
  name = '未命名项目',
): WorkspaceProject {
  const versionId = `version-${Date.parse(now) || Date.now()}`
  return {
    id,
    name,
    brief: '',
    assets: [],
    generatedAssets: [],
    textDocument: {
      id: 'primary-document',
      title: '未命名文本',
      templateId: 'brand',
      content: '',
      updatedAt: now,
      activeVersionId: versionId,
      versions: [{
        id: versionId,
        title: '未命名文本',
        templateId: 'brand',
        content: '',
        createdAt: now,
      }],
    },
    updatedAt: now,
  }
}

export function readWorkspaceProjects(value: string | null, fallbackProject: WorkspaceProject) {
  if (!value) return [fallbackProject]
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return [fallbackProject]
    const projects = parsed
      .map((project) => readWorkspaceProject(JSON.stringify(project)))
      .filter((project) => project.id)
    return projects.length ? projects : [fallbackProject]
  } catch {
    return [fallbackProject]
  }
}

export function upsertWorkspaceProject(
  currentProjects: WorkspaceProject[],
  incomingProject: WorkspaceProject,
) {
  const nextProjects = currentProjects.filter((project) => project.id !== incomingProject.id)
  return [incomingProject, ...nextProjects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function upsertWorkspaceAssets(
  currentAssets: WorkspaceAsset[],
  incomingAssets: WorkspaceAsset[],
) {
  const byId = new Map(currentAssets.map((asset) => [asset.id, asset]))
  incomingAssets.forEach((asset) => byId.set(asset.id, asset))
  return Array.from(byId.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function createTextAsset(
  title: string,
  content: string,
  source: 'agent' | 'text',
  now = new Date().toISOString(),
): WorkspaceAsset {
  return {
    id: `${source}-${Date.parse(now) || Date.now()}`,
    type: 'text',
    title: title.trim() || '未命名文本',
    content: content.trim(),
    source,
    createdAt: now,
    updatedAt: now,
  }
}

export function createTextVersion(
  document: Pick<WorkspaceTextDocument, 'title' | 'templateId' | 'content'>,
  now = new Date().toISOString(),
  id = `version-${Date.parse(now) || Date.now()}`,
): WorkspaceTextVersion {
  return {
    id,
    title: document.title.trim() || '未命名文本',
    templateId: document.templateId,
    content: document.content,
    createdAt: now,
  }
}

export function appendTextVersion(
  document: WorkspaceTextDocument,
  now = new Date().toISOString(),
) {
  const version = createTextVersion(document, now)
  return {
    ...document,
    updatedAt: now,
    activeVersionId: version.id,
    versions: [version, ...document.versions].slice(0, 20),
  }
}

export function restoreTextVersion(
  document: WorkspaceTextDocument,
  versionId: string,
  now = new Date().toISOString(),
) {
  const version = document.versions.find((item) => item.id === versionId)
  if (!version) return document
  return appendTextVersion(
    {
      ...document,
      title: version.title,
      templateId: version.templateId,
      content: version.content,
    },
    now,
  )
}

export function buildTextDraft(templateId: TextTemplateId, brief: string) {
  const topic = brief.trim() || '一个新的创作主题'
  if (templateId === 'story') {
    return `《${topic}》\n\n故事核心\n围绕“${topic}”展开一次从陌生到理解的旅程，让角色在选择中暴露真实愿望。\n\n主要角色\n主角：主动寻找答案的人。\n搭档：推动主角改变，也制造新的矛盾。\n\n核心冲突\n外部目标与内心需求发生碰撞，最终通过一次具体行动完成转变。`
  }
  if (templateId === 'script') {
    return `《${topic}》剧情脚本\n\n场景一｜建立目标\n画面：主角进入环境，注意到一个打破日常的细节。\n动作：主角试图忽略，但变化已经开始。\n对白：“也许今天，会有一点不一样。”\n\n场景二｜冲突升级\n画面：目标近在眼前，新的阻碍突然出现。\n动作：主角停顿后作出选择。\n\n场景三｜完成转变\n画面：前后呼应的细节再次出现。\n动作：主角以新的方式回应。`
  }
  if (templateId === 'storyboard') {
    return `《${topic}》分镜脚本\n\n01｜全景｜3秒\n画面：建立环境与时间，主体从画面边缘进入。\n声音：环境声渐入。\n\n02｜中景｜4秒\n画面：主体与关键物件发生互动。\n声音：节奏加快，加入动作音效。\n\n03｜特写｜3秒\n画面：捕捉表情或产品细节，完成情绪落点。\n声音：音乐停顿后出现主题句。\n\n04｜定格｜2秒\n画面：品牌信息与行动引导。`
  }
  return `《${topic}》品牌文案\n\n核心主张\n把每一次普通停留，变成值得记住的灵感瞬间。\n\n社媒正文\n从“${topic}”出发，用轻松而有画面感的方式邀请用户进入场景。少一点说教，多一点真实体验，让产品成为故事自然发生的一部分。\n\n视觉建议\n使用自然光、近距离细节与清晰留白，保持轻盈、真实且具有分享欲的表达。`
}

export function buildAgentAssets(brief: string, now = new Date().toISOString()) {
  const topic = brief.trim() || '本次创作主题'
  const stamp = Date.parse(now) || Date.now()
  const copy = createTextAsset(
    `${topic.slice(0, 16)}｜创作方案`,
    `创作目标：${topic}\n\n内容策略：先用一句清晰主张建立记忆点，再通过真实使用场景强化情绪，最后用可执行的行动引导收束。\n\n交付建议：一篇核心文案、一组主视觉方向与一条短视频脚本。`,
    'agent',
    now,
  )
  copy.id = `agent-plan-${stamp}`
  const visual: WorkspaceAsset = {
    id: `agent-visual-${stamp}`,
    type: 'image',
    title: `${topic.slice(0, 16)}｜主视觉方案`,
    content: `主题：${topic}\n画面：主体突出、自然光、轻盈留白、真实材质细节。\n构图：中近景建立关系，特写强化质感。\n风格：克制、现代、适合社交媒体传播。`,
    source: 'agent',
    createdAt: now,
    updatedAt: now,
  }
  const video: WorkspaceAsset = {
    id: `agent-video-${stamp}`,
    type: 'video',
    title: `${topic.slice(0, 16)}｜短视频方案`,
    content: `主题：${topic}\n开场：用环境与主体动作快速建立情境。\n推进：通过两个细节镜头强化体验与质感。\n收束：定格品牌信息与行动引导，建议时长 12 秒。`,
    source: 'agent',
    createdAt: now,
    updatedAt: now,
  }
  return [copy, visual, video]
}

export function createAgentRun(
  brief: string,
  assets: WorkspaceAsset[],
  now = new Date().toISOString(),
): WorkspaceAgentRun {
  return {
    id: `agent-run-${Date.parse(now) || Date.now()}`,
    brief: brief.trim(),
    deliverableIds: assets.map((asset) => asset.id),
    createdAt: now,
  }
}

function isWorkspaceAsset(value: unknown): value is WorkspaceAsset {
  if (!value || typeof value !== 'object') return false
  const asset = value as Partial<WorkspaceAsset>
  return Boolean(asset.id && asset.title && asset.type && typeof asset.content === 'string')
}

function isWorkspaceTextVersion(value: unknown): value is WorkspaceTextVersion {
  if (!value || typeof value !== 'object') return false
  const version = value as Partial<WorkspaceTextVersion>
  return Boolean(
    version.id &&
    version.title &&
    version.templateId &&
    typeof version.content === 'string' &&
    version.createdAt,
  )
}
