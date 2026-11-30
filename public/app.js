/**
 * Profile manager UI. Renders into the shell in index.html; every style comes from
 * DSH's own tokens so light/dark match DSH exactly.
 */

const $ = id => document.getElementById(id)
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const dotClass = state => String(state ?? 'unknown').replace(/[^a-z]/g, '')

let overview = null
let catalog = null
let details = {}
let doctor = null
let platform = null
let identities = null
let conflicts = []
let expanded = new Set(JSON.parse(localStorage.getItem('pm-expanded') || '[]'))
let route = { kind: 'g', page: 'overview' }
let lastScroll = 0

/** View-local UI state that must survive a re-render. */
const ui = {
  pluginTab: 'market',
  envTab: 'doctor',
  marketQuery: '',
  marketResults: null,
  marketBusy: false,
  newPlugins: new Set(),
  pluginsTouched: false,
  newModelMode: 'inherit',
  providerDraft: null,
  deviceFlow: null,
  deviceTimer: null,
  feishuFlow: null,
  feishuTimer: null,
  feishuChats: null,
  feishuChatError: null,
  feishuChatValue: '',
  feishuSyncValue: '',
  createJob: null,
  createTimer: null,
  dialog: null,
  pendingRestart: new Map(),
  busyProfiles: new Map(),
  logAuto: false,
  logTimer: null,
  logFilter: '',
  logErrorsOnly: false,
  logFile: '',
  logFiles: [],
  logRaw: '',
  manageModelMode: {},
}

function markPendingRestart(names, reason) {
  for (const name of names) {
    if (name) ui.pendingRestart.set(name, reason)
  }
}

function clearPendingRestart(name) {
  if (name) ui.pendingRestart.delete(name)
  else ui.pendingRestart.clear()
}

function setProfileBusy(name, label) {
  if (!name) return
  if (label) ui.busyProfiles.set(name, label)
  else ui.busyProfiles.delete(name)
  render()
}

function pendingBanner() {
  if (!ui.pendingRestart.size) return ''
  const items = [...ui.pendingRestart.entries()]
  return `<div class="banner">
    <span><b>待重启生效：</b>${items.map(([name, reason]) => `${esc(name)}（${esc(reason)}）`).join('、')}</span>
    <span class="spacer"></span>
    ${items.map(([name]) => `<button class="sm primary" data-act="restart" data-name="${esc(name)}">重启 ${esc(name)}</button>`).join('')}
    <button class="sm" data-dismiss-restart>忽略</button>
  </div>`
}

async function copyText(text, okMsg = '已复制到剪贴板') {
  try {
    await navigator.clipboard.writeText(text)
    toast(okMsg)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
    toast(okMsg)
  }
}

/* ---------- helpers ---------- */

const toast = (message, isError) => {
  const el = $('toast')
  el.textContent = message
  el.className = 'toast show' + (isError ? ' err' : '')
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => { el.className = 'toast' }, 6000)
}

/** Human summary of an automatic post-edit restart. */
const restartNote = result => {
  const done = result?.restarted?.length ? `，已重启 ${result.restarted.join('、')}` : ''
  const skipped = result?.skipped?.length
    ? `；未重启 ${result.skipped.map(item => `${item.name}（${item.reason}）`).join('、')}`
    : ''
  return done + skipped
}

const busy = (button, on) => {
  button.disabled = on
  button.dataset.label ??= button.textContent
  button.textContent = on ? '处理中…' : button.dataset.label
}

async function api(path, options) {
  const response = await fetch(path, { headers: { 'content-type': 'application/json' }, ...options })
  const body = await response.json().catch(() => ({ error: `HTTP ${response.status}` }))
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
  return body
}

const profileOf = name => (overview?.profiles ?? []).find(item => item.name === name)
const profileLabel = profile => profile?.alias || profile?.name || ''
const saveExpanded = () => localStorage.setItem('pm-expanded', JSON.stringify([...expanded]))
const downloaded = () => catalog?.downloaded ?? []

/** Provider options: display name only — the id stays an implementation detail. */
const providerOptions = () => (catalog?.providers?.providers ?? [])
  .map(provider => ({ value: provider.name, label: provider.displayName || provider.name }))

/** Model control for one provider: a dropdown when the provider declares models. */
function modelField(id, providerName, value = '') {
  const provider = (catalog?.providers?.providers ?? []).find(item => item.name === providerName)
  const models = provider?.models ?? []
  if (!models.length) {
    return `<input id="${esc(id)}" value="${esc(value)}" placeholder="${providerName ? '该 provider 未声明模型，手动填写' : '先选择 provider'}">`
  }
  return dropdown(id, value, models.map(model => ({ value: model, label: model })), '选择模型')
}

/** Package name of a spec: `pkg@1.2`, `@scope/pkg@1.2`, `link:/path`. */
const specName = spec => {
  const text = String(spec ?? '').trim()
  if (text.startsWith('link:')) return text.slice(5).replace(/\/+$/, '').split('/').pop()
  const at = text.lastIndexOf('@')
  return at > 0 ? text.slice(0, at) : text
}

/** Custom dropdown backed by a hidden input (native selects look out of place). */
function dropdown(id, value, options, placeholder = '（未选择）') {
  const current = options.find(option => option.value === value)
  return `<div class="dd" data-dd="${esc(id)}">
    <input type="hidden" id="${esc(id)}" value="${esc(value ?? '')}">
    <button type="button" class="dd-btn">
      <span class="dd-value">${esc(current?.label ?? placeholder)}</span>
      <svg class="dd-caret" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>
    </button>
    <div class="dd-menu" role="listbox">
      ${options.map(option => `<button type="button" class="dd-item${option.value === value ? ' selected' : ''}" data-value="${esc(option.value)}">
        <span>${esc(option.label)}</span>${option.sub ? `<span class="dd-sub">${esc(option.sub)}</span>` : ''}
      </button>`).join('') || '<div class="dd-item">（没有可选项）</div>'}
    </div>
  </div>`
}

function bindDropdowns() {
  document.querySelectorAll('.dd').forEach(box => {
    box.querySelector('.dd-btn').addEventListener('click', event => {
      event.stopPropagation()
      const open = box.classList.contains('open')
      document.querySelectorAll('.dd.open').forEach(other => other.classList.remove('open'))
      if (!open) box.classList.add('open')
    })
    box.querySelectorAll('.dd-item[data-value]').forEach(item => item.addEventListener('click', event => {
      event.stopPropagation()
      const input = box.querySelector('input[type="hidden"]')
      input.value = item.dataset.value
      box.querySelector('.dd-value').textContent = item.querySelector('span').textContent
      box.querySelectorAll('.dd-item').forEach(other => other.classList.toggle('selected', other === item))
      box.classList.remove('open')
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }))
  })
}
document.addEventListener('click', () => document.querySelectorAll('.dd.open').forEach(box => box.classList.remove('open')))

/* ---------- theme ---------- */

function applyTheme(mode) {
  localStorage.setItem('pm-theme', mode)
  const dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  if (dark) document.body.setAttribute('data-ds-dark-theme', '')
  else document.body.removeAttribute('data-ds-dark-theme')
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  renderThemeSwitch()
}

function renderThemeSwitch() {
  const mode = localStorage.getItem('pm-theme') || 'system'
  const box = $('theme-switch')
  box.innerHTML = ''
  for (const [value, label] of [['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']]) {
    const button = document.createElement('button')
    button.textContent = label
    if (value === mode) button.classList.add('active')
    button.addEventListener('click', () => applyTheme(value))
    box.append(button)
  }
}

/* ---------- routing ---------- */

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/')
  if (parts[0] === 'p' && parts[1]) return { kind: 'p', name: parts[1], page: parts[2] || 'overview' }
  return { kind: 'g', page: parts[1] || 'overview' }
}
const go = hash => { location.hash = hash }

/* ---------- icons ---------- */

const ICONS = {
  overview: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16M4 12h16"/>',
  models: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12 4 7.5"/>',
  plugins: '<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>',
  doctor: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3z"/><path d="M9 12l2 2 4-4"/>',
  identity: '<circle cx="12" cy="8" r="3.4"/><path d="M4.8 20c.7-3.6 3.6-5.9 7.2-5.9s6.5 2.3 7.2 5.9"/>',
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2.5h7A1.5 1.5 0 0 1 19 10v7.5A1.5 1.5 0 0 1 17.5 19h-13A1.5 1.5 0 0 1 3 17.5v-10z"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
  config: '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/><circle cx="16" cy="7" r="1.8"/><circle cx="10" cy="12" r="1.8"/><circle cx="18" cy="17" r="1.8"/>',
  logs: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h4"/>',
  manage: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
  caret: '<path d="M9 6l6 6-6 6"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4h-4"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M8 7l1 12h6l1-12"/>',
}

const icon = (name, size = 16) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden>${ICONS[name] ?? ''}</svg>`

/* ---------- sidebar ---------- */

function renderNav() {
  const nav = $('nav')
  nav.innerHTML = ''

  const section = (title, tools = []) => {
    const row = document.createElement('div')
    row.className = 'section'
    row.innerHTML = `<span>${esc(title)}</span><span class="spacer"></span>`
    if (tools.length) {
      const box = document.createElement('div')
      box.className = 'tools'
      for (const tool of tools) {
        const button = document.createElement('button')
        button.innerHTML = icon(tool.icon, 13)
        button.title = tool.title
        button.addEventListener('click', event => { event.stopPropagation(); tool.onClick() })
        box.append(button)
      }
      row.append(box)
    }
    nav.append(row)
  }

  const item = (label, iconName, hash, active, options = {}) => {
    const button = document.createElement('button')
    button.className = 'item' + (active ? ' active' : '') + (options.open ? ' open' : '')
    button.innerHTML = `${icon(iconName)}<span class="label">${esc(label)}</span>
      ${options.meta ? `<span class="meta">${esc(options.meta)}</span>` : ''}
      ${options.caret ? `<span class="caret">${icon('caret', 12)}</span>` : ''}`
    button.addEventListener('click', options.onClick ?? (() => go(hash)))
    if (options.title) button.title = options.title
    nav.append(button)
    return button
  }

  section('全局', [{ icon: 'refresh', title: '重新读取状态', onClick: () => load() }])
  item('总览', 'overview', '#/g/overview', route.kind === 'g' && route.page === 'overview')
  item('共享模型', 'models', '#/g/models', route.kind === 'g' && route.page === 'models',
    { meta: overview ? (overview.models.provider ?? '') : '' })
  item('插件', 'plugins', '#/g/plugins', route.kind === 'g' && route.page === 'plugins',
    { meta: catalog ? `${downloaded().length} 已下载` : '' })
  item('机器人身份', 'identity', '#/g/identity', route.kind === 'g' && route.page === 'identity',
    { meta: identities ? (identities.github?.loggedIn && identities.feishu?.botReady ? '就绪' : '待配置') : '' })
  item('环境', 'doctor', '#/g/doctor', route.kind === 'g' && (route.page === 'doctor' || route.page === 'bootstrap'),
    { meta: doctor ? (doctor.summary.fail ? `${doctor.summary.fail} 失败` : doctor.summary.warn ? `${doctor.summary.warn} 注意` : '通过') : '' })

  section('项目')
  const profiles = overview?.profiles ?? []
  if (!profiles.length) {
    const empty = document.createElement('div')
    empty.className = 'item'
    empty.innerHTML = '<span class="label muted">还没有 profile</span>'
    nav.append(empty)
  }
  for (const profile of profiles) {
    const open = expanded.has(profile.name)
    const state = profile.health?.state ?? 'unknown'
    const busyText = ui.busyProfiles.get(profile.name)
    const head = document.createElement('button')
    head.className = 'item' + (route.kind === 'p' && route.name === profile.name ? ' active' : '') + (open ? ' open' : '') + (busyText ? ' is-busy' : '')
    head.innerHTML = `${icon('folder')}<span class="label">${esc(profileLabel(profile))}</span>
      <span class="meta">${esc(busyText || (profile.port ?? ''))}</span>
      ${busyText ? '<span class="spinner" aria-hidden></span>' : `<span class="dot ${dotClass(state)}" title="${esc(state)}"></span>`}
      <span class="caret">${icon('caret', 12)}</span>`
    head.title = busyText ? `${profileLabel(profile)} (${profile.name}) · ${busyText}` : `${profileLabel(profile)} (${profile.name}) · :${profile.port ?? '?'} · ${state}`
    head.disabled = Boolean(busyText)
    head.addEventListener('click', () => {
      if (ui.busyProfiles.has(profile.name)) return
      if (open) expanded.delete(profile.name)
      else expanded.add(profile.name)
      saveExpanded()
      renderNav()
      if (!open) go(`#/p/${profile.name}/overview`)
    })
    nav.append(head)

    const children = document.createElement('div')
    children.className = 'node-children' + (open ? ' open' : '') + (busyText ? ' is-busy' : '')
    const canonicalPage = route.page === 'manage' ? 'overview' : route.page === 'config' ? 'source' : route.page
    for (const [label, page, iconName] of [['面板', 'panel', 'panel'], ['概览', 'overview', 'overview'],
      ['配置', 'source', 'config'], ['日志', 'logs', 'logs']]) {
      const button = document.createElement('button')
      const active = route.kind === 'p' && route.name === profile.name && canonicalPage === page
      button.className = 'item' + (active ? ' active' : '')
      button.disabled = Boolean(busyText)
      button.innerHTML = `${icon(iconName, 14)}<span class="label">${esc(label)}</span>`
      button.addEventListener('click', () => go(`#/p/${profile.name}/${page}`))
      children.append(button)
    }
    const del = document.createElement('button')
    del.className = 'item danger'
    del.dataset.act = 'remove'
    del.dataset.name = profile.name
    del.disabled = Boolean(busyText)
    del.innerHTML = `${icon('trash', 14)}<span class="label">删除</span>`
    children.append(del)
    nav.append(children)
  }
}

/* ---------- shared bits ---------- */

const tiles = items => `<div class="tiles">${items.map(item => `<div class="tile">
  <div class="k">${esc(item.k)}</div><div class="v">${esc(item.v)}</div>
  ${item.d ? `<div class="d">${esc(item.d)}</div>` : ''}</div>`).join('')}</div>`

/* ---------- global views ---------- */

