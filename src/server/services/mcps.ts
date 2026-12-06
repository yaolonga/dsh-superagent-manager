/** MCP 服务兼容入口，定义、渲染、Profile 绑定与探测分别实现。 */
export {
  assertValidMcpId,
  assertValidMcpServerName,
  normalizeMcpDefinition,
  listMcps,
  getMcp,
  parseImportedMcps,
} from './mcps/definitions.js'
export { saveMcp, importMcpsJson, deleteMcp, batchDeleteMcps } from './mcps/mutations.js'
export { renderMcpOverlayBlock, applyManagedMcpOverlay, renderExecutorMcpJson } from './mcps/render.js'
export { redactProfileMcpEnv, syncProfileMcpsAndEnv, getProfileMcpsState } from './mcps/bindings.js'
export { buildMcpProbeSpec, redactProbeResultSecrets, testMcpConnection } from './mcps/probe.js'
