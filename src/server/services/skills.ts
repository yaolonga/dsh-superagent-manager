/** 技能服务的兼容入口，目录、导入和 Profile 绑定按职责拆分。 */
export {
  assertValidSkillId,
  executorSkillSubdir,
  parseSkillFrontmatter,
  rewriteFrontmatterName,
  validateSkillMetaJson,
  listSkills,
  getSkillDetail,
  readSkillFile,
  saveSkillFile,
  createSkillDir,
  deleteSkillEntry,
  createSkillWithFiles,
  createSkillScaffold,
} from './skills/catalog.js'
export { importSkillArchive } from './skills/archives.js'
export { deleteSkill, batchDeleteSkills } from './skills/mutations.js'
export {
  checkSkillConflicts,
  ensureProfileServiceLoadsSkillsEnv,
  redactProfileSkillEnv,
  syncProfileSkillsAndEnv,
  getProfileSkillsState,
} from './skills/bindings.js'