function viewOverview() {
  const profiles = overview?.profiles ?? []
  const ready = profiles.filter(p => p.health?.state === 'ready').length
  const conflictCard = (conflicts ?? []).length ? `
    <div class="card" style="border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)">
      <h2>来源作用域冲突</h2>
      <p class="muted" style="margin:0 0 10px">机器人身份是全局共用的，所以每个 profile 必须独占仓库 / 飞书群 / clone 目录。下面这些被多个 profile 同时占用：</p>
      <table><thead><tr><th>资源</th><th>值</th><th>占用的 profile</th></tr></thead><tbody>
        ${conflicts.map(item => `<tr>
          <td>${esc({ repo: '仓库', clone: 'clone 目录', 'feishu-chat': '飞书群', port: '端口' }[item.kind] ?? item.kind)}</td>
          <td class="mono">${esc(item.value)}</td>
          <td>${esc(item.profiles.join('、'))}</td></tr>`).join('')}
      </tbody></table>
    </div>` : ''
  return `
    ${conflictCard}
    ${tiles([
      { k: 'profile', v: `${ready} / ${profiles.length}`, d: '就绪 / 总数' },
      { k: '默认模型', v: overview.models.model ?? '—', d: overview.models.provider ?? '' },
      { k: '公共 provider', v: String(catalog?.providers?.providers?.length ?? overview.models.providers.length), d: '共享模型层' },
      { k: '已下载插件', v: String(downloaded().length), d: '可用于创建 profile' },
    ])}
    <div class="card">
      <h2>项目一览</h2>
      <table>
        <thead><tr><th>profile</th><th>端口</th><th>仓库</th><th>飞书</th><th>健康</th><th></th></tr></thead>
        <tbody>${profiles.map(p => {
          const st = p.health?.state ?? 'unknown'
          const up = st === 'ready' || st === 'starting'
          const busyText = ui.busyProfiles.get(p.name)
          const dis = busyText ? ' disabled' : ''
          const subTags = []
          if (p.health?.github) subTags.push(`<span class="tag ${p.health.github === 'ready' || p.health.github === 'ok' ? 'ok' : 'warn'}">gh: ${esc(p.health.github)}</span>`)
          if (p.feishu && p.health?.feishu) subTags.push(`<span class="tag ${p.health.feishu === 'ready' || p.health.feishu === 'ok' ? 'ok' : 'warn'}">飞书: ${esc(p.health.feishu)}</span>`)
          return `<tr class="${busyText ? 'row-busy' : 'clickable'}" ${busyText ? '' : `data-go="#/p/${esc(p.name)}/overview"`}>
          <td>${busyText ? '<span class="spinner"></span>' : `<span class="dot ${dotClass(st)}"></span>`} ${esc(profileLabel(p))}${p.alias ? `<div class="muted mono" style="font-size:11px">${esc(p.name)}</div>` : ''}</td>
          <td class="mono">${esc(p.port ?? '—')}</td>
          <td class="mono">${esc(p.repo ?? '未登记')}</td>
          <td>${p.feishu ? '<span class="tag ok">开</span>' : '<span class="tag">关</span>'}</td>
          <td>${busyText ? `<span class="tag warn">${esc(busyText)}</span>` : `${esc(st)}${p.health?.detail ? `<div class="muted" style="font-size:11.5px">${esc(p.health.detail)}</div>` : ''}${subTags.length ? `<div class="sub-tags">${subTags.join('')}</div>` : ''}`}</td>
          <td><div class="row-actions">
            ${p.orphan
              ? `<button class="sm danger" data-act="remove" data-name="${esc(p.name)}"${dis}>清理</button>`
              : `${up
                  ? `<button class="sm" data-act="restart" data-name="${esc(p.name)}"${dis}>重启</button><button class="sm" data-act="stop" data-name="${esc(p.name)}"${dis}>停止</button>`
                  : `<button class="sm" data-act="start" data-name="${esc(p.name)}"${dis}>启动</button>`}
                <button class="sm" data-go="#/p/${esc(p.name)}/panel"${dis}>面板</button>`}
          </div></td></tr>`
        }).join('')}
        </tbody>
      </table>
      ${profiles.length ? '' : `<div class="empty">
        <p class="muted" style="margin:0 0 10px">还没有 profile。每个 profile 是一套独立的部署：一个仓库、一个端口、一套工单。</p>
        <a class="btn primary" href="#/g/new">创建第一个 profile</a>
      </div>`}
    </div>`
}

/* ---------- plugins page ---------- */

function marketPane() {
  const results = ui.marketResults
  return `
    <div class="row" style="margin-bottom:14px">
      <input id="mk-q" placeholder="搜索插件名称或描述，例如 modlens / SSH / 市场" value="${esc(ui.marketQuery)}" style="flex:1;min-width:220px">
      <button class="primary" id="mk-search">搜索</button>
      <button id="mk-indexes">索引设置</button>
    </div>
    <div id="mk-index-panel" class="card" style="display:none;margin-bottom:14px">
      <h2>市场索引（DSH format 1）</h2>
      <div class="row">
        <input id="mk-index-input" value="${esc((catalog?.catalog?.market?.indexes ?? []).join(', '))}" placeholder="索引 URL，逗号分隔" style="flex:1;min-width:260px">
        <button id="mk-index-save">保存</button>
        <button id="mk-index-reset">恢复默认</button>
      </div>
      <div class="hint">默认索引：${esc(catalog?.defaultIndex ?? '')}</div>
    </div>
    <div id="mk-results">
      ${ui.marketBusy ? '<div class="skeleton">正在从市场拉取索引…</div>'
        : !results ? '<div class="muted">正在加载市场索引…</div>'
        : !results.results.length ? `<div class="muted">没有匹配的插件。${results.errors?.length ? esc(results.errors.join('; ')) : ''}</div>`
        : `<div class="muted" style="margin-bottom:8px">共 ${results.total} 个结果${ui.marketQuery ? '' : '（索引首页）'}${results.errors?.length ? `（部分索引失败：${esc(results.errors.join('; '))}）` : ''}</div>
          <table><thead><tr><th>插件</th><th>描述</th><th>最新</th><th></th></tr></thead><tbody>
          ${results.results.map(item => `<tr>
            <td><div class="mono">${esc(item.name)}</div><div class="muted" style="font-size:11.5px">${esc(item.author ?? '')}</div></td>
            <td class="muted">${esc(item.description ?? '')}</td>
            <td class="mono">${esc(item.latest ?? '—')}</td>
            <td>${item.downloaded
              ? (item.library === 'core' ? '<span class="tag">核心</span>'
                : item.library === 'preset' ? '<span class="tag ok">预置</span>'
                : '<span class="tag ok">已下载</span>')
              : `<button data-dl="${esc(item.spec)}">下载</button>`}</td></tr>`).join('')}
          </tbody></table>`}
    </div>`
}

function downloadedPane() {
  const items = downloaded()
  return `
    <div class="card" style="margin-bottom:14px">
      <h2>手动导入</h2>
      <p class="muted" style="margin:0 0 12px">三种方式：<b>包名@版本</b>（从 npm 下载）、<b>link:/绝对路径</b>（目录形式）、<b>上传压缩包</b>（zip / tar.gz，解压到本地库）。导入前会校验：语法 → 是否存在 → 是否声明为 DSH 插件。</p>
      <div class="row">
        <input id="dl-spec" placeholder="例如 dshmarket@1.84.2 或 link:/path/to/plugin" style="flex:1;min-width:240px">
        <button class="primary" id="dl-add">校验并下载</button>
      </div>
      <div class="separator"><span>或</span></div>
      <div class="row">
        <input type="file" id="dl-file" accept=".zip,.tar.gz,.tgz" style="display:none">
        <button id="dl-pick">选择压缩包</button>
        <span id="dl-filename" class="file-name">未选择文件</span>
        <span style="flex:1"></span>
        <button id="dl-upload" disabled>上传并解压</button>
      </div>
      <div id="dl-check" class="hint"></div>
    </div>
    <div class="card">
      <h2>已下载 <span class="count">${items.length}</span></h2>
      <p class="muted" style="margin:0 0 10px">只有下载到本地的插件才会出现在「新建 profile」的可选列表里；存放在 <code>${esc(catalog?.storePath ?? '')}</code>。</p>
      <table><thead><tr><th>插件</th><th>版本</th><th>来源</th><th>状态</th><th></th></tr></thead><tbody>
        ${items.map(item => `<tr>
          <td class="mono">${esc(item.name)}${item.title ? `<div class="muted" style="font-size:11.5px">${esc(item.title)}</div>` : ''}</td>
          <td class="mono">${esc(item.version)}</td>
          <td class="muted">${esc(item.source)}${item.present ? '' : `<div style="font-size:11px">${esc(item.note || '未缓存，安装时需要联网')}</div>`}</td>
          <td>${item.core ? '<span class="tag">核心</span>'
            : item.present ? '<span class="tag ok">已缓存</span>' : '<span class="tag warn">在 profile 内装</span>'}</td>
          <td>${item.core ? '' : `<button class="danger" data-dlremove="${esc(item.name)}">移除</button>`}</td></tr>`).join('')
          || '<tr><td colspan="5" class="muted">还没有下载任何插件：去「插件市场」搜索，或在上面的手动导入里添加</td></tr>'}
      </tbody></table>
    </div>`
}

function viewPlugins() {
  return `
    <div class="tabs">
      <button data-tab="market" class="${ui.pluginTab === 'market' ? 'active' : ''}">插件市场</button>
      <button data-tab="downloaded" class="${ui.pluginTab === 'downloaded' ? 'active' : ''}">已下载 <span class="count">${downloaded().length}</span></button>
    </div>
    <div class="scroll-pane">
      ${ui.pluginTab === 'market' ? marketPane() : downloadedPane()}
    </div>`
}

/* ---------- models page ---------- */

