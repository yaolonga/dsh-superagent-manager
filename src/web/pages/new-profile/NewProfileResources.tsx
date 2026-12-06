import { ProfileMcpsPicker } from '../../components/mcps/ProfileMcpsPicker'
import { ProfileSkillsPicker } from '../../components/skills/ProfileSkillsPicker'
import { ProfileSharedEnvEditor } from '../../components/resource-env/ProfileSharedEnvEditor'
import type { NewProfileResourceState } from './use-new-profile-resources'

export function NewProfileResources({
  state,
  clone,
  submitting,
  onSubmit,
}: {
  state: NewProfileResourceState
  clone: string
  submitting: boolean
  onSubmit: () => void
}) {
  const {
    sharedEnvRows,
    setSharedEnvRows,
    selectedSkills,
    skillEnvRefs,
    selectedMcps,
    mcpEnvRefs,
    skillsCatalog,
    setSelectedSkills,
    skillEnv,
    setSkillEnv,
    setSkillEnvRefs,
    skipConflictIds,
    setSkipConflictIds,
    executorType,
    setExecutorType,
    mcpsCatalog,
    setSelectedMcps,
    mcpEnv,
    setMcpEnv,
    setMcpEnvRefs,
  } = state
  return (
    <div className="card">
      <div className="card-head">
        <h2>4 · 技能、MCP 与环境变量（可选）</h2>
      </div>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        勾选统一技能库与 MCP 服务后，创建时将自动挂载到 worktree / 执行器配置并隔离写入{' '}
        <code>skills.env</code>。
      </p>
      <ProfileSharedEnvEditor
        vars={sharedEnvRows}
        onChange={setSharedEnvRows}
        referencedKeys={
          new Set([
            ...selectedSkills.flatMap((id) => Object.values(skillEnvRefs[id] ?? {})),
            ...selectedMcps.flatMap((id) => Object.values(mcpEnvRefs[id] ?? {})),
          ])
        }
      />

      <ProfileSkillsPicker
        cloneDir={clone.trim() || undefined}
        availableSkills={skillsCatalog}
        selectedSkills={selectedSkills}
        onChangeSkills={setSelectedSkills}
        skillEnv={skillEnv}
        onChangeSkillEnv={setSkillEnv}
        skillEnvRefs={skillEnvRefs}
        onChangeSkillEnvRefs={setSkillEnvRefs}
        sharedVars={sharedEnvRows}
        skipConflictIds={skipConflictIds}
        onChangeSkipConflictIds={setSkipConflictIds}
        executorType={executorType}
        onChangeExecutorType={setExecutorType}
      />

      <div
        style={{
          marginTop: 16,
          paddingTop: 14,
          borderTop: '1px solid var(--dsw-alias-border-l2)',
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>绑定 MCP 服务</div>
        <ProfileMcpsPicker
          availableMcps={mcpsCatalog}
          selectedMcps={selectedMcps}
          onChangeMcps={setSelectedMcps}
          mcpEnv={mcpEnv}
          onChangeMcpEnv={setMcpEnv}
          mcpEnvRefs={mcpEnvRefs}
          onChangeMcpEnvRefs={setMcpEnvRefs}
          sharedVars={sharedEnvRows}
          executorType={executorType}
        />
      </div>

      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="primary" disabled={submitting} onClick={onSubmit}>
          {submitting ? '提交中…' : '创建 profile'}
        </button>
        <span className="muted">约 1–3 分钟；期间不要重复提交</span>
      </div>
    </div>
  )
}
