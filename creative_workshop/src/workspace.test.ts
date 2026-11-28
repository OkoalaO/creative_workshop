import { describe, expect, it } from 'vitest'
import {
  appendTextVersion,
  buildAgentAssets,
  buildTextDraft,
  createAgentRun,
  createEmptyWorkspaceProject,
  createInitialWorkspaceProject,
  createTextAsset,
  readWorkspaceProject,
  readWorkspaceProjects,
  restoreTextVersion,
  upsertWorkspaceAssets,
  upsertWorkspaceProject,
} from './workspace'

describe('workspace project data', () => {
  it('falls back to a usable project when stored data is invalid', () => {
    const project = readWorkspaceProject('{invalid')
    expect(project.id).toBe('default-project')
    expect(project.name).toBe('未命名项目')
    expect(project.assets).toEqual([])
  })

  it('updates an existing asset without creating a duplicate', () => {
    const now = '2026-11-25T10:00:00.000Z'
    const asset = createTextAsset('初稿', '第一版', 'text', now)
    const updated = { ...asset, content: '第二版', updatedAt: '2026-11-25T11:00:00.000Z' }
    expect(upsertWorkspaceAssets([asset], [updated])).toEqual([updated])
  })

  it('builds editable drafts for different text templates', () => {
    expect(buildTextDraft('brand', '夏日饮品')).toContain('核心主张')
    expect(buildTextDraft('storyboard', '夏日饮品')).toContain('01｜全景')
  })

  it('creates distinct text, image, and video assets after an Agent run', () => {
    const assets = buildAgentAssets('城市夜跑', '2026-11-25T12:00:00.000Z')
    expect(assets).toHaveLength(3)
    expect(new Set(assets.map((asset) => asset.id)).size).toBe(3)
    expect(assets.map((asset) => asset.type)).toEqual(['text', 'image', 'video'])
    expect(assets.every((asset) => asset.source === 'agent')).toBe(true)
  })

  it('records the deliverables created by an Agent run', () => {
    const assets = buildAgentAssets('城市夜跑', '2026-11-25T12:00:00.000Z')
    const run = createAgentRun('城市夜跑', assets, '2026-11-25T12:00:00.000Z')
    expect(run.deliverableIds).toEqual(assets.map((asset) => asset.id))
    expect(run.brief).toBe('城市夜跑')
  })

  it('creates a stable starter project shape', () => {
    const project = createInitialWorkspaceProject('project-a', '2026-11-25T12:00:00.000Z')
    expect(project.id).toBe('project-a')
    expect(project.textDocument.templateId).toBe('brand')
    expect(project.textDocument.versions).toHaveLength(1)
  })

  it('creates an empty project without automatic assets', () => {
    const project = createEmptyWorkspaceProject('project-empty', '2026-11-25T12:00:00.000Z')
    expect(project.name).toBe('未命名项目')
    expect(project.assets).toEqual([])
    expect(project.generatedAssets).toEqual([])
  })

  it('reads and updates the saved project list', () => {
    const first = createEmptyWorkspaceProject('first', '2026-11-25T10:00:00.000Z')
    const second = createEmptyWorkspaceProject('second', '2026-11-25T11:00:00.000Z')
    expect(readWorkspaceProjects(JSON.stringify([first]), second)).toEqual([first])
    expect(upsertWorkspaceProject([first], second).map((project) => project.id)).toEqual(['second', 'first'])
  })

  it('migrates a stored text document without version history', () => {
    const project = createInitialWorkspaceProject()
    const legacy = {
      ...project,
      textDocument: {
        id: 'legacy-document',
        title: '旧文档',
        templateId: 'story',
        content: '旧内容',
        updatedAt: '2026-11-25T09:00:00.000Z',
      },
    }
    const migrated = readWorkspaceProject(JSON.stringify(legacy))
    expect(migrated.textDocument.versions[0]?.content).toBe('旧内容')
    expect(migrated.textDocument.activeVersionId).toBe('version-migrated')
  })

  it('saves and restores text versions without discarding history', () => {
    const project = createInitialWorkspaceProject()
    const originalVersionId = project.textDocument.activeVersionId
    const edited = appendTextVersion(
      { ...project.textDocument, content: '第二版内容' },
      '2026-11-25T10:00:00.000Z',
    )
    const restored = restoreTextVersion(edited, originalVersionId, '2026-11-25T11:00:00.000Z')
    expect(restored.content).toBe(project.textDocument.content)
    expect(restored.versions).toHaveLength(3)
    expect(restored.activeVersionId).not.toBe(originalVersionId)
  })
})