const API_TYPES = [
  { value: 'openai-completions', label: 'OpenAI 兼容模式（chat completions）' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
]

function providerCard(provider, isDefault) {
  return `<div class="provider-card">
    <div class="pc-main">
      <div class="pc-name">${esc(provider.displayName || provider.name)}${isDefault ? ' <span class="tag ok">默认</span>' : ''}</div>
      <div class="pc-id">${esc(provider.name)}</div>
    </div>
    <button class="icon-btn" data-provider-edit="${esc(provider.name)}" title="编辑">${icon('config', 15)}</button>
    <button class="icon-btn danger" data-provider-remove="${esc(provider.name)}" title="删除">${icon('trash', 15)}</button>
  </div>`
}

/** Model picker: shown inside the provider modal while choosing from a remote list. */
function modelPicker(draft) {
  const picker = draft.picker
  const existing = new Set(draft.models ?? [])
  const selected = picker.selected ?? new Set()
  return `<div class="modal open" id="provider-modal">
    <div class="modal-card">
      <div class="modal-head">
        <button class="icon-btn" data-picker-back title="返回">←</button>
        <h2>从远端选择模型</h2>
        <span style="flex:1"></span>
        <span class="muted" style="font-size:11.5px">已选 <b id="pick-count">${selected.size}</b> 个</span>
      </div>
      <div class="modal-body">
        <div class="row">
          <input id="pick-q" placeholder="筛选模型 ID" style="flex:1;min-width:200px">
          <button id="pick-all">全选</button>
          <button id="pick-none">清空</button>
        </div>
        <div class="plugin-list" id="pick-list">
          ${picker.models.map(model => `<label class="plugin-row${selected.has(model) ? ' picked' : ''}${existing.has(model) ? ' disabled' : ''}">
            <input type="checkbox" class="pick-item" value="${esc(model)}"
              ${selected.has(model) || existing.has(model) ? 'checked' : ''} ${existing.has(model) ? 'disabled' : ''}>
            <span class="pname">${esc(model)}</span>
            ${existing.has(model) ? '<span class="pver">已添加</span>' : ''}
          </label>`).join('') || '<div class="muted">远端没有返回模型</div>'}
        </div>
      </div>
      <div class="modal-foot">
        <span class="muted" style="flex:1">远端共 ${picker.models.length} 个，只回填勾选的</span>
        <button data-picker-back>取消</button>
        <button class="primary" id="pick-apply">回填所选</button>
      </div>
    </div>
  </div>`
}

/** Provider editor in a modal, so the page itself stays a clean list. */
function providerModal() {
  const draft = ui.providerDraft
  if (!draft) return ''
  if (draft.picker) return modelPicker(draft)
  const isEdit = draft.mode === 'edit'
  return `<div class="modal open" id="provider-modal">
    <div class="modal-card">
      <div class="modal-head">
        <h2>${isEdit ? '编辑 provider' : '新增 provider'}</h2>
        <span style="flex:1"></span>
        <button class="icon-btn" data-modal-close title="关闭">✕</button>
      </div>
      <div class="modal-body">
        <div class="form-grid">
          <div class="field"><label>Provider ID（小写字母/数字/横线）</label>
            <input id="p-name" value="${esc(draft.name)}" ${isEdit ? 'disabled' : ''} placeholder="my-provider"></div>
          <div class="field"><label>显示名称</label>
            <input id="p-display" value="${esc(draft.displayName)}" placeholder="My Provider"></div>
          <div class="field"><label>API 类型</label>
            ${dropdown('p-api', draft.api || 'openai-completions', API_TYPES, '选择 API 类型')}</div>
          <div class="field"><label>Base URL</label>
            <input id="p-base" value="${esc(draft.baseURL)}" placeholder="https://api.example.com/v1"></div>
          <div class="field"><label>密钥环境变量名</label>
            <input id="p-keyenv" value="${esc(draft.apiKeyEnv)}" placeholder="MY_PROVIDER_API_KEY"></div>
          <div class="field"><label>API Key（${draft.keyConfigured ? '已配置，留空则不修改' : '未配置'}）</label>
            <input id="p-key" type="password" value="${esc(draft.key ?? '')}" placeholder="${draft.keyConfigured ? '已保存在 env.local，留空保持不变' : '写入 env.local'}"></div>
        </div>
        <div>
          <div class="row" style="margin-bottom:8px">
            <span style="font-size:12px;color:var(--dsw-alias-label-tertiary)">模型</span>
            <span style="flex:1"></span>
            <button id="p-load-models" title="调用该 provider 的 /models 接口">从远端加载</button>
            <button id="p-add-model">＋ 添加一行</button>
          </div>
          <div class="model-rows" id="p-model-rows">
            ${(draft.models ?? []).map((model, index) => `<div class="model-row">
              <input class="p-model" value="${esc(model)}" placeholder="模型 ID">
              <button class="icon-btn danger" data-model-remove="${index}" title="删除这一行">${icon('trash', 14)}</button>
            </div>`).join('') || '<div class="muted" style="font-size:12px">还没有模型，添加一行或从远端加载</div>'}
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <span class="muted" style="flex:1">保存后需重启相关 profile 生效</span>
        <button data-modal-close>取消</button>
        <button class="primary" id="p-save">${isEdit ? '保存修改' : '添加 provider'}</button>
      </div>
    </div>
  </div>`
}

function viewModels() {
  const providers = catalog?.providers?.providers ?? []
  const shared = catalog?.providers?.default ?? overview?.models
  const defaultName = overview?.models?.provider
  return `
    <div class="card">
      <div class="card-head">
        <h2>公共 provider</h2>
        <span class="spacer"></span>
        <button class="icon-btn" id="p-new" title="新增 provider">＋</button>
      </div>
      <div class="row" style="margin-bottom:14px">
        <span class="muted" style="font-size:11.5px;min-width:56px">默认模型</span>
        <div style="width:200px">${dropdown('m-provider', shared?.provider ?? '', providerOptions(), '选择 provider')}</div>
        <div id="m-model-slot" style="flex:1;min-width:200px;max-width:360px">
          ${modelField('m-model', shared?.provider ?? '', shared?.model ?? '')}
        </div>
        <button id="m-save">保存</button>
      </div>
      ${providers.map(provider => providerCard(provider, provider.name === defaultName)).join('')
        || '<div class="muted">还没有 provider</div>'}
    </div>
    ${providerModal()}`
}

/* ---------- bot identities ---------- */

function viewIdentity(data) {
  if (!data) return '<div class="skeleton">正在检查机器人身份…</div>'
  const gh = data.github ?? {}
  const feishu = data.feishu ?? {}
  return `
    <div class="card">
      <div class="card-head"><h2>GitHub 机器人</h2><span class="spacer"></span>
        ${gh.loggedIn ? `<span class="tag ok">已登录 ${esc(gh.login ?? '')}</span>` : '<span class="tag warn">未登录</span>'}
        <button class="sm" id="id-refresh">重新检查</button></div>
      <p class="muted" style="margin:0 0 12px">superagent 用这个身份读仓库、提 PR。新机器上必须登录一次，否则创建 profile 会在写权限检查处失败。</p>
      ${ui.deviceFlow ? `
        <div class="card" style="margin:0 0 12px;background:color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent)">
          <div class="row" style="margin-bottom:8px">
            <span class="muted" style="font-size:12px">一次性码</span>
            <b class="mono" style="font-size:20px;letter-spacing:2px;user-select:all">${esc(ui.deviceFlow.code)}</b>
            <span class="spacer" style="flex:1"></span>
            <span class="muted" style="font-size:12px">${ui.deviceFlow.status === 'done' ? '授权完成' : ui.deviceFlow.status === 'error' ? '失败' : '等待你在浏览器里授权…'}</span>
          </div>
          <div class="row">
            <a class="btn primary" href="${esc(ui.deviceFlow.url)}" target="_blank" rel="noopener">打开 GitHub 授权页</a>
            <button id="gh-device-cancel">取消</button>
          </div>
          ${ui.deviceFlow.output ? `<pre style="margin-top:10px;max-height:140px">${esc(ui.deviceFlow.output)}</pre>` : ''}
        </div>` : ''}
      <div class="row">
        <button class="primary" id="gh-device-start">浏览器授权登录</button>
        <span class="muted">点一下，把验证码填到 github.com/login/device 即可</span>
      </div>
      <div class="row" style="margin-top:12px">
        <input id="gh-token" type="password" placeholder="或用 Personal Access Token（repo 权限）" style="flex:1;min-width:240px">
        <button id="gh-login">用 token 登录</button>
      </div>
      ${gh.detail ? `<pre style="margin-top:12px;max-height:180px">${esc(gh.detail)}</pre>` : ''}
    </div>
    <div class="card">
      <div class="card-head"><h2>飞书机器人</h2><span class="spacer"></span>
        ${feishu.botReady ? '<span class="tag ok">bot ready</span>'
          : feishu.configured ? '<span class="tag warn">已配置 · 未就绪</span>' : '<span class="tag warn">未配置</span>'}</div>
      <p class="muted" style="margin:0 0 12px">两种情况：<b>已有应用</b> → 填 App ID + App Secret（飞书后台「凭证与基础信息」里复制）；<b>还没有应用</b> → 点下面的浏览器授权，在飞书页面里创建并授权，凭证由 CLI 自动保存。</p>
      ${ui.feishuFlow ? `
        <div class="card" style="margin:0 0 12px;background:color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent)">
          <div class="row" style="margin-bottom:8px">
            <span class="muted" style="font-size:12px">${ui.feishuFlow.status === 'done' ? '授权完成' : ui.feishuFlow.status === 'error' ? '失败' : '等待你在飞书页面完成授权…'}</span>
            ${ui.feishuFlow.code ? `<span class="muted" style="font-size:12px">用户码 ${esc(ui.feishuFlow.code)}</span>` : ''}
          </div>
          <div class="row" style="margin-bottom:8px">
            ${ui.feishuFlow.url ? `<a class="btn primary" href="${esc(ui.feishuFlow.url)}" target="_blank" rel="noopener">打开飞书授权页</a>` : '<span class="muted">正在生成链接…</span>'}
            <button id="fs-device-cancel">取消</button>
          </div>
          ${ui.feishuFlow.qr ? `<pre class="qr" style="font-size:8px;line-height:1;overflow:hidden">${esc(ui.feishuFlow.qr)}</pre>` : ''}
          ${ui.feishuFlow.output ? `<pre style="margin-top:8px;max-height:120px">${esc(ui.feishuFlow.output)}</pre>` : ''}
        </div>` : ''}
      <div class="form-grid">
        <div class="field"><label>App ID</label><input id="fs-appid" value="${esc(feishu.appId ?? '')}" placeholder="cli_…"></div>
        <div class="field"><label>App Secret</label><input id="fs-secret" type="password" placeholder="留空则不修改"></div>
      </div>
      <div class="row" style="margin-top:12px">
        <button class="primary" id="fs-save">保存并验证</button>
        <button id="fs-device-start">浏览器授权（新建应用）</button>
        <button id="fs-probe">检查能力</button>
        <span class="muted">${feishu.strictMode ? `strict-mode: ${esc(feishu.strictMode)}` : ''}</span>
      </div>
      <div class="hint" style="margin-top:8px">「浏览器授权」只会在你的租户里<b>创建一个新应用并拿到凭证</b>，<b>不会授予读消息权限</b>——飞书的权限必须去开放平台「权限管理」勾选、发布版本、再由管理员审批，那几步只能人工完成。所以已有配好权限的应用时，优先填它的 App ID + Secret。</div>
      <div id="fs-probe-result"></div>
      ${feishu.detail ? `<pre style="margin-top:12px;max-height:220px">${esc(feishu.detail)}</pre>` : ''}
    </div>`
}

function bindIdentity() {
  const poll = async () => {
    const flow = ui.deviceFlow
    if (!flow) return
    try {
      const result = await api(`/api/identity/github/device/${flow.id}`)
      ui.deviceFlow = { ...flow, status: result.status, output: result.output ?? flow.output }
      if (result.status === 'done') {
        toast('GitHub 机器人已登录')
        ui.deviceFlow = null
        identities = await api('/api/identity')
        await render()
        return
      }
      if (result.status === 'error' || result.status === 'unknown') {
        toast('授权未完成', true)
        await render()
        return
      }
      await render()
      ui.deviceTimer = setTimeout(poll, 3000)
    } catch {
      ui.deviceTimer = setTimeout(poll, 5000)
    }
  }

  $('id-refresh')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try {
      identities = await api('/api/identity?fresh=1')
      await render()
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })

  $('gh-device-start')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try {
      const flow = await api('/api/identity/github/device', { method: 'POST' })
      if (flow.status === 'error' || !flow.code) {
        toast('没能启动授权流程，看下方输出', true)
        ui.deviceFlow = { ...flow, output: flow.output }
        await render()
        return
      }
      ui.deviceFlow = flow
      await render()
      ui.deviceTimer = setTimeout(poll, 3000)
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })

  $('gh-device-cancel')?.addEventListener('click', async () => {
    clearTimeout(ui.deviceTimer)
    const flow = ui.deviceFlow
    ui.deviceFlow = null
    if (flow?.id) await api(`/api/identity/github/device/${flow.id}`, { method: 'DELETE' }).catch(() => {})
    await render()
  })

  $('gh-login')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const token = $('gh-token').value.trim()
    if (!token) return toast('先粘贴 token', true)
    busy(button, true)
    try {
      const result = await api('/api/identity/github', { method: 'POST', body: JSON.stringify({ token }) })
      toast(result.ok ? 'GitHub 机器人已登录' : '登录未通过，看下方输出', !result.ok)
      identities = await api('/api/identity')
      await render()
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })
  $('fs-probe')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const box = $('fs-probe-result')
    busy(button, true)
    box.innerHTML = '<div class="skeleton" style="margin-top:10px">正在检查…</div>'
    try {
      const result = await api('/api/feishu/probe')
      const row = (label, ok, detail) => `<div class="check ${ok ? 'ok' : 'fail'}">
        <span class="dot ${ok ? 'ok' : 'fail'}"></span>
        <span class="title">${esc(label)}</span>
        <span class="detail">${esc(detail ?? '')}</span></div>`
      const scopes = result.requiredScopes ?? []
      const events = result.requiredEvents ?? []
      const scopeBlock = (!result.ok && (scopes.length || events.length)) ? `
        <div class="scope-box">
          <div class="row">
            <b>飞书开放平台所需权限与事件</b>
            <span class="spacer" style="flex:1"></span>
            <button class="sm" id="fs-copy-scopes">复制全部权限名</button>
          </div>
          ${scopes.length ? `<ul>${scopes.map(s => `<li><code>${esc(s.scope)}</code> — <span class="muted">${esc(s.why)}</span></li>`).join('')}</ul>` : ''}
          ${events.length ? `<div class="muted" style="margin-top:6px">事件订阅（长连接）：${events.map(e => `<code>${esc(e)}</code>`).join('、')}</div>` : ''}
        </div>` : ''
      box.innerHTML = `<div style="margin-top:10px">
        ${row('应用凭证', Boolean(result.botOk), result.appId ? `appId ${result.appId}` : (result.error ?? ''))}
        ${row('列出机器人已加入的群', Boolean(result.botOk), result.chats ? `${result.chats} 个群` : (result.error ?? ''))}
        ${row('读取群历史（补收依赖）', Boolean(result.historyOk),
          result.historyOk ? '可以读取' : `${result.code ? `错误 ${result.code}：` : ''}${result.error ?? '不可用'}`)}
        ${result.hint ? `<p class="hint" style="margin-top:8px">${esc(result.hint)}</p>` : ''}
        ${scopeBlock}
      </div>`
      $('fs-copy-scopes')?.addEventListener('click', () => {
        copyText(scopes.map(s => s.scope).join('\n'), '已复制权限清单')
      })
    } catch (error) { box.innerHTML = `<p class="hint">${esc(error.message)}</p>` } finally { busy(button, false) }
  })

  $('fs-device-start')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try {
      const flow = await api('/api/identity/feishu/device', { method: 'POST' })
      ui.feishuFlow = flow
      await render()
      const pollFeishu = async () => {
        const current = ui.feishuFlow
        if (!current) return
        try {
          const result = await api(`/api/identity/feishu/device/${current.id}`)
          ui.feishuFlow = { ...current, status: result.status, url: result.url ?? current.url, output: result.output ?? current.output }
          if (result.status === 'done') {
            markPendingRestart((overview?.profiles ?? []).filter(p => p.feishu).map(p => p.name), '飞书凭证已更新')
            toast('飞书机器人已就绪；请重启已启用飞书的 profile 使新凭证生效')
            ui.feishuFlow = null
            identities = await api('/api/identity')
            await render()
            return
          }
          if (result.status === 'error') { toast('授权未完成', true); await render(); return }
          await render()
          ui.feishuTimer = setTimeout(pollFeishu, 4000)
        } catch { ui.feishuTimer = setTimeout(pollFeishu, 6000) }
      }
      ui.feishuTimer = setTimeout(pollFeishu, 4000)
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })

  $('fs-device-cancel')?.addEventListener('click', async () => {
    clearTimeout(ui.feishuTimer)
    const flow = ui.feishuFlow
    ui.feishuFlow = null
    if (flow?.id) await api(`/api/identity/feishu/device/${flow.id}`, { method: 'DELETE' }).catch(() => {})
    await render()
  })

  $('fs-save')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try {
      const result = await api('/api/identity/feishu', { method: 'POST', body: JSON.stringify({
        appId: $('fs-appid').value.trim(), appSecret: $('fs-secret').value.trim(),
      }) })
      if (result.ok) markPendingRestart((overview?.profiles ?? []).filter(p => p.feishu).map(p => p.name), '飞书凭证已更新')
      toast(result.ok ? '飞书机器人已就绪；请重启已启用飞书的 profile 使新凭证生效' : '已写入配置，但机器人未就绪（看下方输出）', !result.ok)
      identities = await api('/api/identity')
      await render()
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })
}

/* ---------- doctor ---------- */

