import type { ExecutorKind, McpSummary, SkillSummary, WorkflowTemplate } from '@shared/types'
import { useEffect, useState } from 'react'
import { client } from '../../api/client'
import {
  fromSharedVarRows,
  type ProfileSharedVarRow,
} from '../../components/resource-env/ProfileSharedEnvEditor'

/** 新建时装配资源配置，仓库和来源仍由原有创建表单负责。 */
export function useNewProfileResources() {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([])
  const [skillsCatalog, setSkillsCatalog] = useState<SkillSummary[]>([])
  const [mcpsCatalog, setMcpsCatalog] = useState<McpSummary[]>([])
  const [templateId, setTemplateId] = useState<string>('')
  const [reviewGate, setReviewGate] = useState<boolean | undefined>(undefined)
  const [executorType, setExecutorType] = useState<ExecutorKind>('dsh')
  const [selectedSkills, setSelectedSkills] = useState<string[]>([])
  const [skillEnv, setSkillEnv] = useState<Record<string, Record<string, string>>>({})
  const [skillEnvRefs, setSkillEnvRefs] = useState<Record<string, Record<string, string>>>({})
  const [skipConflictIds, setSkipConflictIds] = useState<string[]>([])
  const [selectedMcps, setSelectedMcps] = useState<string[]>([])
  const [mcpEnv, setMcpEnv] = useState<Record<string, Record<string, string>>>({})
  const [mcpEnvRefs, setMcpEnvRefs] = useState<Record<string, Record<string, string>>>({})
  const [sharedEnvRows, setSharedEnvRows] = useState<ProfileSharedVarRow[]>([])

  useEffect(() => {
    let active = true
    Promise.all([client.templates(), client.skills(), client.mcps()])
      .then(([tpl, skills, mcps]) => {
        if (!active) return
        setTemplates(tpl.templates)
        setSkillsCatalog(skills.skills)
        setMcpsCatalog(mcps.mcps)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  const payload = {
    ...(templateId ? { templateId } : {}),
    ...(reviewGate !== undefined ? { reviewGate } : {}),
    executorType,
    sharedEnv: fromSharedVarRows(sharedEnvRows),
    skills: selectedSkills,
    skillEnv,
    skillEnvRefs,
    mcps: selectedMcps,
    mcpEnv,
    mcpEnvRefs,
    skipConflictIds,
  }
  return {
    templates,
    setTemplates,
    skillsCatalog,
    setSkillsCatalog,
    mcpsCatalog,
    setMcpsCatalog,
    templateId,
    setTemplateId,
    reviewGate,
    setReviewGate,
    executorType,
    setExecutorType,
    selectedSkills,
    setSelectedSkills,
    skillEnv,
    setSkillEnv,
    skillEnvRefs,
    setSkillEnvRefs,
    skipConflictIds,
    setSkipConflictIds,
    selectedMcps,
    setSelectedMcps,
    mcpEnv,
    setMcpEnv,
    mcpEnvRefs,
    setMcpEnvRefs,
    sharedEnvRows,
    setSharedEnvRows,
    payload,
  }
}
export type NewProfileResourceState = ReturnType<typeof useNewProfileResources>
