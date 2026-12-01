import type {
  CatalogResponse,
  DoctorResponse,
  IdentityResponse,
  OverviewResponse,
  ProfileSummary,
} from '@shared/types'
import { Icon, type IconName } from './Icons'

export type RouteState = { kind: 'g'; page: string } | { kind: 'p'; name: string; page: string }

export type ThemeMode = 'light' | 'dark' | 'system'

export const dotClass = (state?: string) => String(state ?? 'unknown').replace(/[^a-z]/g, '')
export const profileLabel = (p?: Pick<ProfileSummary, 'name' | 'alias'> | null) => p?.alias || p?.name || ''

interface SidebarProps {
  route: RouteState
  overview: OverviewResponse | null
  catalog: CatalogResponse | null
  doctor: DoctorResponse | null
  identities: IdentityResponse | null
  expanded: Set<string>
  busyProfiles: Map<string, string>
  theme: ThemeMode
  onToggleExpand: (name: string) => void
  onNavigate: (hash: string) => void
  onRefresh: () => void
  onRemoveProfile: (name: string) => void
  onThemeChange: (mode: ThemeMode) => void
}

export function Sidebar({
  route,
  overview,
  catalog,
  doctor,
  identities,
  expanded,
  busyProfiles,
  theme,
  onToggleExpand,
  onNavigate,
  onRefresh,
  onRemoveProfile,
  onThemeChange,
}: SidebarProps) {
  const profiles = overview?.profiles ?? []
  const canonicalPage =
    route.kind === 'p'
      ? route.page === 'manage'
        ? 'overview'
        : route.page === 'config'
          ? 'source'
          : route.page
      : ''

  const globalItems: { label: string; icon: IconName; hash: string; active: boolean; meta?: string }[] = [
    {
      label: '总览',
      icon: 'overview',
      hash: '#/g/overview',
      active: route.kind === 'g' && route.page === 'overview',
    },
    {
      label: '共享模型',
      icon: 'models',
      hash: '#/g/models',
      active: route.kind === 'g' && route.page === 'models',
      meta: overview?.models.provider ?? '',
    },
    {
      label: '插件',
      icon: 'plugins',
      hash: '#/g/plugins',
      active: route.kind === 'g' && route.page === 'plugins',
      meta: catalog ? `${catalog.downloaded.length} 已下载` : '',
    },
    {
      label: '机器人身份',
      icon: 'identity',
      hash: '#/g/identity',
      active: route.kind === 'g' && route.page === 'identity',
      meta: identities ? (identities.github.loggedIn && identities.feishu.botReady ? '就绪' : '待配置') : '',
    },
    {
      label: '环境',
      icon: 'doctor',
      hash: '#/g/doctor',
      active: route.kind === 'g' && (route.page === 'doctor' || route.page === 'bootstrap' || route.page === 'updates'),
      meta: doctor
        ? doctor.summary.fail
          ? `${doctor.summary.fail} 失败`
          : doctor.summary.warn
            ? `${doctor.summary.warn} 注意`
            : '通过'
        : '',
    },
    {
      label: '常见问题',
      icon: 'faq',
      hash: '#/g/faq',
      active: route.kind === 'g' && route.page === 'faq',
    },
  ]

  return (
    <aside className="side">
      <div className="brand">
        <span className="logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22">
            <path
              fill="currentColor"
              d="M2.1 7.3c0-.5.5-.8.9-.7 2 .4 3.7 1.2 5 2.6h8.4A6.3 6.3 0 0 1 22.7 15v.9c0 .4-.3.7-.7.7H8a5.9 5.9 0 0 1-5.9-5.9V7.3z"
            />
            <path
              fill="currentColor"
              d="M14.1 9.2c1.1-1.7 2.8-2.6 5-2.6-.8 1.7-2.2 2.8-4 3.2z"
              opacity=".85"
            />
            <circle cx="17.1" cy="13.4" r="1.05" className="logo-eye" />
          </svg>
        </span>
        <span className="wordmark">
          <b>DSH SuperAgent</b>
          <span>Manager</span>
        </span>
      </div>

      <button type="button" className="primary-action" onClick={() => onNavigate('#/g/new')}>
        <Icon name="plus" size={16} />
        新建 profile
      </button>

      <div className="nav">
        <div className="section">
          <span>全局</span>
          <span className="spacer" />
          <div className="tools">
            <button type="button" title="重新读取状态" onClick={onRefresh}>
              <Icon name="refresh" size={13} />
            </button>
          </div>
        </div>

        {globalItems.map((item) => (
          <button
            key={item.hash}
            type="button"
            className={`item${item.active ? ' active' : ''}`}
            onClick={() => onNavigate(item.hash)}
          >
            <Icon name={item.icon} />
            <span className="label">{item.label}</span>
            {item.meta ? <span className="meta">{item.meta}</span> : null}
          </button>
        ))}

        <div className="section">
          <span>项目</span>
        </div>

        {!profiles.length ? (
          <div className="item">
            <span className="label muted">还没有 profile</span>
          </div>
        ) : null}

        {profiles.map((profile) => {
          const open = expanded.has(profile.name)
          const state = profile.health?.state ?? 'unknown'
          const busyText = busyProfiles.get(profile.name)
          const isCurrent = route.kind === 'p' && route.name === profile.name
          return (
            <div key={profile.name}>
              <button
                type="button"
                disabled={Boolean(busyText)}
                className={`item${isCurrent ? ' active' : ''}${open ? ' open' : ''}${busyText ? ' is-busy' : ''}`}
                title={
                  busyText
                    ? `${profileLabel(profile)} (${profile.name}) · ${busyText}`
                    : `${profileLabel(profile)} (${profile.name}) · :${profile.port ?? '?'} · ${state}`
                }
                onClick={() => {
                  onToggleExpand(profile.name)
                  if (!open) onNavigate(`#/p/${profile.name}/overview`)
                }}
              >
                <Icon name="folder" />
                <span className="label">{profileLabel(profile)}</span>
                <span className="meta">{busyText || (profile.port ?? '')}</span>
                {busyText ? (
                  <span className="spinner" aria-hidden="true" />
                ) : (
                  <span className={`dot ${dotClass(state)}`} title={state} />
                )}
                <span className="caret">
                  <Icon name="caret" size={12} />
                </span>
              </button>

              <div className={`node-children${open ? ' open' : ''}${busyText ? ' is-busy' : ''}`}>
                {(
                  [
                    ['面板', 'panel', 'panel'],
                    ['概览', 'overview', 'overview'],
                    ['配置', 'source', 'config'],
                    ['日志', 'logs', 'logs'],
                  ] as [string, string, IconName][]
                ).map(([label, page, iconName]) => (
                  <button
                    key={page}
                    type="button"
                    disabled={Boolean(busyText)}
                    className={`item${isCurrent && canonicalPage === page ? ' active' : ''}`}
                    onClick={() => onNavigate(`#/p/${profile.name}/${page}`)}
                  >
                    <Icon name={iconName} size={14} />
                    <span className="label">{label}</span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled={Boolean(busyText)}
                  className="item danger"
                  onClick={() => onRemoveProfile(profile.name)}
                >
                  <Icon name="trash" size={14} />
                  <span className="label">删除</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="side-foot">
        <div className="footrow">
          <svg
            viewBox="0 0 24 24"
            width="13"
            height="13"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 7h16M4 12h10M4 17h7" />
          </svg>
          <span className="path">{overview?.runtime ?? ''}</span>
        </div>
        <div className="theme-switch">
          {(
            [
              ['light', '浅色'],
              ['dark', '深色'],
              ['system', '跟随系统'],
            ] as [ThemeMode, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={theme === value ? 'active' : ''}
              onClick={() => onThemeChange(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </aside>
  )
}