function viewDoctor() {
  const tabs = `<div class="tabs">
    <button data-env-tab="doctor" class="${ui.envTab === 'doctor' ? 'active' : ''}">环境检查</button>
    <button data-env-tab="bootstrap" class="${ui.envTab === 'bootstrap' ? 'active' : ''}">安装引导</button>
  </div>`
  if (ui.envTab === 'bootstrap') return `${tabs}<div class="scroll-pane">${viewBootstrap(platform)}</div>`
  if (!doctor) return `${tabs}<div class="scroll-pane"><div class="skeleton">正在检查环境…</div></div>`
  const groups = [
    ['运行环境', check => check.id.startsWith('runtime-')],
    ['身份与模型', check => check.id.startsWith('gh-') || check.id.startsWith('models-')],
    ['磁盘与完整性', check => check.id.startsWith('disk-') || check.id === 'orphan-profiles' || check.id === 'scope-conflicts'],
    ['profile', check => check.id.startsWith('p:') || check.id === 'profiles'],
  ]
  const matched = new Set()
  const grouped = groups.map(([title, pick]) => {
    const items = doctor.checks.filter(check => {
      if (matched.has(check.id) || !pick(check)) return false
      matched.add(check.id)
      return true
    })
    return [title, items]
  })
  const rest = doctor.checks.filter(check => !matched.has(check.id))
  if (rest.length) grouped.push(['其他', rest])
  const badge = status => `<span class="tag ${status}">${status === 'ok' ? '通过' : status === 'warn' ? '注意' : '失败'}</span>`
  const actionFor = check => {
    if (check.status === 'ok') return ''
    if (check.id === 'gh-agent') return '<a class="btn sm" href="#/g/identity">去登录</a>'
    if (check.id === 'models-keys' || check.id === 'models-default') return '<a class="btn sm" href="#/g/models">去配置</a>'
    if (check.id === 'disk-archive') return '<button class="sm" data-prune-archive>清理 7 天前归档</button>'
    if (check.id === 'orphan-profiles') {
      const orphans = (overview?.profiles ?? []).filter(p => p.orphan)
      return orphans.map(p => `<button class="sm danger" data-act="remove" data-name="${esc(p.name)}">归档清理 ${esc(p.name)}</button>`).join('')
    }
    return ''
  }
  return `
    ${tabs}
    <div class="scroll-pane">
    ${tiles([
      { k: '通过', v: String(doctor.summary.ok), d: 'ok' },
      { k: '注意', v: String(doctor.summary.warn), d: 'warn' },
      { k: '失败', v: String(doctor.summary.fail), d: 'fail' },
      { k: '检查时间', v: new Date(doctor.checkedAt).toLocaleTimeString('zh-CN'), d: '本地时间' },
    ])}
    <div class="card">
      <div class="row" style="margin-bottom:6px"><h2 style="margin:0">检查项</h2><span style="flex:1"></span>
        <button id="doctor-again">重新检查</button></div>
      ${grouped.map(([title, items]) => {
        if (!items.length) return ''
        return `<div class="section" style="padding-left:0">${esc(title)}</div>
          ${items.map(check => {
            const act = actionFor(check)
            return `<div class="check ${check.status}">
            <span class="dot ${check.status === 'ok' ? 'ok' : check.status === 'warn' ? 'warn' : 'fail'}"></span>
            <span class="title">${esc(check.title)}</span>
            <span class="detail">${esc(check.detail)} ${badge(check.status)}${act ? `<span class="check-actions">${act}</span>` : ''}</span>
            ${check.hint ? `<span class="hint">${esc(check.hint)}</span>` : ''}
          </div>`
          }).join('')}`
      }).join('')}
    </div>
    </div>`
}

/* ---------- new profile ---------- */

/** Suggests the next free port: one above the highest profile port. */
function suggestPort() {
  const ports = (overview?.profiles ?? []).map(item => Number(item.port)).filter(port => Number.isInteger(port))
  return ports.length ? Math.max(...ports) + 1 : 3082
}

function viewCreateProgress() {
  const job = ui.createJob
  const steps = job.steps ?? []
  const started = job.startedAt ? new Date(job.startedAt).getTime() : Date.now()
  const seconds = Math.max(0, Math.round(((job.finishedAt ? new Date(job.finishedAt).getTime() : Date.now()) - started) / 1000))
  const icon = { done: '✓', active: '●', failed: '✕', pending: '·' }
  return `
    <div class="card">
      <div class="card-head"><h2>正在创建 ${esc(job.name)}</h2><span class="spacer"></span>
        <span class="tag ${job.status === 'done' ? 'ok' : job.status === 'failed' ? 'danger' : 'warn'}">${
          job.status === 'done' ? '完成' : job.status === 'failed' ? '失败' : `进行中 · ${seconds}s`}</span></div>
      <p class="muted" style="margin:0 0 12px">${
        job.status === 'done' ? 'profile 已创建，下一步配置来源。'
        : job.status === 'failed' ? '创建失败，已回滚（没有留下半个 profile）。'
        : '这一步通常需要 1–4 分钟：装插件、拉基线、首次启动、登记主会话。可以留在这个页面等。'}</p>
      <ol class="steps">
        ${steps.length ? steps.map(step => `<li class="step ${step.status}">
          <span class="step-icon">${icon[step.status] ?? '·'}</span>
          <span class="step-title">${esc(step.title)}</span></li>`).join('')
          : '<li class="step active"><span class="step-icon">●</span><span class="step-title">即将开始…</span></li>'}
      </ol>
      ${job.error ? `<pre style="margin-top:12px;border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);max-height:220px">${esc(job.error)}</pre>` : ''}
      <details style="margin-top:12px">
        <summary class="muted" style="cursor:pointer;font-size:12.5px">查看完整日志</summary>
        <pre style="margin-top:8px;max-height:280px">${esc(job.log || '（暂无输出）')}</pre>
      </details>
      <div class="row" style="margin-top:14px">
        ${job.status === 'done' ? `<a class="btn primary" href="#/p/${esc(job.name)}/source">下一步：配置来源</a>
          <a class="btn" href="#/p/${esc(job.name)}/overview">打开概览</a>` : ''}
        ${job.status === 'failed' ? '<button id="create-back">返回修改</button>' : ''}
      </div>
    </div>`
}

function viewNew() {
  if (ui.createJob) return viewCreateProgress()
  const items = downloaded()
  const providers = catalog?.providers?.providers ?? []
  const shared = catalog?.providers?.default ?? overview?.models
  const picked = ui.newPlugins
  const ghOk = identities?.github?.loggedIn === true
  const modelOk = Boolean(shared?.provider && shared?.model)
  return `
    <div class="banner info">
      <span>前置检查：</span>
      <span class="tag ${identities ? (ghOk ? 'ok' : 'fail') : ''}">GitHub 机器人 ${identities ? (ghOk ? `已登录 ${esc(identities.github.login ?? '')}` : '未登录') : '检查中'}</span>
      ${identities && !ghOk ? '<a class="btn sm" href="#/g/identity">去登录</a>' : ''}
      <span class="tag ${modelOk ? 'ok' : 'fail'}">默认模型 ${modelOk ? `${esc(shared.provider)} / ${esc(shared.model)}` : '未配置'}</span>
      ${!modelOk ? '<a class="btn sm" href="#/g/models">去配置</a>' : ''}
    </div>
    <div class="card">
      <div class="card-head"><h2>1 · 基本信息</h2></div>
      <div class="form-grid">
        <div class="field"><label>profile 名（英文 ID）</label><input id="c-name" placeholder="my-project"></div>
        <div class="field"><label>显示别名（可选，支持中文）</label><input id="c-alias" placeholder="例如：核心服务"></div>
        <div class="field"><label>端口</label><input id="c-port" value="${suggestPort()}" inputmode="numeric"></div>
        <div class="field"><label>仓库 owner/name</label>
          <div class="row" style="gap:6px;flex-wrap:nowrap">
            <input id="c-repo" placeholder="owner/repo" style="flex:1;min-width:0">
            <button type="button" id="c-check-repo">检查写权限</button>
          </div>
          <div id="c-repo-check" class="hint"></div>
        </div>
        <div class="field"><label>基线分支</label><input id="c-branch" placeholder="留空用仓库默认分支"></div>
        <div class="field"><label>允许名单（GitHub 账号）</label><input id="c-allow" placeholder="github-username"></div>
        <div class="field"><label>本地仓库目录（可选）</label><input id="c-clone" placeholder="留空默认存放在项目数据目录/repo"></div>
      </div>
    </div>

    <div class="card">
      <div class="row" style="margin-bottom:10px">
        <h2 style="margin:0">插件 <span class="count">已选 ${picked.size} / ${items.length}</span></h2>
        <span style="flex:1"></span>
        <input id="c-filter" placeholder="筛选" style="width:150px">
        <button id="c-all">全选</button><button id="c-none">清空</button>
      </div>
      ${items.length ? `<div class="plugin-list" id="c-plugins">
        ${items.map(item => `<label class="plugin-row${picked.has(item.spec) || item.core ? ' picked' : ''}${item.core ? ' disabled' : ''}">
          <input type="checkbox" class="c-plugin" value="${esc(item.spec)}" data-base="${esc(item.name)}" ${picked.has(item.spec) || item.core ? 'checked' : ''} ${item.core ? 'disabled' : ''}>
          <span class="pname">${esc(item.name)}</span>
          <span class="pver">${item.core ? '核心' : esc(item.version)}</span>
        </label>`).join('')}
      </div>` : '<p class="muted" style="margin:0">还没有已下载的插件。先去「插件 → 插件市场」下载，或手动导入。</p>'}
      <div class="hint">只有「已下载」的插件可选；<a href="#/g/plugins">去插件页管理</a></div>
    </div>

    <div class="card">
      <h2>模型</h2>
      <div class="row" style="margin-bottom:12px">
        <div class="seg" id="c-mode">
          <button data-mode="inherit" class="${ui.newModelMode === 'inherit' ? 'active' : ''}">继承公共默认</button>
          <button data-mode="custom" class="${ui.newModelMode === 'custom' ? 'active' : ''}">单独指定</button>
        </div>
        <span class="muted">${ui.newModelMode === 'inherit'
          ? `将使用 ${esc(shared?.provider ?? '—')} / ${esc(shared?.model ?? '—')}`
          : '只影响这个 profile，写在它自己的覆盖层里'}</span>
      </div>
      ${ui.newModelMode === 'custom'
        ? `<div class="form-grid">
            <div class="field"><label>provider</label>
              ${dropdown('c-provider', '', providerOptions(), '选择 provider')}
            </div>
            <div class="field"><label>model</label>
              <div id="c-model-slot">${modelField('c-model', '', '')}</div>
            </div>
          </div>`
        : '<input type="hidden" id="c-provider" value=""><input type="hidden" id="c-model" value="">'}
      <div class="row" style="margin-top:16px">
        <button class="primary" id="c-create">创建 profile</button>
        <span class="muted">约 1–3 分钟；期间不要重复提交</span>
      </div>
    </div>`
}

/* ---------- source configuration (per profile) ---------- */

/** Chat selector: always a dropdown when the list is known; text input as fallback. */
function feishuChatField(id = 's-chat', value = '', allowEmpty = false, placeholder = '选择机器人已加入的群') {
  const chats = ui.feishuChats
  if (chats && chats.length) {
    const options = chats.map(chat => ({
      value: chat.chatId, label: chat.name || chat.chatId, sub: chat.chatId.slice(0, 14),
    }))
    if (allowEmpty) options.unshift({ value: '', label: '不同步' })
    return dropdown(id, value, options, allowEmpty ? '不同步' : placeholder)
  }
  if (ui.feishuChatError) {
    return `<input id="${esc(id)}" value="${esc(value)}" placeholder="读不到群列表，可手动填 oc_…"><div class="hint">${esc(ui.feishuChatError)}</div>`
  }
  return `<input id="${esc(id)}" value="${esc(value)}" placeholder="正在读取群列表…">`
}

function viewSource(profile) {
  return `
    <div class="card">
      <h2>基本信息</h2>
      <div class="row">
        <input id="s-alias" value="${esc(profile.alias ?? '')}" placeholder="设置显示别名（支持中文，留空则显示 ${esc(profile.name)}）" style="flex:1;min-width:220px">
        <button id="s-save-alias">保存别名</button>
      </div>
    </div>

    <div class="card">
      <h2>GitHub 来源</h2>
      <p class="muted" style="margin:0 0 14px">仓库没配置好时，这个 profile 不会工作——服务会停在 setup 阶段，工单不会产生。</p>
      <div class="form-grid">
        <div class="field"><label>仓库 owner/name</label>
          <input id="s-repo" placeholder="owner/repo"></div>
        <div class="field"><label>允许名单（GitHub 账号）</label>
          <input id="s-allow" placeholder="github-username"></div>
        <div class="field"><label>智能体 CLI</label>
          <input value="bin/gh-agent（机器人身份，固定）" disabled></div>
      </div>
      <div class="row" style="margin-top:14px">
        <button class="primary" id="s-save-github">保存并重启</button>
        <span class="muted" id="s-github-state"></span>
      </div>
    </div>

    <div class="card">
      <h2>飞书来源（可选）</h2>
      <label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:12px">
        <input type="checkbox" id="s-feishu-on" style="width:auto"> 启用飞书来源
        <span class="muted" style="font-size:11.5px">会在 machine 覆盖层加上 dsh-superagent-feishu 行</span>
      </label>
      <div class="form-grid">
        <div class="field"><label>群（必选）</label>
          <div class="row" style="gap:6px">
            <div id="s-chat-slot" style="flex:1;min-width:0">${feishuChatField()}</div>
            <button class="icon-btn" id="s-chat-refresh" title="读取机器人已加入的群">↻</button>
          </div>
        </div>
        <div class="field"><label>群名称（可选）</label><input id="s-chat-name" placeholder="项目研发群"></div>
        <div class="field"><label>接收方式</label>
          ${dropdown('s-listen', 'mentions', [{ value: 'mentions', label: '仅 @' }, { value: 'all', label: '全部消息' }], '仅 @')}</div>
        <div class="field"><label>名单从群同步（可选）</label>
          <div id="s-sync-slot">${feishuChatField('s-sync', '', true)}</div>
          <div class="hint">设了就用该群成员作为"能发起工作的账号"，不用再手填名单。</div>
        </div>
      </div>
      <label style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px;margin-top:12px;color:var(--dsw-alias-label-secondary)">
        <input type="checkbox" id="s-all-groups" style="width:auto;margin-top:2px">
        <span>接收<b>所有群</b>的 @（不选群时用这个）——同一条 @ 会同时进入所有开着的 profile，除非你确定只有一个 profile 用它，否则不要开。</span>
      </label>
      <div class="hint">应用凭证（App ID / Secret）在「机器人身份」页配置；这里只管"接哪些群"。留空群 id 时按「其他群 @」处理。</div>
      <div class="row" style="margin-top:14px">
        <button class="primary" id="s-save-feishu">保存飞书配置</button>
        <span class="muted" id="s-feishu-state"></span>
      </div>
    </div>

    <div class="card">
      <h2>模型设置</h2>
      ${(() => {
        const shared = catalog?.providers?.default ?? overview?.models
        const current = profile.model
        const mode = ui.manageModelMode[profile.name] ?? (current?.provider ? 'custom' : 'inherit')
        const curProvider = current?.provider ?? ''
        const curModel = current?.model ?? ''
        return `
          <div class="row" style="margin-bottom:12px">
            <div class="seg" id="pm-mode">
              <button data-pm-mode="inherit" class="${mode === 'inherit' ? 'active' : ''}">继承公共默认</button>
              <button data-pm-mode="custom" class="${mode === 'custom' ? 'active' : ''}">单独指定</button>
            </div>
            <span class="muted">${mode === 'inherit'
              ? `将使用公共默认 ${esc(shared?.provider ?? '—')} / ${esc(shared?.model ?? '—')}`
              : '只覆盖这个 profile 的 machine.patch.yml'}</span>
          </div>
          ${mode === 'custom'
            ? `<div class="form-grid" style="margin-bottom:12px">
                <div class="field"><label>provider</label>${dropdown('pm-provider', curProvider, providerOptions(), '选择 provider')}</div>
                <div class="field"><label>model</label><div id="pm-model-slot">${modelField('pm-model', curProvider, curModel)}</div></div>
              </div>`
            : ''}
          <div class="row">
            <button class="primary" id="pm-save-model">保存模型</button>
            <span class="muted">保存后需重启服务生效</span>
          </div>`
      })()}
    </div>

    <div class="card">
      <h2>来源状态与运行策略</h2>
      <div id="s-status" class="muted">加载中…</div>
      <div class="row" style="margin-top:12px">
        <button id="s-check">检查这个 profile</button>
        <a class="btn" href="#/p/${esc(profile.name)}/panel">去面板里看</a>
      </div>
      <div id="s-doctor"></div>
      <details id="s-policy-details" style="margin-top:14px"${route.page === 'config' ? ' open' : ''}>
        <summary class="muted" style="cursor:pointer;font-size:12.5px">展开运行状态与策略详情（只读）</summary>
        <div id="cfg-state" class="muted" style="margin-top:10px">加载中…</div>
        <div id="cfg-sources" class="muted" style="margin-top:10px"></div>
        <div id="cfg-settings" class="muted" style="margin-top:10px"></div>
      </details>
    </div>`
}

