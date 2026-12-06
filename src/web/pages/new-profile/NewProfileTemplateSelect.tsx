import type { NewProfileResourceState } from './use-new-profile-resources'

export function NewProfileTemplateSelect({
  state,
  onBranchChange,
}: {
  state: NewProfileResourceState
  onBranchChange: (branch: string) => void
}) {
  const { templateId, setTemplateId, templates, setReviewGate, setSelectedSkills, setSelectedMcps } = state
  return (
    <div className="field span-2">
      <label>工作流模板（可选，自动装配分支规则、Review Gate、提示词与推荐技能）</label>
      <select
        value={templateId}
        onChange={(e) => {
          const nextId = e.target.value
          setTemplateId(nextId)
          const tpl = templates.find((t) => t.id === nextId)
          if (tpl) {
            onBranchChange(tpl.workflow.baseBranch)
            setReviewGate(tpl.executorDefaults.reviewGate)
            setSelectedSkills((prev) => [...new Set([...prev, ...tpl.skills])])
            if (tpl.mcps?.length) {
              setSelectedMcps((prev) => [...new Set([...prev, ...(tpl.mcps ?? [])])])
            }
          } else {
            setReviewGate(undefined)
          }
        }}
      >
        <option value="">不使用模板（默认标准配置）</option>
        {templates.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} ({t.workflow.baseBranch || '默认分支'} / {t.workflow.branchPrefix}
            {t.executorDefaults.reviewGate ? ' · 含 Review Gate' : ''})
          </option>
        ))}
      </select>
      {templateId
        ? (() => {
            const tpl = templates.find((t) => t.id === templateId)
            return tpl ? (
              <div className="hint">
                {tpl.description}
                {tpl.promptOverrides.delivery ? ` · 含交付提示词约束` : ''}
                {tpl.releaseWorkflow?.enabled ? ' · 自动继承发布流程（可在创建后覆盖）' : ' · 发布流程未启用'}
              </div>
            ) : null
          })()
        : null}
    </div>
  )
}
