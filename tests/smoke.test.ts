import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { IS_WIN_HOST, WSL_INFO, rtRemoveTree } from '../src/server/infra/runtime'
import type { CatalogResponse, OverviewResponse, PlatformInfoResponse } from '../src/shared/types'

const CLI_PATH = resolve(process.cwd(), 'dist/server/cli.mjs')
const TEST_PORT = 3097

describe.skipIf(!existsSync(CLI_PATH))('Server API smoke', () => {
  let child: ChildProcess | null = null
  let token = ''
  let cookie = ''
  const fixtureName = `dsh-sam-smoke-${randomUUID()}`
  const fixtureRoot =
    IS_WIN_HOST && WSL_INFO.available
      ? `/tmp/${fixtureName}`
      : resolve(tmpdir(), fixtureName).replace(/\\/g, '/')

  beforeAll(async () => {
    child = spawn(process.execPath, [CLI_PATH, '--port', String(TEST_PORT), '--root', fixtureRoot], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        DSH_SA_BASE: fixtureRoot,
        DSH_SAM_ROOT: fixtureRoot,
        PM_TOKEN: `isolated-smoke-${randomUUID()}`,
        NODE_ENV: 'test',
      },
    })
    await new Promise<void>((resolveReady, rejectReady) => {
      const timer = setTimeout(() => rejectReady(new Error('server startup timed out')), 15_000)
      child?.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8')
        const m = text.match(/token=([A-Za-z0-9_-]+)/)
        if (m) {
          token = m[1]
          clearTimeout(timer)
          resolveReady()
        }
      })
      child?.on('exit', (code) => {
        clearTimeout(timer)
        rejectReady(new Error(`server exited early with code ${code}`))
      })
    })
    const authRes = await fetch(`http://127.0.0.1:${TEST_PORT}/?token=${token}`, { redirect: 'manual' })
    const setCookie = authRes.headers.get('set-cookie') ?? ''
    cookie = setCookie.split(';')[0] ?? ''
  }, 20_000)

  afterAll(async () => {
    if (child && child.exitCode === null) {
      const exited = new Promise<void>((done) => child!.once('exit', () => done()))
      child.kill()
      await exited
    }
    await rtRemoveTree(fixtureRoot)
  })

  it('renders token login page on unauthenticated root GET and shows error on bad token', async () => {
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/`)
    expect(res.status).toBe(401)
    expect(res.headers.get('content-type')).toContain('text/html')
    const html = await res.text()
    expect(html).toContain('name="token"')

    const badRes = await fetch(`http://127.0.0.1:${TEST_PORT}/?token=wrong-token`)
    expect(badRes.status).toBe(401)
    expect(await badRes.text()).toContain('Token 不正确')
  })

  it('rejects unauthenticated API requests with 401', async () => {
    const res = await fetch(`http://127.0.0.1:${TEST_PORT}/api/platform`)
    expect(res.status).toBe(401)
  })

  it('returns platform info, overview, and catalog when authenticated', async () => {
    const headers = { cookie }
    const [platformRes, overviewRes, catalogRes] = await Promise.all([
      fetch(`http://127.0.0.1:${TEST_PORT}/api/platform`, { headers }),
      fetch(`http://127.0.0.1:${TEST_PORT}/api/overview`, { headers }),
      fetch(`http://127.0.0.1:${TEST_PORT}/api/catalog`, { headers }),
    ])
    expect(platformRes.status).toBe(200)
    expect(overviewRes.status).toBe(200)
    expect(catalogRes.status).toBe(200)

    const platform = (await platformRes.json()) as PlatformInfoResponse
    const overview = (await overviewRes.json()) as OverviewResponse
    const catalog = (await catalogRes.json()) as CatalogResponse

    expect(platform.platform).toBeTruthy()
    expect(platform.runtime).toBeTruthy()
    expect(Array.isArray(overview.profiles)).toBe(true)
    expect(Array.isArray(catalog.providers.providers)).toBe(true)
  })
})