function bindSource(profile) {
  const loadSource = async () => {
    try {
      const [data, detail] = await Promise.all([
        api(`/api/profile/${profile.name}/source`),
        api(`/api/profile/${profile.name}/detail`).catch(() => undefined),
      ])
      if (detail) details[profile.name] = detail
      const project = data.project ?? {}
      if ($('s-repo')) $('s-repo').value = project.repo ?? ''
      if ($('s-allow')) $('s-allow').value = project.allow ?? ''
      const feishu = project.feishu ?? null
      if ($('s-feishu-on')) $('s-feishu-on').checked = Boolean(feishu) || profile.feishu
      if (feishu) {
        // Keep the values in ui so the dropdowns (rebuilt when the chat list arrives) show them.
        ui.feishuChatValue = feishu.chatId ?? ''
        ui.feishuSyncValue = feishu.syncChat ?? ''
        if ($('s-all-groups')) $('s-all-groups').checked = feishu.otherChats === 'mentions'
        if ($('s-chat-name')) $('s-chat-name').value = feishu.name ?? ''
        const listen = $('s-listen')
        if (listen) {
          listen.value = feishu.listen ?? 'mentions'
          const box = document.querySelector('[data-dd="s-listen"]')
          if (box) box.querySelector('.dd-value').textContent = listen.value === 'all' ? '全部消息' : '仅 @'
        }
      }
      renderChatSlots()
      const states = (detail?.sources && (Array.isArray(detail.sources) ? detail.sources : detail.sources.sources)) ?? []
      $('s-status').innerHTML = states.length
        ? `<dl class="kv">${states.map(source => `<dt>${esc(source.id)}</dt><dd>${esc(source.state ?? '—')}</dd>`).join('')}
           <dt>setup</dt><dd>${esc(detail?.state?.setup?.problem?.code ?? 'ok')}</dd></dl>`
        : '<span class="muted">读不到来源状态（服务可能没起来）</span>'
      if (detail && $('cfg-state')) {
        const h = detail.state?.health ?? {}
        $('cfg-state').innerHTML = `<dl class="kv">
          <dt>setup</dt><dd>${esc(detail.state?.setup?.problem?.code ?? 'ok')}</dd>
          <dt>runtime</dt><dd>${esc(h.runtime?.state ?? '—')} ${esc(h.runtime?.detail ?? '')}</dd>
          <dt>负载</dt><dd>运行 ${esc(detail.state?.load?.running ?? 0)} · 排队 ${esc(detail.state?.load?.queued ?? 0)} · 上限 ${esc(detail.state?.load?.maxWorkers ?? '—')}</dd>
          <dt>错误</dt><dd>${esc(Object.entries(detail.state?.errors ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ') || '无')}</dd></dl>`
        $('cfg-sources').innerHTML = states.length
          ? `<table><thead><tr><th>来源</th><th>状态</th><th>接收</th><th>过滤</th></tr></thead><tbody>
              ${states.map(s => `<tr><td class="mono">${esc(s.id)}</td><td>${esc(s.state ?? '—')}</td>
                <td class="mono">${esc(s.stats?.received ?? '—')}</td><td class="mono">${esc(s.stats?.filtered ?? '—')}</td></tr>`).join('')}
            </tbody></table>`
          : ''
        const blocks = detail.settings?.blocks ?? {}
        $('cfg-settings').innerHTML = `<dl class="kv">
          <dt>评估</dt><dd>mode=${esc(blocks.eval?.value?.mode ?? '—')} · timeout=${esc(blocks.eval?.value?.timeoutSeconds ?? '—')}s</dd>
          <dt>执行器</dt><dd>maxWorkers=${esc(blocks.executor?.value?.maxWorkers ?? '—')}</dd>
          <dt>允许名单</dt><dd>${esc(JSON.stringify(blocks.policy?.value?.sources ?? {}))}</dd>
          <dt>策略版本</dt><dd>${esc(detail.settings?.policyVersion?.slice(0, 12) ?? '—')}</dd></dl>
          <pre style="margin-top:10px">${esc(JSON.stringify(blocks.executor?.value ?? {}, null, 2))}</pre>`
      }
    } catch (error) {
      $('s-status').textContent = String(error.message)
    }
  }

  const renderChatSlots = () => {
    const chatValue = ui.feishuChatValue ?? $('s-chat')?.value ?? ''
    const syncValue = ui.feishuSyncValue ?? $('s-sync')?.value ?? ''
    const chatSlot = $('s-chat-slot')
    const syncSlot = $('s-sync-slot')
    if (chatSlot) chatSlot.innerHTML = feishuChatField('s-chat', chatValue, false)
    if (syncSlot) syncSlot.innerHTML = feishuChatField('s-sync', syncValue, true)
    bindDropdowns()
    $('s-chat')?.addEventListener('change', event => { ui.feishuChatValue = event.target.value })
    $('s-sync')?.addEventListener('change', event => { ui.feishuSyncValue = event.target.value })
  }

  const loadChats = async () => {
    if (ui.feishuChats?.length && !ui.feishuChatError) return
    try {
      const result = await api('/api/feishu/chats')
      ui.feishuChats = result.ok ? result.chats : []
      ui.feishuChatError = result.ok ? null : (result.error || '读取群列表失败')
    } catch (error) {
      ui.feishuChats = []
      ui.feishuChatError = error.message
    }
    renderChatSlots()
  }
  $('s-chat-refresh')?.addEventListener('click', async event => {
    const button = event.currentTarget
    button.disabled = true
    ui.feishuChats = null
    ui.feishuChatError = null
    await loadChats()
    button.disabled = false
    toast(ui.feishuChats?.length ? `读到 ${ui.feishuChats.length} 个群` : (ui.feishuChatError || '没读到群'), !ui.feishuChats?.length)
  })
  loadChats()

  $('s-save-alias')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const alias = $('s-alias').value.trim()
    busy(button, true)
    try {
      await api(`/api/profile/${profile.name}/alias`, { method: 'POST', body: JSON.stringify({ alias }) })
      toast(alias ? `别名已更新为「${alias}」` : '已清除别名')
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })

  $('s-save-github')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const repo = $('s-repo').value.trim()
    const allow = $('s-allow').value.trim()
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return toast('仓库要写成 owner/name', true)
    busy(button, true)
    setProfileBusy(profile.name, '保存并重启中…')
    try {
      await api(`/api/profile/${profile.name}/source`, { method: 'POST', body: JSON.stringify({
        id: 'github',
        value: { enabled: true, config: {
          repository: repo,
          cli: `${overview?.runtime ?? ''}/bin/gh-agent`,
          pollSeconds: 60, failuresBeforeError: 3,
          observeIssues: false, observePulls: false, observeComments: false, observeCi: false,
        } },
        meta: { repo, allow },
      }) })
      // Keep the allowlist in step with the form.
      const view = await api(`/api/profile/${profile.name}/detail`).catch(() => undefined)
      details[profile.name] = view
      toast('GitHub 来源已保存，服务已重启')
      await loadSource()
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { setProfileBusy(profile.name, null); busy(button, false) }
  })

  $('s-save-feishu')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const on = $('s-feishu-on').checked
    const chatId = ($('s-chat')?.value ?? '').trim()
    const syncChat = ($('s-sync')?.value ?? '').trim()
    const allGroups = $('s-all-groups')?.checked === true
    // A chat is required: "any chat" makes every profile receive the same @mention.
    if (on && !chatId && !allGroups) return toast('请先选择群，或勾选「接收所有群的 @」', true)
    if (on && chatId && !/^oc_[A-Za-z0-9]+$/.test(chatId)) return toast('群 chat id 要以 oc_ 开头', true)
    if (syncChat && !/^oc_[A-Za-z0-9]+$/.test(syncChat)) return toast('名单同步群要以 oc_ 开头', true)
    busy(button, true)
    setProfileBusy(profile.name, on ? '保存并重启中…' : '关闭飞书中…')
    try {
      await api(`/api/profile/${profile.name}/source`, { method: 'POST', body: JSON.stringify({
        id: 'feishu',
        feishuRow: on,
        value: { enabled: true, config: {
          cli: `${overview?.runtime ?? ''}/bin/lark-bot`,
          chats: on && chatId ? [{ chatId, name: $('s-chat-name').value.trim(), listen: $('s-listen').value }] : [],
          directMessages: false,
          otherChats: on && allGroups ? 'mentions' : 'none',
        } },
        meta: { feishu: on ? {
          chatId: chatId || null, name: $('s-chat-name').value.trim(),
          listen: $('s-listen').value, syncChat: syncChat || null,
          otherChats: allGroups ? 'mentions' : 'none',
        } : null },
      }) })
      // syncChat lives in the Policy block, not the source config.
      if (on) {
        await api(`/api/profile/${profile.name}/feishu-sync`, {
          method: 'POST', body: JSON.stringify({ syncChat }),
        }).catch(error => toast(`名单同步设置失败：${error.message}`, true))
      }
      toast(on ? '飞书来源已保存，服务已重启' : '飞书来源已关闭')
      await loadSource()
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { setProfileBusy(profile.name, null); busy(button, false) }
  })

  $('s-check')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    const box = $('s-doctor')
    box.innerHTML = '<div class="skeleton">检查中…</div>'
    try {
      const result = await api(`/api/profile/${profile.name}/doctor`)
      box.innerHTML = `<div class="row" style="margin:10px 0">
          <span class="tag ok">通过 ${result.summary.ok}</span>
          <span class="tag warn">注意 ${result.summary.warn}</span>
          <span class="tag fail">失败 ${result.summary.fail}</span></div>
        ${result.checks.map(check => `<div class="check ${check.status}">
          <span class="dot ${check.status === 'ok' ? 'ok' : check.status === 'warn' ? 'warn' : 'fail'}"></span>
          <span class="title">${esc(check.title)}</span>
          <span class="detail">${esc(check.detail)}</span>
          ${check.hint ? `<span class="hint">${esc(check.hint)}</span>` : ''}
        </div>`).join('')}`
    } catch (error) { box.innerHTML = `<div class="muted">${esc(error.message)}</div>` } finally { busy(button, false) }
  })

  document.querySelectorAll('#pm-mode button').forEach(button => button.addEventListener('click', () => {
    ui.manageModelMode[profile.name] = button.dataset.pmMode
    render()
  }))
  $('pm-provider')?.addEventListener('change', () => {
    $('pm-model-slot').innerHTML = modelField('pm-model', $('pm-provider').value, '')
    bindDropdowns()
  })
  $('pm-save-model')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const mode = ui.manageModelMode[profile.name] ?? (profile.model?.provider ? 'custom' : 'inherit')
    const provider = mode === 'custom' ? ($('pm-provider')?.value ?? '') : ''
    const model = mode === 'custom' ? ($('pm-model')?.value ?? '').trim() : ''
    if (mode === 'custom' && (!provider || !model)) return toast('单独指定模型时，provider 和 model 都要填', true)
    busy(button, true)
    try {
      await api(`/api/profile/${profile.name}/model`, { method: 'POST', body: JSON.stringify({ provider, model }) })
      markPendingRestart([profile.name], '模型配置已修改')
      toast('模型配置已保存，重启服务后生效')
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })

  loadSource()
}

/* ---------- bootstrap / platform ---------- */

