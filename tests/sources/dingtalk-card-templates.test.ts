import { describe, expect, it } from 'vitest'
import {
  type DingTalkCardTemplateScope,
  type DingTalkCardTemplateStorage,
  dingtalkCardTemplateStorageKey,
  loadDingTalkCardTemplates,
  rememberDingTalkCardTemplate,
} from '../../src/web/sources/dingtalk-card-templates'

class MemoryStorage implements DingTalkCardTemplateStorage {
  values = new Map<string, string>()
  writes: [string, string][] = []
  failRead = false
  failWrite = false

  getItem(key: string) {
    if (this.failRead) throw new Error('浏览器拒绝读取')
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string) {
    if (this.failWrite) throw new Error('浏览器存储已满')
    this.writes.push([key, value])
    this.values.set(key, value)
  }
}

const scope: DingTalkCardTemplateScope = { profileName: 'project-a', identityRef: 'robot-a' }

describe('钉钉模板的本浏览器收藏', () => {
  it('按项目和账号隔离，旧配置与空白账号使用 default', () => {
    const key = dingtalkCardTemplateStorageKey(scope)
    expect(dingtalkCardTemplateStorageKey({ ...scope, profileName: 'project-b' })).not.toBe(key)
    expect(dingtalkCardTemplateStorageKey({ ...scope, identityRef: 'robot-b' })).not.toBe(key)
    expect(dingtalkCardTemplateStorageKey({ profileName: 'legacy' })).toBe(
      dingtalkCardTemplateStorageKey({ profileName: 'legacy', identityRef: ' default ' }),
    )
    expect(dingtalkCardTemplateStorageKey({ profileName: 'legacy', identityRef: '  ' })).toBe(
      dingtalkCardTemplateStorageKey({ profileName: 'legacy' }),
    )
    expect(dingtalkCardTemplateStorageKey({ profileName: 'a:b', identityRef: 'c' })).not.toBe(
      dingtalkCardTemplateStorageKey({ profileName: 'a', identityRef: 'b:c' }),
    )
  })

  it('只读取当前范围，不会把其他项目或账号的收藏带进来', () => {
    const storage = new MemoryStorage()
    const otherProject = { ...scope, profileName: 'project-b' }
    const otherAccount = { ...scope, identityRef: 'robot-b' }
    rememberDingTalkCardTemplate(scope, 'template-a', storage)
    rememberDingTalkCardTemplate(otherProject, 'template-b', storage)
    rememberDingTalkCardTemplate(otherAccount, 'template-c', storage)
    expect(loadDingTalkCardTemplates(scope, storage)).toEqual(['template-a'])
    expect(loadDingTalkCardTemplates(otherProject, storage)).toEqual(['template-b'])
    expect(loadDingTalkCardTemplates(otherAccount, storage)).toEqual(['template-c'])
  })

  it('读取时去空白去重并忽略无效或超长项，最多展示 12 个', () => {
    const storage = new MemoryStorage()
    storage.values.set(
      dingtalkCardTemplateStorageKey(scope),
      JSON.stringify([
        ' first ',
        '',
        '  ',
        null,
        17,
        {},
        'first',
        'x'.repeat(201),
        ...Array.from({ length: 15 }, (_, i) => `template-${i}`),
      ]),
    )
    expect(loadDingTalkCardTemplates(scope, storage)).toEqual([
      'first',
      ...Array.from({ length: 11 }, (_, i) => `template-${i}`),
    ])
    expect(storage.writes).toEqual([])
  })

  it('损坏 JSON 或非数组内容降级为空，不在读取时改写浏览器数据', () => {
    const storage = new MemoryStorage()
    for (const value of ['[broken', '{}', 'null', '"template"']) {
      storage.values.set(dingtalkCardTemplateStorageKey(scope), value)
      expect(loadDingTalkCardTemplates(scope, storage)).toEqual([])
      expect(storage.values.get(dingtalkCardTemplateStorageKey(scope))).toBe(value)
    }
    expect(storage.writes).toEqual([])
  })

  it('显式记住时保存去空白的 ID，重复选择移到最前并仅保留最近 12 个', () => {
    const storage = new MemoryStorage()
    for (let i = 0; i < 14; i += 1) {
      rememberDingTalkCardTemplate(scope, ` template-${i} `, storage)
    }
    const result = rememberDingTalkCardTemplate(scope, ' template-5 ', storage)
    expect(result.saved).toBe(true)
    expect(result.templates).toEqual([
      'template-5',
      'template-13',
      'template-12',
      'template-11',
      'template-10',
      'template-9',
      'template-8',
      'template-7',
      'template-6',
      'template-4',
      'template-3',
      'template-2',
    ])
    expect(JSON.parse(storage.values.get(dingtalkCardTemplateStorageKey(scope))!)).toEqual(result.templates)
    expect(storage.writes).toHaveLength(15)
  })

  it('允许 200 字符的 ID，空 ID 与超长 ID 不触发持久化', () => {
    const storage = new MemoryStorage()
    expect(rememberDingTalkCardTemplate(scope, 'x'.repeat(200), storage).saved).toBe(true)
    for (const template of ['', '   ', 'x'.repeat(201)]) {
      expect(rememberDingTalkCardTemplate(scope, template, storage)).toEqual({
        templates: ['x'.repeat(200)],
        saved: false,
      })
    }
    expect(storage.writes).toHaveLength(1)
  })

  it('用户明确记住新模板后才覆盖损坏收藏', () => {
    const storage = new MemoryStorage()
    storage.values.set(dingtalkCardTemplateStorageKey(scope), '{broken')
    expect(rememberDingTalkCardTemplate(scope, ' next ', storage)).toEqual({
      templates: ['next'],
      saved: true,
    })
    expect(storage.writes).toEqual([[dingtalkCardTemplateStorageKey(scope), '["next"]']])
  })

  it('无可用 storage 时安全降级', () => {
    expect(loadDingTalkCardTemplates(scope, null)).toEqual([])
    expect(rememberDingTalkCardTemplate(scope, 'template', null)).toEqual({ templates: [], saved: false })
  })

  it('读取被拒绝时不写入，写入失败时保留当前收藏并返回失败', () => {
    const storage = new MemoryStorage()
    storage.values.set(dingtalkCardTemplateStorageKey(scope), '["existing"]')
    storage.failRead = true
    expect(loadDingTalkCardTemplates(scope, storage)).toEqual([])
    expect(rememberDingTalkCardTemplate(scope, 'next', storage)).toEqual({ templates: [], saved: false })
    expect(storage.writes).toEqual([])
    storage.failRead = false
    storage.failWrite = true
    expect(rememberDingTalkCardTemplate(scope, 'next', storage)).toEqual({
      templates: ['existing'],
      saved: false,
    })
    expect(storage.values.get(dingtalkCardTemplateStorageKey(scope))).toBe('["existing"]')
  })
})
