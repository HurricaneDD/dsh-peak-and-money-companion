// dsh-peak-companion —— Host 半端（合并自 dsh-peak-reminder 与 dsh-peak-valley）
//
// 提供两组 HTTP 路由（均挂 ctx.effect 清理，停用即注销）：
//   1) GET /dsh-peak-companion/balance
//      DeepSeek API 余额查询。密钥只在服务端读取（dsh 凭据 DEEPSEEK_API_KEY），
//      浏览器只拿到余额数字；上游 https://api.deepseek.com/user/balance。
//   2) POST /dsh-peak-companion/api/getConfig | setConfig
//      峰时区间配置读写，持久化到 profile 目录的 dsh-peak-companion.json。
//      首次读取时自动迁移旧 dsh-peak-valley 插件的 dsh-peak-valley.json。
//
// 规则（北京时间）：
//   高峰：周一至周五（法定节假日除外）09:00–12:00、14:00–18:00（区间可在 UI 里改）
//   空闲：工作日其余时间、周六周日全天、法定节假日全天

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-peak-companion'
export const inject = ['credentials', 'webServer']

const BALANCE_URL = 'https://api.deepseek.com/user/balance'
const CONFIG_FILENAME = 'dsh-peak-companion.json'
const LEGACY_CONFIG_FILENAME = 'dsh-peak-valley.json'
const EMPTY_CONFIG = { timezone: '', peakRanges: [], valleyRanges: [] }

function normalizeConfig(value) {
  const v = (value && typeof value === 'object' && !Array.isArray(value)) ? value : {}
  const isRange = (s) => typeof s === 'string' && /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(s.trim())
  const ranges = (arr) => (Array.isArray(arr) ? arr.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(isRange) : [])
  return {
    timezone: (typeof v.timezone === 'string' && v.timezone.trim()) ? v.timezone.trim() : '',
    peakRanges: ranges(v.peakRanges),
    valleyRanges: ranges(v.valleyRanges),
  }
}

export function apply(ctx) {
  const webServer = ctx.webServer
  // dsh 以 profile 启动时提供 profileContext；兜底用文档化的 DSH_HOME 布局。
  const profileDir = ctx.profileContext?.dir
    ?? process.env.DSH_PROFILE_DIR
    ?? join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'profiles', process.env.DSH_PROFILE ?? 'web')
  const configPath = join(profileDir, CONFIG_FILENAME)
  const legacyConfigPath = join(profileDir, LEGACY_CONFIG_FILENAME)

  async function readConfig() {
    // 新配置文件优先；不存在时回退读取旧插件配置（一次性迁移，写入时落到新文件）。
    for (const path of [configPath, legacyConfigPath]) {
      try {
        return normalizeConfig(JSON.parse(await readFile(path, 'utf8')))
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          console.error('[dsh-peak-companion] read config failed:', error)
        }
      }
    }
    return { ...EMPTY_CONFIG }
  }

  async function writeConfig(config) {
    await mkdir(profileDir, { recursive: true })
    const temporary = `${configPath}.tmp-${process.pid}-${Date.now()}`
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
    await rename(temporary, configPath)
  }

  function registerRoute(name, handler) {
    return webServer.register({
      kind: 'exact',
      path: '/dsh-peak-companion/api/' + name,
      handler: async (req, res) => {
        let body = ''
        try {
          for await (const chunk of req) body += chunk
        } catch (e) { /* ignore stream read error */ }
        let args = null
        try { args = body ? JSON.parse(body) : null } catch (e) { args = null }
        let result
        try {
          result = await handler(args)
        } catch (e) {
          result = { ok: false, error: String((e && e.message) || e).slice(0, 500) }
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(result))
      },
    })
  }

  ctx.effect(() => registerRoute('getConfig', async () => {
    return { ok: true, config: await readConfig() }
  }), 'dsh-peak-companion: POST /dsh-peak-companion/api/getConfig')

  ctx.effect(() => registerRoute('setConfig', async (args) => {
    const patch = (args && typeof args === 'object' && !Array.isArray(args)) ? args : null
    if (patch === null) return { ok: false, error: '配置无效' }
    const current = await readConfig()
    const next = normalizeConfig({
      timezone: patch.timezone === undefined ? current.timezone : patch.timezone,
      peakRanges: patch.peakRanges === undefined ? current.peakRanges : patch.peakRanges,
      valleyRanges: patch.valleyRanges === undefined ? current.valleyRanges : patch.valleyRanges,
    })
    await writeConfig(next)
    return { ok: true, config: next }
  }), 'dsh-peak-companion: POST /dsh-peak-companion/api/setConfig')

  // ---------- 余额查询 ----------
  ctx.effect(() => webServer.register({
    name: 'dsh-peak-companion-balance',
    kind: 'exact',
    path: '/dsh-peak-companion/balance',
    handler: async (req, res) => {
      const send = (payload) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      try {
        const cred = await ctx.credentials.resolve('DEEPSEEK_API_KEY')
        if (!cred || !cred.value) {
          send({ ok: false, error: 'no-key' })
          return
        }
        const ctrl = new AbortController()
        const timer = setTimeout(() => ctrl.abort(), 15000)
        let upstream
        try {
          upstream = await fetch(BALANCE_URL, {
            headers: { Authorization: 'Bearer ' + cred.value },
            signal: ctrl.signal,
          })
        } finally {
          clearTimeout(timer)
        }
        if (!upstream.ok) {
          send({ ok: false, error: 'http-' + upstream.status })
          return
        }
        const data = await upstream.json()
        const info = (data.balance_infos || [])[0] || null
        send({
          ok: true,
          available: !!data.is_available,
          balance: info ? info.total_balance : null,
          currency: info ? info.currency : null,
        })
      } catch (e) {
        send({ ok: false, error: String((e && e.message) || e) })
      }
    },
  }), 'dsh-peak-companion: GET /dsh-peak-companion/balance')
}