function viewBootstrap(platform) {
  if (!platform) return '<div class="skeleton">正在检测平台…</div>'
  const shared = catalog?.providers?.default ?? overview?.models
  const modelReady = Boolean(shared?.provider && shared?.model)
  const ghReady = identities?.github?.loggedIn === true
  const fsReady = identities?.feishu?.botReady === true
  const profCount = (overview?.profiles ?? []).length
  const dlCount = downloaded().length
  const binTags = (platform.binaries ?? []).map(b =>
    `<span class="tag ${b.ok ? 'ok' : 'warn'}">${esc(b.bin)} ${b.ok ? '✓' : '未装'}</span>`).join(' ')
  const guideSteps = [
    {
      done: Boolean(platform.inWsl || platform.platform === 'linux'),
      title: '准备 WSL2 / Linux 运行环境',
      detail: platform.inWsl ? `当前运行在 WSL（${platform.distro || 'Linux'}）` : `当前平台：${platform.platform}`,
      action: '',
    },
    {
      done: Boolean(platform.steps?.find(s => s.id === 'node')?.done),
      title: '安装独立运行时与工具链',
      detail: binTags || '运行 bash bin/init 自动安装到 toolchain/',
      raw: true,
      action: '',
    },
    {
      done: modelReady,
      title: '配置共享默认模型与 API Key',
      detail: modelReady ? `当前默认：${shared.provider} / ${shared.model}` : '尚未设置默认模型或密钥，创建 profile 后无法执行任务',
      action: '<a class="btn sm" href="#/g/models">去配置模型</a>',
    },
    {
      done: ghReady,
      title: '登录机器人身份（GitHub 必选 / 飞书可选）',
      detail: identities
        ? `GitHub：${ghReady ? `已登录 ${identities.github.login}` : '未登录'} · 飞书：${fsReady ? '已就绪' : '未就绪（可选）'}`
        : '点击右侧按钮检查并登录机器人账号',
      action: '<a class="btn sm" href="#/g/identity">去配置身份</a>',
    },
    {
      done: dlCount > 0,
      title: '准备本地插件库',
      detail: `已下载 ${dlCount} 个插件，新建 profile 时可直接勾选安装`,
      action: '<a class="btn sm" href="#/g/plugins">管理插件</a>',
    },
    {
      done: profCount > 0,
      title: '创建并启动第一个 profile',
      detail: profCount ? `已有 ${profCount} 个 profile` : '为每个代码仓库创建独立 profile（独立端口、状态库与基线仓库）',
      action: profCount ? '<a class="btn sm" href="#/g/overview">去总览</a>' : '<a class="btn sm primary" href="#/g/new">新建 profile</a>',
    },
  ]
  const doneCount = guideSteps.filter(s => s.done).length
  const root = platform.runtime || '~/.dsh-super-agent-manager'
  const cmds = [
    {
      title: '首次安装（Windows 管理员 PowerShell + WSL）',
      code: `# 1. Windows 管理员 PowerShell 安装 WSL2（如已安装可跳过）\nwsl --install -d Ubuntu-22.04\n\n# 2. 进入 WSL，初始化独立运行根与工具链（幂等，可重复执行）\nbash bin/init`,
    },
    {
      title: '日常启动 / 改代码后重新部署',
      code: `# 同步 web/ 并在 tmux 后台重启管理台（默认端口 3090）\nbash run.sh\n\n# 只刷新 web/ 与 bin/ shim，不重装工具链\nbash bin/init --upgrade`,
    },
    {
      title: '按需补装飞书 CLI（仅启用飞书来源时需要）',
      code: `${root}/toolchain/node/bin/npm install --global --prefix ${root}/toolchain/lark @larksuite/cli`,
    },
  ]
  const dirs = [
    ['config/', '全局配置：config.json、env.local（API 密钥）、models.patch.yml（共享模型）'],
    ['data/projects/<name>/', '每个 profile 的独立数据：project.json、machine.patch.yml、repo/（基线仓库）、state/'],
    ['dsh-home/', '独立隔离的 DSH_HOME（profiles、插件依赖与运行状态）'],
    ['logs/', '管理台日志 manager.log（排查慢请求与报错）'],
    ['_archive/removed-profiles/', '已删除 profile 的自动归档目录，可在「环境检查」页按天数清理'],
  ]
  return `
    ${tiles([
      { k: '上手进度', v: `${doneCount} / ${guideSteps.length}`, d: doneCount === guideSteps.length ? '全部就绪' : '按下方清单完成' },
      { k: '运行平台', v: platform.inWsl ? `WSL${platform.distro ? ` · ${platform.distro}` : ''}` : platform.platform, d: platform.inWsl ? '可直接管理 profile' : '需要 WSL2' },
      { k: 'Node', v: platform.checks.find(c => c.id === 'node')?.value ?? '—', d: '工具链自带' },
      { k: 'Windows 互通', v: platform.checks.find(c => c.id === 'windows-interop')?.value ?? '—', d: '内置纯 Node 解压' },
    ])}
    <div class="card">
      <h2>从零到就绪（上手清单）</h2>
      <table><thead><tr><th>状态</th><th>步骤</th><th>当前情况</th><th></th></tr></thead><tbody>
        ${guideSteps.map((step, index) => `<tr>
          <td>${step.done ? '<span class="tag ok">已完成</span>' : `<span class="tag">第 ${index + 1} 步</span>`}</td>
          <td>${esc(step.title)}</td>
          <td class="muted">${step.raw ? step.detail : esc(step.detail)}</td>
          <td style="text-align:right">${step.action}</td></tr>`).join('')}
      </tbody></table>
    </div>
    <div class="card">
      <h2>常用命令</h2>
      ${cmds.map(item => `
        <div style="margin-bottom:12px">
          <div class="row" style="margin-bottom:6px">
            <span class="muted" style="font-size:12px">${esc(item.title)}</span>
            <span style="flex:1"></span>
            <button class="sm" data-copy="${esc(item.code)}">复制</button>
          </div>
          <pre>${esc(item.code)}</pre>
        </div>`).join('')}
    </div>
    <div class="card">
      <div class="card-head">
        <h2>运行目录速查</h2>
        <span class="spacer"></span>
        <button class="sm" data-copy="${esc(root)}">复制根目录路径</button>
      </div>
      <div class="muted mono" style="font-size:12px;margin-bottom:10px">${esc(root)}</div>
      <dl class="kv">
        ${dirs.map(([dir, desc]) => `<dt class="mono">${esc(dir)}</dt><dd style="font-family:var(--dsw-font-family)">${esc(desc)}</dd>`).join('')}
      </dl>
    </div>`
}

/* ---------- in-app dialogs (the WebView has no window.confirm/prompt) ---------- */

/** Polls /api/overview until the profile reports ready (or gives up). */
async function waitForProfile(name, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const data = await api('/api/overview')
      overview = data
      const profile = (data.profiles ?? []).find(item => item.name === name)
      if (profile?.health?.state === 'ready') { await render(); return true }
    } catch { /* keep polling */ }
    await new Promise(resolve => setTimeout(resolve, 2500))
  }
  await render()
  return false
}

/**
 * Opens a modal prompt and resolves with the entered text, or null when cancelled.
 * Never used for secrets: this is a confirmation gate.
 */
function askText({ title, message, placeholder = '', confirmLabel = '确认', danger = false }) {
  return new Promise(resolve => {
    ui.dialog = { kind: 'text', title, message, placeholder, confirmLabel, danger, resolve, value: '' }
    render()
  })
}

/** Opens a yes/no modal and resolves true/false. */
function askConfirm({ title, message, confirmLabel = '确认', danger = false }) {
  return new Promise(resolve => {
    ui.dialog = { kind: 'confirm', title, message, confirmLabel, danger, resolve }
    render()
  })
}

function closeDialog(result) {
  const dialog = ui.dialog
  ui.dialog = null
  render()
  dialog?.resolve?.(result)
}

function dialogView() {
  const dialog = ui.dialog
  if (!dialog) return ''
  return `<div class="modal open" id="dialog">
    <div class="modal-card" style="width:min(460px, calc(100vw - 40px))">
      <div class="modal-head"><h2>${esc(dialog.title)}</h2><span style="flex:1"></span>
        <button class="icon-btn" data-dialog-cancel title="关闭">✕</button></div>
      <div class="modal-body">
        <p class="muted" style="margin:0">${esc(dialog.message)}</p>
        ${dialog.kind === 'text' ? `<input id="dialog-input" value="${esc(dialog.value ?? '')}" placeholder="${esc(dialog.placeholder)}">` : ''}
      </div>
      <div class="modal-foot">
        <button data-dialog-cancel>取消</button>
        <button class="${dialog.danger ? 'danger' : 'primary'}" id="dialog-ok">${esc(dialog.confirmLabel)}</button>
      </div>
    </div>
  </div>`
}

function bindDialog() {
  const dialog = ui.dialog
  if (!dialog) return
  const input = $('dialog-input')
  const ok = () => {
    if (dialog.kind === 'text') {
      const value = input?.value.trim() ?? ''
      if (!value) return toast('请输入内容', true)
      closeDialog(value)
    } else closeDialog(true)
  }
  $('dialog-ok')?.addEventListener('click', ok)
  document.querySelectorAll('[data-dialog-cancel]').forEach(button =>
    button.addEventListener('click', () => closeDialog(dialog.kind === 'text' ? null : false)))
  input?.addEventListener('keydown', event => { if (event.key === 'Enter') ok() })
  input?.focus()
}

/* ---------- project views ---------- */

function viewProject(profile, page) {
  if (!profile) return '<div class="card">这个 profile 不存在了，刷新试试。</div>'
  const health = profile.health ?? {}
  if (page === 'source' || page === 'config') return viewSource(profile)
  if (page === 'panel') {
    return profile.panelUrl
      ? `<iframe class="frame" data-profile="${esc(profile.name)}" data-url="${esc(profile.panelUrl)}" src="${esc(profile.panelUrl)}" title="${esc(profile.name)} 面板"></iframe>`
      : '<div class="card">没有可用的面板 token：先启动一次服务。</div>'
  }
  if (page === 'logs') {
    return `<div class="card">
      <div class="row" style="margin-bottom:10px">
        <h2 style="margin:0">启动日志</h2>
        <div id="log-file-slot" style="width:280px;max-width:100%">${dropdown('log-file-sel', ui.logFile || '', (ui.logFiles ?? []).map(f => ({ value: f, label: f })), '最新日志')}</div>
        <input id="log-filter" value="${esc(ui.logFilter)}" placeholder="筛选关键词" style="width:160px">
        <button id="log-errors-only" class="toggle${ui.logErrorsOnly ? ' active' : ''}">仅看错误</button>
        <button id="log-auto" class="toggle${ui.logAuto ? ' active' : ''}">自动刷新 (3s)</button>
        <span style="flex:1"></span>
        <button id="log-copy">复制</button>
        <button id="log-reload">刷新</button>
      </div>
      <pre id="log-body">加载中…</pre></div>`
  }
  return `
    ${tiles([
      { k: 'runtime', v: health.state ?? 'unknown', d: health.detail ?? '' },
      { k: 'github', v: health.github ?? '—', d: '来源轮询' },
      { k: 'feishu', v: health.feishu ?? (profile.feishu ? '未就绪' : '未启用'), d: '长连接事件' },
      { k: '工单', v: String(health.running ?? 0), d: health.paused ? '处理已暂停' : '运行中' },
    ])}
    <div class="card">
      <h2>服务与插件</h2>
      <div class="row">
        <button data-act="start" data-name="${esc(profile.name)}">启动</button>
        <button data-act="restart" data-name="${esc(profile.name)}">重启</button>
        <button data-act="stop" data-name="${esc(profile.name)}">停止</button>
        <button data-act="plugins" data-name="${esc(profile.name)}">同步已下载插件</button>
        <span class="muted">当前 ${esc(health.state ?? 'unknown')}</span>
      </div>
    </div>
    <div class="card">
      <h2>项目信息</h2>
      <dl class="kv">
        ${profile.alias ? `<dt>别名</dt><dd>${esc(profile.alias)}</dd>` : ''}
        <dt>profile</dt><dd>${esc(profile.name)}</dd>
        <dt>端口</dt><dd>${esc(profile.port ?? '—')}</dd>
        <dt>仓库</dt><dd>${esc(profile.repo ?? '未登记')}</dd>
        <dt>基线分支</dt><dd>${esc(profile.branch ?? '—')}</dd>
        <dt>允许名单</dt><dd>${esc(profile.allow ?? '—')}</dd>
        <dt>基线 clone</dt><dd>${esc(details[profile.name]?.clone ?? '—')}</dd>
        <dt>依赖 / bundle</dt><dd>${profile.plugins} / ${profile.bundles}</dd>
        ${profile.model?.provider ? `<dt>独立模型</dt><dd>${esc(profile.model.provider)} / ${esc(profile.model.model ?? '')}</dd>` : ''}
        ${health.master ? `<dt>主会话</dt><dd>${esc(health.master)}</dd>` : ''}
      </dl>
      <div class="row" style="margin-top:14px">
        <a class="btn primary" href="#/p/${esc(profile.name)}/panel">查看面板</a>
        <a class="btn" href="#/p/${esc(profile.name)}/source">配置来源与模型</a>
        <a class="btn" href="#/p/${esc(profile.name)}/logs">看日志</a>
      </div>
    </div>`
}

/* ---------- binders ---------- */

function bindGlobalHandlers() {
  document.querySelectorAll('[data-go]').forEach(el => el.addEventListener('click', event => {
    if (event.target.closest('[data-act]')) return
    const target = event.target.closest('[data-go]')
    if (target && event.target.closest('button') && event.target.closest('button').dataset.go) return go(event.target.closest('button').dataset.go)
    go(el.dataset.go)
  }))
  document.querySelectorAll('[data-dismiss-restart]').forEach(btn => btn.addEventListener('click', () => {
    clearPendingRestart()
    render()
  }))
}

async function refreshCatalog() {
  catalog = await api('/api/catalog')
}

