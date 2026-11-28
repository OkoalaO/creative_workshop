import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultVolinkSettings,
  generateVolinkText,
  listVolinkModels,
  shouldUseVolinkProxy,
} from './volink'

afterEach(() => vi.unstubAllGlobals())

describe('Volink provider', () => {
  it('recognizes only the supported Volink host for proxying', () => {
    expect(shouldUseVolinkProxy('https://api.volink.org/v1/models')).toBe(true)
    expect(shouldUseVolinkProxy('https://example.com/v1/models')).toBe(false)
  })

  it('loads and sorts available models', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: 'z-model' }, { id: 'deepseek-chat', owned_by: 'deepseek' }],
    }), { status: 200 })))

    await expect(listVolinkModels({ ...defaultVolinkSettings, apiKey: 'test-key' })).resolves.toEqual([
      { id: 'deepseek-chat', ownedBy: 'deepseek' },
      { id: 'z-model', ownedBy: undefined },
    ])
  })

  it('generates text with the OpenAI-compatible chat endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '生成的文本' } }],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const text = await generateVolinkText(
      { ...defaultVolinkSettings, apiKey: 'test-key', modelId: 'deepseek-chat' },
      { prompt: '写一段文案', systemPrompt: '你是文案助手' },
    )

    expect(text).toBe('生成的文本')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.volink.org/v1/chat/completions')
    expect(JSON.parse(String(init.body))).toMatchObject({
      model: 'deepseek-chat',
      messages: [
        { role: 'system', content: '你是文案助手' },
        { role: 'user', content: '写一段文案' },
      ],
    })
  })
})
