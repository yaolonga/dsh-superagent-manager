import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'

const source = resolve(process.env.DSH_SUPERAGENT_SOURCE ?? '../dsh-superagent-prototype-verify', 'src/execution')
const available = existsSync(join(source, 'remote/hub-host.ts')) && !!process.getBuiltinModule?.('node:sqlite')
const checkIdleConnection = process.env.DSH_HUB_TEST_IDLE === '1'
const load = (module: string) => import(`${source.replaceAll('\\', '/')}/${module}.ts`)

it.runIf(available)('shares an AgentHost between Profiles and recovers each channel independently across reconnects', async () => {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')!
  const [{ registerHubHost }, { HubDiscoveryClient }, { RemoteNodeRegistry }, { RemoteExecutionGateway },
    { ExecutionLedgerStore }, { EndpointOwnership }] = await Promise.all([
    load('remote/hub-host'), load('remote/hub-client'), load('remote/node-registry'), load('remote/gateway'),
    load('application/ledger'), load('remote/endpoint-ownership'),
  ])
  const dir = mkdtempSync(join(tmpdir(), 'dsh-hub-e2e-'))
  vi.stubEnv('DSH_SAM_HUB_STATE_FILE', join(dir, 'hub.json'))
  const { createHubClient } = await import('../src/server/services/execution-hub/store.js')
  const { ExecutionHub, routeExecutionHub } = await import('../src/server/services/execution-hub/hub.js')
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost')
    if (!routeExecutionHub(request, response, url, hub, {
      readBody: async () => ({}),
      json: (res, status, body) => res.writeHead(status).end(JSON.stringify(body)),
    })) response.writeHead(404).end()
  })
  const hub = new ExecutionHub(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Hub listener did not start')
  const endpointUrl = `ws://127.0.0.1:${address.port}`
  const executor = createHubClient({ name: 'executor', type: 'executor' })
  const controller = createHubClient({ name: 'superagent', type: 'superagent' })
  const nodeId = 'worker-a'
  const database = new DatabaseSync(':memory:')
  const ledger = new ExecutionLedgerStore(database)
  const ownership = new EndpointOwnership(database)
  const bridges = new Map()
  const owner = (profileId: string) => ({ profileId, controllerId: 'control-plane' })
  const ref = (profileId: string, fence: number) => ({
    scope: { ...owner(profileId), nodeId, ticketId: 'same-ticket', assignmentId: 'same-assignment' },
    runId: `run-${profileId}`, attemptId: `attempt-${profileId}`, attemptNumber: fence, fence,
  })
  const cancel = (attempt: ReturnType<typeof ref>) => ({
    version: 1, kind: 'cancel', commandId: `cancel:${attempt.attemptId}`, ordinal: 99, ref: attempt,
    issuedAt: new Date().toISOString(), deadline: new Date().toISOString(), reason: 'integration',
  })
  const startHost = (nodeIncarnation: string) => registerHubHost({
    hub: { endpointUrl, token: executor.token }, bridges, ledger, ownership, delays: [100],
    host: { nodeId, nodeIncarnation, hostname: 'test', platform: process.platform, arch: process.arch,
      agentHostVersion: 'test', probeRuntime: () => [] },
    lifecycle: async (action: string) => ({ accepted: action === 'start', action, state: 'running' }),
    local: { inspect: async (attempt: ReturnType<typeof ref>) => ledger.getAttempt(attempt.attemptId)?.observation },
    accept: (command: ReturnType<typeof cancel>) => ledger.recordCommand(command, command.commandId).receipt,
  })
  const cleanups: Array<() => void> = []
  function connect(profileId: string, token = controller.token) {
    const registry = new RemoteNodeRegistry({ owner: owner(profileId),
      onControlCall: async () => ({ state: 'ok', output: profileId }) })
    const client = new HubDiscoveryClient({ endpointUrl, token, registry, pollIntervalMs: 50 })
    const gateway = new RemoteExecutionGateway(registry, nodeId, 1500)
    client.start()
    const stop = () => { client.stop(); registry.closeAll() }
    cleanups.push(stop)
    const ready = (nodeIncarnation: string) => vi.waitFor(() => {
      expect(client.listInventory()).toMatchObject([{ status: 'connected-here' }])
      expect(registry.getNode(nodeId)).toMatchObject({ status: 'online', nodeIncarnation })
    }, { timeout: 5000 })
    return { client, gateway, registry, stop, ready }
  }
  const callback = (attempt: ReturnType<typeof ref>) => bridges.get(ownership.endpointFor(attempt)).controlCall({ ref: attempt }, 1500)
  const first = ref('alpha', 9)
  const second = ref('beta', 1)
  expect(ownership.pin(`${endpointUrl}/ws/execution-hub/node`, owner('alpha'))).toBe(true)
  let stopHost = startHost('inc-1')
  try {
    await vi.waitFor(() => expect(hub.listNodes()).toMatchObject([{ nodeConnected: true, controllerConnected: false }]))
    if (checkIdleConnection) {
      const registration = hub.listNodes()[0]
      await new Promise(resolve => setTimeout(resolve, 32_000))
      const current = hub.listNodes()[0]
      expect(current.createdAt).toBe(registration.createdAt)
      expect(current.nodeSeenAt).not.toBe(registration.nodeSeenAt)
    }
    await expect(hub.lifecycleNode(nodeId, 'start')).resolves.toMatchObject({ accepted: true })
    await expect(hub.lifecycleNode(nodeId, 'stop')).rejects.toThrow('未接受操作')
    await expect(hub.lifecycleNode('offline', 'restart')).rejects.toThrow('未连接')
    let alpha = connect('alpha')
    const beta = connect('beta')
    await Promise.all([alpha.ready('inc-1'), beta.ready('inc-1')])
    expect(bridges.size).toBe(2)
    await expect(alpha.gateway.dispatch(cancel(first))).resolves.toMatchObject({ state: 'durably-accepted' })
    await expect(beta.gateway.dispatch(cancel(second))).resolves.toMatchObject({ state: 'durably-accepted' })
    await expect(beta.gateway.inspect(first)).rejects.toMatchObject({ executionError: { code: 'UNAUTHORIZED' } })
    await expect(beta.gateway.getCommand(cancel(first).commandId)).resolves.toBeUndefined()
    await expect(callback(first)).resolves.toMatchObject({ output: 'alpha' })
    await expect(callback(second)).resolves.toMatchObject({ output: 'beta' })
    const peer = beta.registry.getPeer(nodeId)
    alpha.stop()
    await vi.waitFor(() => expect(bridges.size).toBe(1))
    expect(hub.listNodes()[0].nodeConnected).toBe(true)
    alpha = connect('alpha')
    await alpha.ready('inc-1')
    expect(beta.registry.getPeer(nodeId)).toBe(peer)
    await expect(callback(first)).resolves.toMatchObject({ output: 'alpha' })
    await expect(alpha.gateway.inspect(first)).resolves.toMatchObject({ state: 'terminal' })
    const other = createHubClient({ name: 'other', type: 'superagent' })
    const conflict = connect('alpha', other.token)
    await vi.waitFor(() => expect(conflict.client.listInventory()[0]?.error).toContain('归属不匹配'))
    expect(conflict.registry.getPeer(nodeId)).toBeUndefined()
    conflict.stop()
    await expect(callback(first)).resolves.toMatchObject({ output: 'alpha' })
    stopHost()
    await vi.waitFor(() => expect(hub.listNodes()).toEqual([]))
    stopHost = startHost('inc-2')
    await Promise.all([alpha.ready('inc-2'), beta.ready('inc-2')])
    await expect(callback(second)).resolves.toMatchObject({ output: 'beta' })
    await expect(alpha.gateway.dispatch(cancel(first))).resolves.toMatchObject({ state: 'durably-accepted' })
    expect(hub.revokeClient(controller.id)).toBe(true)
    await vi.waitFor(() => expect(bridges.size).toBe(0))
    expect(hub.listNodes()).toMatchObject([{ nodeConnected: true, controllerConnected: false }])
  } finally {
    for (const cleanup of cleanups) cleanup()
    stopHost()
    hub.close()
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
}, checkIdleConnection ? 50_000 : 15_000)