function bindPlugins() {
  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => {
    ui.pluginTab = button.dataset.tab
    render()
  }))

  // The market tab should have content the moment it opens, not only after a search.
  if (ui.pluginTab === 'market' && ui.marketResults === null && !ui.marketBusy) {
    ui.marketBusy = true
    render()
    api('/api/market?q=&limit=40')
      .then(result => { ui.marketResults = result })
      .catch(error => { ui.marketResults = { results: [], total: 0, errors: [error.message] } })
      .finally(() => { ui.marketBusy = false; render() })
    return
  }

  const search = async () => {
    ui.marketQuery = $('mk-q').value.trim()
    ui.marketBusy = true
    await render()
    try {
      ui.marketResults = await api(`/api/market?q=${encodeURIComponent(ui.marketQuery)}&limit=40`)
    } catch (error) {
      toast(error.message, true)
      ui.marketResults = { results: [], total: 0, errors: [error.message] }
    } finally {
      ui.marketBusy = false
      await render()
    }
  }
  $('mk-search')?.addEventListener('click', search)
  $('mk-q')?.addEventListener('keydown', event => { if (event.key === 'Enter') $('mk-search').click() })

  $('mk-indexes')?.addEventListener('click', () => {
    const panel = $('mk-index-panel')
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none'
  })
  $('mk-index-save')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try {
      const indexes = $('mk-index-input').value.split(',').map(text => text.trim()).filter(Boolean)
      await api('/api/catalog/market', { method: 'POST', body: JSON.stringify({ indexes }) })
      await refreshCatalog()
      ui.marketResults = null
      toast(`已保存 ${indexes.length} 个索引`)
      await render()
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })
  $('mk-index-reset')?.addEventListener('click', async () => {
    try {
      await api('/api/catalog/market', { method: 'POST', body: JSON.stringify({ indexes: [catalog.defaultIndex] }) })
      await refreshCatalog()
      toast('已恢复默认索引')
      await render()
    } catch (error) { toast(error.message, true) }
  })

  document.querySelectorAll('[data-dl]').forEach(button => button.addEventListener('click', async () => {
    const spec = button.dataset.dl
    busy(button, true)
    try {
      const result = await api('/api/plugin/download', { method: 'POST', body: JSON.stringify({ specs: [spec], source: 'market' }) })
      if (!result.ok) {
        toast(result.rejected.map(item => item.error).join('; '), true)
      } else {
        toast(`已下载 ${spec}${result.warnings?.length ? `（${result.warnings.join('; ')}）` : ''}`)
        await refreshCatalog()
        ui.marketResults?.results.forEach(item => { if (item.spec === spec) item.downloaded = true })
        await render()
      }
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  }))

  const addManual = async () => {
    const spec = $('dl-spec').value.trim()
    if (!spec) return
    const box = $('dl-check')
    box.textContent = '校验中…'
    try {
      const check = await api('/api/plugin/validate', { method: 'POST', body: JSON.stringify({ specs: [spec] }) })
      const first = check.checks[0]
      if (!first.ok) { box.textContent = `✗ ${first.error}`; return }
      box.textContent = `✓ ${first.name}@${first.version}${first.note ? ` · 注意：${first.note}` : ''}，开始下载…`
      const result = await api('/api/plugin/download', { method: 'POST', body: JSON.stringify({ specs: [spec], source: 'manual' }) })
      if (!result.ok) { box.textContent = `✗ ${result.rejected.map(item => item.error).join('; ')}`; return }
      box.textContent = `✓ 已下载 ${first.name}${result.warnings?.length ? ` · ${result.warnings.join('; ')}` : ''}`
      await refreshCatalog()
      await render()
    } catch (error) { box.textContent = `✗ ${error.message}`; toast(error.message, true) }
  }
  $('dl-add')?.addEventListener('click', addManual)
  $('dl-spec')?.addEventListener('keydown', event => { if (event.key === 'Enter') $('dl-add').click() })

  // Archive upload: a styled picker instead of the native file input.
  $('dl-pick')?.addEventListener('click', () => $('dl-file')?.click())
  $('dl-file')?.addEventListener('change', () => {
    const file = $('dl-file').files?.[0]
    const label = $('dl-filename')
    const upload = $('dl-upload')
    if (!file) {
      label.textContent = '未选择文件'
      label.classList.remove('picked')
      upload.disabled = true
      return
    }
    label.textContent = `${file.name} · ${(file.size / 1024).toFixed(0)} KB`
    label.classList.add('picked')
    upload.disabled = false
  })

  $('dl-upload')?.addEventListener('click', async event => {
    const file = $('dl-file')?.files?.[0]
    if (!file) return toast('先选择一个 .zip 或 .tar.gz', true)
    const button = event.currentTarget
    const box = $('dl-check')
    busy(button, true)
    box.textContent = `上传 ${file.name}（${(file.size / 1024).toFixed(0)} KB）…`
    try {
      const response = await fetch(`/api/plugin/upload?filename=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file,
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result.ok === false) {
        const reason = result.error ?? (result.rejected ?? []).map(item => item.error).join('; ') ?? '上传失败'
        box.textContent = `✗ ${reason}`
        return
      }
      box.textContent = `✓ 解压 ${result.files} 个文件（${result.format}），已注册 ${result.name}@${result.version}`
        + `${result.isDshPlugin ? '' : ' · 注意：package.json 没有 dsh 字段'}`
      await refreshCatalog()
      await render()
    } catch (error) { box.textContent = `✗ ${error.message}` } finally { busy(button, false) }
  })

  document.querySelectorAll('[data-dlremove]').forEach(button => button.addEventListener('click', async () => {
    const name = button.dataset.dlremove
    const yes = await askConfirm({
      title: `移除 ${name}`,
      message: '会从本地插件库（plugin-store）里删掉它，已装到 profile 里的不受影响。',
      confirmLabel: '移除', danger: true,
    })
    if (!yes) return
    busy(button, true)
    try {
      await api('/api/plugin/remove', { method: 'POST', body: JSON.stringify({ name }) })
      toast(`已移除 ${name}`)
      await refreshCatalog()
      await render()
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  }))
}

/* ---------- remote model picker ---------- */

function bindModelPicker() {
  const draft = ui.providerDraft
  const picker = draft?.picker
  if (!picker) return
  const existing = new Set(draft.models ?? [])
  const selected = picker.selected ?? (picker.selected = new Set(existing))
  const countEl = $('pick-count')

  const sync = () => {
    if (countEl) countEl.textContent = String(selected.size)
    document.querySelectorAll('#pick-list .plugin-row').forEach(row => {
      const input = row.querySelector('.pick-item')
      row.classList.toggle('picked', input.checked && !input.disabled)
    })
  }
  document.querySelectorAll('.pick-item').forEach(input => input.addEventListener('change', () => {
    if (input.checked) selected.add(input.value)
    else selected.delete(input.value)
    sync()
  }))
  $('pick-q')?.addEventListener('input', () => {
    const needle = $('pick-q').value.trim().toLowerCase()
    document.querySelectorAll('#pick-list .plugin-row').forEach(row => {
      const name = row.querySelector('.pname').textContent.toLowerCase()
      row.style.display = !needle || name.includes(needle) ? '' : 'none'
    })
  })
  $('pick-all')?.addEventListener('click', () => {
    document.querySelectorAll('#pick-list .plugin-row').forEach(row => {
      if (row.style.display === 'none') return
      const input = row.querySelector('.pick-item')
      if (input.disabled) return
      input.checked = true
      selected.add(input.value)
    })
    sync()
  })
  $('pick-none')?.addEventListener('click', () => {
    document.querySelectorAll('#pick-list .plugin-row').forEach(row => {
      if (row.style.display === 'none') return
      const input = row.querySelector('.pick-item')
      if (input.disabled) return
      input.checked = false
      selected.delete(input.value)
    })
    sync()
  })
  document.querySelectorAll('[data-picker-back]').forEach(button => button.addEventListener('click', () => {
    delete ui.providerDraft.picker
    render()
  }))
  $('pick-apply')?.addEventListener('click', () => {
    // Merge the chosen ids into the draft, keeping order and never duplicating.
    const merged = [...(ui.providerDraft.models ?? [])]
    for (const model of selected) if (!merged.includes(model)) merged.push(model)
    ui.providerDraft.models = merged
    delete ui.providerDraft.picker
    render()
    toast(`已回填 ${selected.size} 个模型，记得保存`)
  })
}

function bindModels() {
  if (ui.providerDraft?.picker) { bindModelPicker(); return }
  $('m-save')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const provider = $('m-provider').value
    const model = $('m-model').value.trim()
    if (!provider || !model) return toast('provider 和模型都要选', true)
    busy(button, true)
    try {
      const result = await api('/api/models', { method: 'POST', body: JSON.stringify({ provider, model }) })
      toast(`已保存 ${result.provider} / ${result.model}${restartNote(result)}`)
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })
  // Choosing another provider swaps the model control for that provider's models.
  $('m-provider')?.addEventListener('change', () => {
    $('m-model-slot').innerHTML = modelField('m-model', $('m-provider').value, '')
    bindDropdowns()
  })

  $('p-new')?.addEventListener('click', () => {
    ui.providerDraft = { mode: 'new', name: '', displayName: '', baseURL: '', apiKeyEnv: '', api: 'openai-completions', models: [] }
    render()
  })

  document.querySelectorAll('[data-provider-edit]').forEach(button => button.addEventListener('click', () => {
    const name = button.dataset.providerEdit
    const provider = (catalog?.providers?.providers ?? []).find(item => item.name === name)
    ui.providerDraft = {
      mode: 'edit', name,
      displayName: provider?.displayName ?? name,
      baseURL: provider?.baseURL ?? '',
      apiKeyEnv: provider?.apiKeyEnv ?? '',
      api: provider?.api ?? 'openai-completions',
      models: [...(provider?.models ?? [])],
      keyConfigured: provider?.keyConfigured === true,
    }
    render()
  }))

  document.querySelectorAll('[data-provider-remove]').forEach(button => button.addEventListener('click', async () => {
    const name = button.dataset.providerRemove
    const yes = await askConfirm({
      title: `删除 provider ${name}`,
      message: '会从共享模型层 models.patch.yml 里移除它，相关 profile 会被重启。',
      confirmLabel: '删除', danger: true,
    })
    if (!yes) return
    busy(button, true)
    try {
      const removed = await api('/api/provider/remove', { method: 'POST', body: JSON.stringify({ name }) })
      toast(`已删除 ${name}${restartNote(removed)}`)
      await refreshCatalog()
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  }))

  document.querySelectorAll('[data-modal-close]').forEach(button => button.addEventListener('click', () => {
    ui.providerDraft = null
    render()
  }))

  $('p-add-model')?.addEventListener('click', () => {
    const rows = $('p-model-rows')
    if (rows.querySelector('.muted')) rows.innerHTML = ''
    const row = document.createElement('div')
    row.className = 'model-row'
    row.innerHTML = `<input class="p-model" placeholder="模型 ID"><button class="icon-btn danger" data-model-remove title="删除这一行">${icon('trash', 14)}</button>`
    row.querySelector('[data-model-remove]').addEventListener('click', () => {
      row.remove()
      if (!rows.querySelector('.model-row')) rows.innerHTML = '<div class="muted" style="font-size:12px">还没有模型，添加一行或从远端加载</div>'
    })
    rows.append(row)
    row.querySelector('input').focus()
  })

  document.querySelectorAll('[data-model-remove]').forEach(button => button.addEventListener('click', () => {
    button.closest('.model-row')?.remove()
  }))

  $('p-load-models')?.addEventListener('click', async event => {
    const button = event.currentTarget
    // Copy what is on screen into the draft first: opening the picker re-renders the modal.
    const draft = ui.providerDraft
    draft.displayName = $('p-display').value.trim()
    draft.baseURL = $('p-base').value.trim()
    draft.apiKeyEnv = $('p-keyenv').value.trim()
    draft.api = $('p-api').value
    draft.key = $('p-key').value
    draft.models = [...new Set([...document.querySelectorAll('.p-model')].map(input => input.value.trim()).filter(Boolean))]

    busy(button, true)
    try {
      const result = await api('/api/provider/models', { method: 'POST', body: JSON.stringify({
        baseURL: draft.baseURL, apiKeyEnv: draft.apiKeyEnv, key: draft.key, api: draft.api,
      }) })
      const source = { form: '表单里的密钥', 'env.local': 'env.local', none: '没有可用密钥' }[result.keySource] ?? result.keySource
      if (!result.models.length) {
        toast(`拉取失败（密钥来源：${source}）${result.errors?.length ? `：${result.errors[0]}` : ''}`, true)
        return
      }
      draft.picker = { models: result.models, selected: new Set() }
      render()
      toast(`远端返回 ${result.models.length} 个模型（密钥来源：${source}），选择后回填`)
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })

  $('p-save')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try {
      const provider = {
        name: $('p-name').value.trim(),
        displayName: $('p-display').value.trim() || $('p-name').value.trim(),
        baseURL: $('p-base').value.trim(),
        apiKeyEnv: $('p-keyenv').value.trim(),
        api: $('p-api').value,
        models: [...new Set([...document.querySelectorAll('.p-model')].map(input => input.value.trim()).filter(Boolean))],
      }
      const saved = await api('/api/provider', { method: 'POST', body: JSON.stringify({ provider, key: $('p-key').value.trim() }) })
      toast(`已保存 provider ${provider.name}${restartNote(saved)}`)
      ui.providerDraft = null
      await refreshCatalog()
      await load({ silent: true })
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })
}

function bindDoctor() {
  document.querySelectorAll('[data-env-tab]').forEach(button => button.addEventListener('click', async () => {
    ui.envTab = button.dataset.envTab
    if (ui.envTab === 'bootstrap') {
      const tasks = []
      if (!platform) tasks.push(api('/api/platform').then(r => { platform = r }).catch(e => toast(e.message, true)))
      if (!identities) tasks.push(api('/api/identity').then(r => { identities = r }).catch(() => {}))
      if (tasks.length) { render(); await Promise.all(tasks) }
    }
    render()
  }))
  document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', () => {
    copyText(button.dataset.copy, '已复制')
  }))
  if (ui.envTab !== 'doctor' || !doctor) return
  $('doctor-again')?.addEventListener('click', async event => {
    const button = event.currentTarget
    busy(button, true)
    try { doctor = await api('/api/doctor'); render() } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  })
  document.querySelectorAll('[data-prune-archive]').forEach(button => button.addEventListener('click', async () => {
    const yes = await askConfirm({
      title: '清理 7 天前归档',
      message: '会永久删除 _archive/removed-profiles/ 中超过 7 天的已删除 profile 归档目录。',
      confirmLabel: '清理', danger: true,
    })
    if (!yes) return
    busy(button, true)
    try {
      const result = await api('/api/archive/prune', { method: 'POST', body: JSON.stringify({ days: 7 }) })
      toast(`已清理 ${result.removed} 个旧归档，保留 ${result.kept} 个`)
      doctor = await api('/api/doctor')
      render()
    } catch (error) { toast(error.message, true) } finally { busy(button, false) }
  }))
}

function bindNew() {
  const syncPicked = () => {
    ui.pluginsTouched = true
    ui.newPlugins = new Set([...document.querySelectorAll('.c-plugin:checked')].map(input => input.value))
    document.querySelectorAll('.plugin-row').forEach(row => row.classList.toggle('picked', row.querySelector('.c-plugin').checked))
    const counter = document.querySelector('.card h2 .count')
    if (counter && counter.textContent.includes('已选')) counter.textContent = `已选 ${ui.newPlugins.size} / ${downloaded().length}`
  }
  document.querySelectorAll('.c-plugin').forEach(input => input.addEventListener('change', syncPicked))
  $('c-all')?.addEventListener('click', () => { ui.pluginsTouched = true; document.querySelectorAll('.c-plugin').forEach(input => { if (!input.disabled) input.checked = true }); syncPicked() })
  $('c-none')?.addEventListener('click', () => { ui.pluginsTouched = true; document.querySelectorAll('.c-plugin').forEach(input => { if (!input.disabled) input.checked = false }); syncPicked() })
  $('c-filter')?.addEventListener('input', () => {
    const needle = $('c-filter').value.trim().toLowerCase()
    document.querySelectorAll('.plugin-row').forEach(row => {
      const name = row.querySelector('.pname').textContent.toLowerCase()
      row.style.display = !needle || name.includes(needle) ? '' : 'none'
    })
  })
  document.querySelectorAll('#c-mode button').forEach(button => button.addEventListener('click', () => {
    ui.newModelMode = button.dataset.mode
    render()
  }))
  $('c-provider')?.addEventListener('change', () => {
    $('c-model-slot').innerHTML = modelField('c-model', $('c-provider').value, '')
    bindDropdowns()
  })
  $('c-check-repo')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const repo = $('c-repo').value.trim()
    const box = $('c-repo-check')
    if (!repo) { box.textContent = '先填 owner/name'; return }
    busy(button, true)
    box.textContent = '检查中…'
    try {
      const result = await api('/api/github/check-repo', { method: 'POST', body: JSON.stringify({ repo }) })
      box.textContent = `${result.ok ? '✓' : '✗'} ${result.detail}`
    } catch (error) { box.textContent = `✗ ${error.message}` } finally { busy(button, false) }
  })

  $('c-create')?.addEventListener('click', async event => {
    const button = event.currentTarget
    const plugins = [...document.querySelectorAll('.c-plugin:checked')].map(input => input.value)
    const provider = $('c-provider')?.value ?? ''
    const model = $('c-model')?.value ?? ''
    if (ui.newModelMode === 'custom' && (!provider || !model.trim())) return toast('单独指定模型时，provider 和 model 都要填', true)
    const name = $('c-name').value.trim()
    busy(button, true)
    try {
      // Watched creation: the server returns an id immediately and we poll its steps.
      const started = await api('/api/profile/jobs', { method: 'POST', body: JSON.stringify({
        name, alias: $('c-alias')?.value.trim() || '', port: Number($('c-port').value), repo: $('c-repo').value.trim(),
        branch: $('c-branch').value.trim(), allow: $('c-allow').value.trim(),
        clone: $('c-clone')?.value.trim() || '',
        plugins, provider: ui.newModelMode === 'custom' ? provider : '', model: ui.newModelMode === 'custom' ? model.trim() : '',
      }) })
      ui.createJob = { id: started.id, name: name || 'profile', steps: [], status: 'running', log: '' }
      await render()
      const poll = async () => {
        const job = ui.createJob
        if (!job) return
        try {
          const state = await api(`/api/profile/jobs/${job.id}`)
          ui.createJob = { ...state, name: job.name }
          if (state.status === 'done') {
            toast(`${job.name} 创建完成`)
            await load({ silent: true })
            await render()
            return
          }
          if (state.status === 'failed' || state.status === 'unknown') {
            toast(`${job.name} 创建失败`, true)
            await load({ silent: true })
            await render()
            return
          }
          await render()
          ui.createTimer = setTimeout(poll, 1200)
        } catch { ui.createTimer = setTimeout(poll, 3000) }
      }
      ui.createTimer = setTimeout(poll, 800)
    } catch (error) {
      toast(error.message, true)
      ui.createJob = null
      await render()
    } finally { busy(button, false) }
  })

  $('create-back')?.addEventListener('click', async () => {
    clearTimeout(ui.createTimer)
    ui.createJob = null
    await render()
  })
}

/** Runs one profile-level action; shared by every button that carries data-act. */
async function runProfileAction(action, name, button) {
  if (ui.busyProfiles.has(name)) return
  const label = { start: '启动', stop: '停止', restart: '重启', remove: '删除', plugins: '同步插件' }[action] ?? action
  if (action === 'remove') {
    const typed = await askText({
      title: `删除 ${name}`,
      message: '会把 profile 与项目目录归档到 _archive/removed-profiles/。请输入 profile 名确认。',
      placeholder: name, confirmLabel: '删除', danger: true,
    })
    if (!typed) return
    if (button) busy(button, true)
    setProfileBusy(name, '删除中…')
    try {
      toast(`正在删除 ${name}…`)
      const result = await api(`/api/profile/${name}/remove`, { method: 'POST', body: JSON.stringify({ confirm: typed }) })
      clearPendingRestart(name)
      toast(`已归档：${result.archived}`)
      ui.busyProfiles.delete(name)
      await load({ silent: true })
      go('#/g/overview')
    } finally {
      ui.busyProfiles.delete(name)
      if (button) busy(button, false)
      render()
    }
    return
  }
  if (action === 'plugins') {
    if (button) busy(button, true)
    setProfileBusy(name, '同步插件中…')
    try {
      toast(`正在同步插件到 ${name}…`)
      const result = await api(`/api/profile/${name}/plugins`, { method: 'POST', body: JSON.stringify({}) })
      if (result.ok) markPendingRestart([name], '插件已同步')
      toast(result.ok ? `已同步 ${result.specs?.length ?? 0} 个插件，重启服务后生效` : '同步插件失败，看控制台输出', !result.ok)
      if (!result.ok && result.output) console.warn(result.output)
      ui.busyProfiles.delete(name)
      await load({ silent: true })
    } finally {
      ui.busyProfiles.delete(name)
      if (button) busy(button, false)
      render()
    }
    return
  }
  if (action === 'stop') {
    const yes = await askConfirm({
      title: `停止 ${name}`, message: '停止后工单不再处理，直到你重新启动。',
      confirmLabel: '停止', danger: true,
    })
    if (!yes) return
  }
  if (button) busy(button, true)
  setProfileBusy(name, `${label}中…`)
  try {
    toast(`正在${label} ${name}…`)
    const result = await api(`/api/profile/${name}/service`, { method: 'POST', body: JSON.stringify({ action }) })
    if (result.ok && (action === 'start' || action === 'restart')) clearPendingRestart(name)
    toast(`${label} ${result.ok ? '完成' : '失败'}${action === 'start' || action === 'restart' ? '，等待服务就绪…' : ''}`, !result.ok)
    if (!result.ok && result.output) console.warn(result.output)
    if (result.ok && (action === 'start' || action === 'restart')) await waitForProfile(name, 90_000)
    ui.busyProfiles.delete(name)
    await load({ silent: true })
  } finally {
    ui.busyProfiles.delete(name)
    if (button) busy(button, false)
    render()
  }
}

/** Delegated click handling: works for any [data-act] element, however it was rendered. */
function bindActions() {
  document.addEventListener('click', async event => {
    const target = event.target.closest('[data-act]')
    if (!target || target.disabled) return
    event.preventDefault()
    const action = target.dataset.act
    const name = target.dataset.name
    try {
      await runProfileAction(action, name, target)
    } catch (error) {
      toast(`${action} 失败：${error.message}`, true)
    }
  })
}

function bindProject(profile, page) {
  if (!profile || ui.busyProfiles.has(profile.name)) return
  // Actions are wired once, globally, through delegated clicks (see bindActions).
  if (page === 'source' || page === 'config') {
    bindSource(profile)
    return
  }

  if (page === 'logs') {
    const applyLogFilter = () => {
      const bodyEl = $('log-body')
      if (!bodyEl) return
      let lines = String(ui.logRaw || '').split('\n')
      if (ui.logErrorsOnly) {
        lines = lines.filter(line => /error|fail|exception|warn|20140|230027|99991663|invalid_client|errno/i.test(line))
      }
      const needle = (ui.logFilter || '').trim().toLowerCase()
      if (needle) lines = lines.filter(line => line.toLowerCase().includes(needle))
      bodyEl.textContent = lines.join('\n') || '（没有匹配的日志行）'
    }
    const loadLogs = async () => {
      try {
        const query = ui.logFile ? `?file=${encodeURIComponent(ui.logFile)}` : ''
        const result = await api(`/api/profile/${profile.name}/logs${query}`)
        ui.logRaw = result.tail || '（空）'
        const filesChanged = JSON.stringify(ui.logFiles) !== JSON.stringify(result.files ?? []) || ui.logFile !== (result.file ?? '')
        ui.logFiles = result.files ?? []
        ui.logFile = result.file ?? ''
        if (filesChanged && $('log-file-slot')) {
          $('log-file-slot').innerHTML = dropdown('log-file-sel', ui.logFile, ui.logFiles.map(f => ({ value: f, label: f })), '最新日志')
          bindDropdowns()
          $('log-file-sel')?.addEventListener('change', event => { ui.logFile = event.target.value; loadLogs() })
        }
        applyLogFilter()
      } catch (error) { if ($('log-body')) $('log-body').textContent = String(error.message) }
    }
    $('log-reload')?.addEventListener('click', loadLogs)
    $('log-copy')?.addEventListener('click', () => copyText($('log-body')?.textContent ?? '', '已复制日志'))
    $('log-filter')?.addEventListener('input', event => { ui.logFilter = event.target.value; applyLogFilter() })
    $('log-errors-only')?.addEventListener('click', event => {
      ui.logErrorsOnly = !ui.logErrorsOnly
      event.currentTarget.classList.toggle('active', ui.logErrorsOnly)
      applyLogFilter()
    })
    $('log-auto')?.addEventListener('click', event => {
      ui.logAuto = !ui.logAuto
      event.currentTarget.classList.toggle('active', ui.logAuto)
      clearInterval(ui.logTimer)
      if (ui.logAuto) ui.logTimer = setInterval(loadLogs, 3000)
    })
    $('log-file-sel')?.addEventListener('change', event => { ui.logFile = event.target.value; loadLogs() })
    clearInterval(ui.logTimer)
    if (ui.logAuto) ui.logTimer = setInterval(loadLogs, 3000)
    loadLogs()
  }
}

/* ---------- render ---------- */

async function render() {
  route = parseHash()
  if (!(route.kind === 'p' && route.page === 'logs')) { clearInterval(ui.logTimer); ui.logTimer = null }
  renderNav()
  const view = $('view')
  const previousScroll = view.scrollTop
  $('head-actions').innerHTML = ''
  view.classList.remove('plain')

  if (route.kind === 'g') {
    if (route.page === 'bootstrap') ui.envTab = 'bootstrap'
    const isEnv = route.page === 'doctor' || route.page === 'bootstrap'
    const titles = { overview: '总览', models: '共享模型', plugins: '插件', doctor: '环境', bootstrap: '环境', identity: '机器人身份', new: '新建 profile' }
    $('title').textContent = titles[route.page] ?? '总览'
    $('subtitle').textContent = ''
    if (isEnv && ui.envTab === 'doctor' && !doctor) {
      view.innerHTML = viewDoctor()
      try { doctor = await api('/api/doctor') } catch (error) { toast(error.message, true) }
    }
    if ((route.page === 'identity' || route.page === 'new') && (!identities || !identities.github?.loggedIn)) {
      if (route.page === 'identity' && !identities) view.innerHTML = viewIdentity(identities)
      try { identities = await api('/api/identity') } catch (error) { toast(error.message, true) }
    }
    if (isEnv && ui.envTab === 'bootstrap' && !platform) {
      view.innerHTML = viewDoctor()
      try { platform = await api('/api/platform') } catch (error) { toast(error.message, true) }
    }
    view.innerHTML = pendingBanner() + (route.page === 'models' ? viewModels()
      : route.page === 'plugins' ? viewPlugins()
      : isEnv ? viewDoctor()
      : route.page === 'identity' ? viewIdentity(identities)
      : route.page === 'new' ? viewNew()
      : viewOverview())
    bindDropdowns()
    if (route.page === 'models') bindModels()
    if (route.page === 'plugins') bindPlugins()
    if (isEnv) bindDoctor()
    if (route.page === 'identity') bindIdentity()
    if (route.page === 'new') bindNew()
    bindGlobalHandlers()
  } else {
    const profile = profileOf(route.name)
    const busyText = ui.busyProfiles.get(route.name)
    const titles = { overview: '概览', manage: '概览', source: '配置', config: '配置', panel: '面板', logs: '日志' }
    $('title').textContent = `${profileLabel(profile) || route.name} · ${titles[route.page] ?? ''}`
    $('subtitle').textContent = [profile?.alias ? route.name : '', profile?.port ? `http://127.0.0.1:${profile.port}` : ''].filter(Boolean).join(' · ')

    const headActions = $('head-actions')
    if (profile && route.page === 'panel') {
      if (profile.panelUrl) {
        const link = document.createElement('a')
        link.className = 'btn primary'
        link.href = profile.panelUrl
        link.target = '_blank'
        link.rel = 'noopener'
        link.textContent = '新标签打开'
        if (busyText) link.style.pointerEvents = 'none'
        headActions.append(link)
      }
      const restart = document.createElement('button')
      restart.dataset.act = 'restart'
      restart.dataset.name = profile.name
      restart.disabled = Boolean(busyText)
      restart.textContent = busyText || '重启服务'
      headActions.append(restart)
    }

    const existingFrame = route.page === 'panel' ? view.querySelector('iframe') : null
    const keepFrame = Boolean(existingFrame && profile?.panelUrl
      && existingFrame.dataset.profile === profile.name
      && existingFrame.dataset.url === profile.panelUrl
      && !busyText)
    view.classList.toggle('plain', route.page === 'panel')
    if (!keepFrame) {
      const content = (route.page === 'panel' ? '' : pendingBanner()) + viewProject(profile, route.page)
      view.innerHTML = busyText
        ? `<div class="busy-overlay"><span class="spinner lg"></span><span>${esc(route.name)} ${esc(busyText)}，请稍候…</span></div><div class="busy-blur">${content}</div>`
        : content
    }
    // Project pages have their own dropdowns (来源配置 的接收方式/群); bind them too.
    bindDropdowns()
    bindProject(profile, route.page)
    bindGlobalHandlers()
  }
  // The dialog slot is outside the route content, so it must be refreshed for every
  // page — including project pages, where 删除/停止 open the confirmation dialog.
  $('dialog-slot').innerHTML = dialogView()
  bindDialog()
  view.scrollTop = previousScroll || lastScroll
}

async function load(options = {}) {
  try {
    const [ov, cat, conf] = await Promise.all([
      api('/api/overview'),
      api('/api/catalog'),
      api('/api/conflicts').catch(() => ({ conflicts: [] })),
    ])
    overview = ov
    catalog = cat
    conflicts = conf.conflicts ?? []
    // Until the user touches the selection, offer the whole library (that is what "已下载" means).
    if (!ui.pluginsTouched) ui.newPlugins = new Set(downloaded().map(item => item.spec))
    if (route.page === 'doctor' && doctor) doctor = null
    $('foot-path').textContent = overview.runtime
    await render()
  } catch (error) {
    if (!options.silent) toast(error.message, true)
  }
}

/* ---------- boot ---------- */

// Surface unexpected errors instead of letting a click look like it did nothing.
window.addEventListener('error', event => toast(`脚本错误：${event.message}`, true))
window.addEventListener('unhandledrejection', event => {
  const reason = event.reason
  toast(`操作失败：${reason?.message ?? reason}`, true)
})

renderThemeSwitch()
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if ((localStorage.getItem('pm-theme') || 'system') === 'system') applyTheme('system')
})
$('refresh').addEventListener('click', () => load())
$('new-project').addEventListener('click', () => go('#/g/new'))
bindActions()
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  if (ui.dialog) closeDialog(ui.dialog.kind === 'text' ? null : false)
  document.querySelectorAll('.dd.open').forEach(box => box.classList.remove('open'))
})
window.addEventListener('hashchange', render)
$('view').addEventListener('scroll', event => { lastScroll = event.target.scrollTop }, { passive: true })
load()
// Refresh state in the background so a sleeping profile/health change shows up on its own.
// Never while the user is typing, has a dialog open, or is mid-selection: render() rebuilds
// the page, which would discard half-filled inputs.
setInterval(() => {
  if (document.hidden) return
  const active = document.activeElement
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return
  if (ui.dialog) return
  if (ui.providerDraft) return
  if (document.querySelector('.dd.open')) return
  if (ui.createJob && ui.createJob.status === 'running') return
  load({ silent: true })
}, 30_000)
