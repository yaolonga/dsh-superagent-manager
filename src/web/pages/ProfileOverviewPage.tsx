import type { ProfileSummary } from '@shared/types'

interface ProfileOverviewPageProps {
  profile: ProfileSummary
  onServiceAction: (name: string, action: 'start' | 'stop' | 'restart') => void
  onSyncPlugins: (name: string) => void
}

export function ProfileOverviewPage({ profile, onServiceAction, onSyncPlugins }: ProfileOverviewPageProps) {
  const health = profile.health ?? { state: 'unknown' }
  return (
    <>
      <div className="tiles">
        <div className="tile">
          <div className="k">runtime</div>
          <div className="v">{health.state ?? 'unknown'}</div>
          {health.detail ? <div className="d">{health.detail}</div> : null}
        </div>
        <div className="tile">
          <div className="k">github</div>
          <div className="v">{health.github ?? '—'}</div>
          <div className="d">来源轮询</div>
        </div>
        <div className="tile">
          <div className="k">feishu</div>
          <div className="v">{health.feishu ?? (profile.feishu ? '未就绪' : '未启用')}</div>
          <div className="d">飞书长连接事件</div>
        </div>
        <div className="tile">
          <div className="k">dingtalk</div>
          <div className="v">{health.dingtalk ?? (profile.dingtalk ? '未就绪' : '未启用')}</div>
          <div className="d">钉钉 Stream 事件</div>
        </div>
        <div className="tile">
          <div className="k">工单</div>
          <div className="v">{health.running ?? 0}</div>
          <div className="d">{health.paused ? '处理已暂停' : '运行中'}</div>
        </div>
      </div>

      <div className="card">
        <h2>服务与插件</h2>
        <div className="row">
          <button type="button" onClick={() => onServiceAction(profile.name, 'start')}>
            启动
          </button>
          <button type="button" onClick={() => onServiceAction(profile.name, 'restart')}>
            重启
          </button>
          <button type="button" onClick={() => onServiceAction(profile.name, 'stop')}>
            停止
          </button>
          <button type="button" onClick={() => onSyncPlugins(profile.name)}>
            同步已下载插件
          </button>
          <span className="muted">当前 {health.state ?? 'unknown'}</span>
        </div>
      </div>

      <div className="card">
        <h2>项目信息</h2>
        <dl className="kv">
          {profile.alias ? (
            <>
              <dt>别名</dt>
              <dd>{profile.alias}</dd>
            </>
          ) : null}
          <dt>profile</dt>
          <dd>{profile.name}</dd>
          <dt>端口</dt>
          <dd>{profile.port ?? '—'}</dd>
          <dt>仓库</dt>
          <dd>{profile.repo ?? '未登记'}</dd>
          <dt>基线分支</dt>
          <dd>{profile.branch ?? '—'}</dd>
          <dt>允许名单</dt>
          <dd>{profile.allow ?? '—'}</dd>
          <dt>基线 clone</dt>
          <dd>{profile.baseClone ?? '—'}</dd>
          <dt>依赖 / bundle</dt>
          <dd>
            {profile.plugins} / {profile.bundles}
          </dd>
          {profile.model?.provider ? (
            <>
              <dt>独立模型</dt>
              <dd>
                {profile.model.provider} / {profile.model.model ?? ''}
              </dd>
            </>
          ) : null}
          {health.master ? (
            <>
              <dt>主会话</dt>
              <dd>{health.master}</dd>
            </>
          ) : null}
        </dl>
        <div className="row" style={{ marginTop: 14 }}>
          <a className="btn primary" href={`#/p/${profile.name}/panel`}>
            查看面板
          </a>
          <a className="btn" href={`#/p/${profile.name}/source`}>
            配置来源与模型
          </a>
          <a className="btn" href={`#/p/${profile.name}/logs`}>
            看日志
          </a>
        </div>
      </div>
    </>
  )
}
