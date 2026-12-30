// dsh-peak-companion —— Client 半端（合并自 dsh-peak-reminder 与 dsh-peak-valley 的个性化版本）
// 手写 lazy-CJS bundle 协议（window.__ModuleLoader__.load + factory），无构建步骤。
//
// 功能：
//   A) 余额卡片：每 5 分钟从 /dsh-peak-companion/balance 拉一次 DeepSeek API 余额；
//      低于阈值变红；桌面端在会话头部右上角图标左侧，移动端竖屏在输入框下方与胶囊并排居中。
//   B) 峰谷胶囊：峰时/空闲状态 + 转换倒计时，点开可看详情、改峰时区间（持久化到 Host）、拖动面板。
//   C) 高峰前提醒：工作日高峰开始前 ≤10 分钟弹右下角通知条 + 系统通知（仅提醒，绝不强制）。
//
// 规则（北京时间）：
//   高峰：周一至周五（法定节假日除外）09:00–12:00、14:00–18:00（B 的区间可在 UI 配置）
//   空闲：工作日其余时间、周六周日全天、法定节假日全天
//
// 法定节假日数据：国务院办公厅 2026 / 2027 年部分节假日安排
//   https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
//   https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm
// 只列工作日；周末已整体按空闲处理（调休上班的周末也保持空闲）。

window.__ModuleLoader__.load({
  id: 'dsh-peak-companion',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var React = require('react')

    // ---------- 共享：节假日表与工具 ----------
    var HOLIDAYS = {
      // 2026
      '2026-01-01': 1, '2026-01-02': 1,
      '2026-02-16': 1, '2026-02-17': 1, '2026-02-18': 1, '2026-02-19': 1, '2026-02-20': 1, '2026-02-23': 1,
      '2026-04-06': 1,
      '2026-05-01': 1, '2026-05-04': 1, '2026-05-05': 1,
      '2026-06-19': 1,
      '2026-09-25': 1,
      '2026-10-01': 1, '2026-10-02': 1, '2026-10-05': 1, '2026-10-06': 1, '2026-10-07': 1,
      // 2027
      '2027-01-01': 1,
      '2027-02-05': 1, '2027-02-08': 1, '2027-02-09': 1, '2027-02-10': 1, '2027-02-11': 1, '2027-02-12': 1,
      '2027-04-05': 1,
      '2027-05-03': 1, '2027-05-04': 1, '2027-05-05': 1,
      '2027-06-09': 1,
      '2027-09-15': 1,
      '2027-10-01': 1, '2027-10-04': 1, '2027-10-05': 1, '2027-10-06': 1, '2027-10-07': 1,
    }

    function pad2(n) { return n < 10 ? '0' + n : '' + n }

    // 北京时间工具（A/B/C/D 共用）
    function get(parts, type) {
      var p = parts.find(function (x) { return x.type === type })
      return p ? parseInt(p.value, 10) : 0
    }

    function beijingNow() {
      var parts
      try {
        parts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Shanghai',
          hourCycle: 'h23',
          hour: '2-digit', minute: '2-digit', second: '2-digit',
          year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
        }).formatToParts(new Date())
      } catch (e) {
        return null
      }
      var y = get(parts, 'year')
      var mo = get(parts, 'month')
      var d = get(parts, 'day')
      var h = get(parts, 'hour')
      var m = get(parts, 'minute')
      // 用 UTC 日期计算星期，避免浏览器本地时区影响。
      var weekday = new Date(Date.UTC(y, mo - 1, d)).getUTCDay()
      return { y: y, mo: mo, d: d, h: h, m: m, day: weekday }
    }

    function dateKey(now) { return now.y + '-' + pad2(now.mo) + '-' + pad2(now.d) }

    // ═══════════════════════════════════════════════════════════════
    //  A) 余额卡片 + 高峰前提醒（DOM 实现，独立闭包避免与 B 的函数重名）
    // ═══════════════════════════════════════════════════════════════
    var reminder = (function () {
      // ⚙️ 用户设置区：改这里的数字和文字就行，不用懂代码
      var ADVANCE_MIN = 10 // 提前几分钟提醒（高峰开始前几分钟弹出提醒）
      var REMIND_TITLE = '梁文峰要来了' // 提醒的标题
      var REMIND_TEXT = '建议停下手头上的工作，等待梁文谷回归。' // 提醒的具体内容
      var BALANCE_RED_BELOW = 2 // 余额低于多少元时，余额卡片变红提醒充值

      // 高峰时段（北京时间，一般不用改）：9:00-12:00 与 14:00-18:00
      var WINDOWS = [
        { start: 9 * 60, end: 12 * 60 },
        { start: 14 * 60, end: 18 * 60 },
      ]
      var CHECK_MS = 5 * 60 * 1000 // 检查间隔（毫秒）
      var TOAST_MS = 10000 // 提醒条显示时长（毫秒）
      var reminded = {}

      function minutesOf(now) { return now.h * 60 + now.m }
      function isWorkday(now) {
        if (now.day === 0 || now.day === 6) return false
        return HOLIDAYS[dateKey(now)] !== 1
      }

      // ---------- 余额卡片 ----------
      function ensureBalanceCard() {
        if (document.getElementById('peak-balance-card')) return
        var c = document.createElement('div')
        c.id = 'peak-balance-card'
        c.style.cssText =
          'position:fixed;z-index:2147483646;padding:4px 10px;' +
          'border-radius:8px;font:12px/1.5 system-ui,sans-serif;' +
          'background:#111827;border:1px solid #374151;color:#9ca3af;' +
          'box-shadow:0 2px 8px rgba(0,0,0,.25);user-select:none;pointer-events:none;' +
          'opacity:.9'
        document.body.appendChild(c)
      }

      function renderBalance(d) {
        ensureBalanceCard()
        var c = document.getElementById('peak-balance-card')
        if (!c) return
        if (d && d.ok && d.balance != null) {
          var symbol = d.currency === 'CNY' ? '¥' : (d.currency ? d.currency + ' ' : '')
          var value = parseFloat(d.balance)
          c.textContent = '余额 ' + symbol + d.balance
          c.style.color = '#4ade80'
          if (!isNaN(value) && value < BALANCE_RED_BELOW) {
            c.style.background = '#7f1d1d'
            c.style.border = '1px solid #991b1b'
          } else {
            c.style.background = '#111827'
            c.style.border = '1px solid #374151'
          }
        } else {
          c.textContent = '余额 --'
          c.style.color = '#f87171'
          c.style.background = '#111827'
          c.style.border = '1px solid #374151'
        }
      }

      function refreshBalance() {
        ensureBalanceCard()
        fetch('/dsh-peak-companion/balance', { headers: { accept: 'application/json' } })
          .then(function (r) { return r.json() })
          .then(function (d) { renderBalance(d) })
          .catch(function () { renderBalance(null) })
      }

      // ---------- 布局样式：余额卡位置由 CSS 变量驱动（B 的 layoutPair 负责写变量） ----------
      function ensureLayoutStyle() {
        if (document.getElementById('peak-layout-style')) return
        var style = document.createElement('style')
        style.id = 'peak-layout-style'
        style.textContent =
          '#peak-balance-card{left:var(--peak-balance-left, 260px);top:var(--peak-balance-top, auto);bottom:var(--peak-balance-bottom, 46px)}'
        document.head.appendChild(style)
      }

      // ---------- 高峰前提醒 ----------
      function ensureToastStyle() {
        if (document.getElementById('peak-reminder-style')) return
        var style = document.createElement('style')
        style.id = 'peak-reminder-style'
        style.textContent = [
          '#peak-reminder-toast{position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:340px;padding:14px 16px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.3);font:13px/1.7 system-ui,sans-serif;color:#fff;background:#1f2937;border:1px solid #374151;opacity:0;transform:translateY(8px);transition:opacity .25s,transform .25s}',
          '#peak-reminder-toast.show{opacity:1;transform:none}',
          '#peak-reminder-toast b{font-size:15px}',
        ].join('')
        document.head.appendChild(style)
      }

      function showToast() {
        ensureToastStyle()
        var old = document.getElementById('peak-reminder-toast')
        if (old) old.remove()
        var el = document.createElement('div')
        el.id = 'peak-reminder-toast'
        var title = document.createElement('b')
        title.textContent = REMIND_TITLE
        el.appendChild(title)
        el.appendChild(document.createElement('br'))
        el.appendChild(document.createTextNode(REMIND_TEXT))
        document.body.appendChild(el)
        requestAnimationFrame(function () { el.classList.add('show') })
        setTimeout(function () {
          el.classList.remove('show')
          setTimeout(function () { el.remove() }, 300)
        }, TOAST_MS)
      }

      function systemNotify() {
        if (typeof Notification === 'undefined') return
        if (Notification.permission === 'default') {
          try { Notification.requestPermission() } catch (e) {}
          return
        }
        if (Notification.permission === 'granted') {
          try {
            new Notification(REMIND_TITLE, {
              body: REMIND_TEXT,
            })
          } catch (e) {}
        }
      }

      function remind() {
        showToast()
        systemNotify()
      }

      function tick() {
        var now = beijingNow()
        if (!now) return
        var key = dateKey(now)
        var mins = minutesOf(now)
        if (isWorkday(now)) {
          WINDOWS.forEach(function (w, i) {
            if (mins >= w.start - ADVANCE_MIN && mins < w.start) {
              var rk = key + ':' + i
              if (!reminded[rk]) {
                reminded[rk] = true
                remind()
              }
            }
            if (mins >= w.start) {
              delete reminded[key + ':' + i]
            }
          })
        }
        for (var k in reminded) {
          if (k.indexOf(key) !== 0) delete reminded[k]
        }
        refreshBalance()
      }

      function apply(ctx) {
        ensureLayoutStyle()
        tick()
        var timer = setInterval(tick, CHECK_MS)
        if (typeof ctx.effect === 'function') {
          ctx.effect(function () {
            return function () {
              clearInterval(timer)
              var c = document.getElementById('peak-balance-card')
              if (c) c.remove()
              var m = document.getElementById('peak-layout-style')
              if (m) m.remove()
              var ts = document.getElementById('peak-reminder-style')
              if (ts) ts.remove()
              var toast = document.getElementById('peak-reminder-toast')
              if (toast) toast.remove()
            }
          }, 'dsh-peak-companion: reminder')
        }
      }

      return { apply: apply }
    })()

    // ═══════════════════════════════════════════════════════════════
    //  B) 峰谷胶囊 + 详情面板（React，注册到 shell.overlay）
    // ═══════════════════════════════════════════════════════════════
    var DEFAULT_PEAK_RANGES = ['09:00-12:00', '14:00-18:00']
    // B 段的最新峰谷状态（供 D 段发送守卫读取，避免重复请求配置）
    var sharedPeak = null
    var BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

    async function apiCall(name, args) {
      const res = await fetch('/dsh-peak-companion/api/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args || null),
      })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return await res.json()
    }

    function insertStyles(css) {
      try {
        const style = document.createElement('style')
        style.textContent = css
        document.head.appendChild(style)
        return () => { try { style.remove() } catch (e) { /* ignore */ } }
      } catch (e) {
        return () => {}
      }
    }

    function beijingAt(ms) {
      const d = new Date(ms + BEIJING_OFFSET_MS)
      return {
        y: d.getUTCFullYear(),
        mo: d.getUTCMonth() + 1,
        d: d.getUTCDate(),
        day: d.getUTCDay(),
        mins: d.getUTCHours() * 60 + d.getUTCMinutes(),
      }
    }

    function dateKeyOf(now) {
      return now.y + '-' + pad2(now.mo) + '-' + pad2(now.d)
    }

    function isWorkday(now) {
      if (now.day === 0 || now.day === 6) return false
      return HOLIDAYS[dateKeyOf(now)] !== 1
    }

    function parseHM(s) {
      const p = String(s).split(':')
      return parseInt(p[0], 10) * 60 + parseInt(p[1], 10)
    }

    function inRange(nowMin, range) {
      const parts = String(range).split('-')
      if (parts.length !== 2) return false
      const s = parseHM(parts[0])
      const e = parseHM(parts[1])
      if (!Number.isFinite(s) || !Number.isFinite(e) || s === e) return false
      if (s < e) return nowMin >= s && nowMin < e
      return nowMin >= s || nowMin < e
    }

    function currentState(now, ranges) {
      if (!isWorkday(now)) return 'idle'
      return (ranges || []).some((range) => inRange(now.mins, range)) ? 'peak' : 'idle'
    }

    function nextTransition(ranges) {
      const nowMs = Date.now()
      const state = currentState(beijingAt(nowMs), ranges)
      // 14 days covers the longest Spring Festival / National Day break.
      for (let i = 1; i <= 14 * 1440; i++) {
        const next = currentState(beijingAt(nowMs + i * 60000), ranges)
        if (next !== state) return { minutes: i, next }
      }
      return null
    }

    function fmtDuration(min) {
      if (min == null) return ''
      if (min >= 1440) {
        const d = Math.floor(min / 1440)
        const h = Math.floor((min % 1440) / 60)
        return d + '天' + (h > 0 ? h + '小时' : '')
      }
      const h = Math.floor(min / 60)
      const m = min % 60
      if (h > 0) return h + 'h' + (m > 0 ? m + 'm' : '')
      return m + 'm'
    }

    function parseRangesText(text) {
      return String(text || '').split('\n').map((s) => s.trim()).filter((s) => /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(s))
    }

    const CSS = `
/* 定位完成前隐藏卡片，避免刷新时先闪现在左下角兜底位置（visibility 保留几何尺寸供测量） */
html.peak-cards-hidden #peak-balance-card,
html.peak-cards-hidden .pkv-root { visibility: hidden; }
.pkv-root { position: fixed; left: var(--peak-pair-left, 72px); top: var(--peak-pair-top, auto); bottom: var(--peak-pair-bottom, 16px); z-index: 2147483000; pointer-events: auto; font-family: inherit; }
.pkv-pill {
  display: inline-flex; align-items: center; padding: 4px 12px;
  border-radius: 999px; cursor: pointer; user-select: none;
  font: 12px/1.5 system-ui, sans-serif; letter-spacing: .5px;
  box-shadow: 0 2px 8px rgba(0,0,0,.25); opacity: .9;
  transition: background .3s, color .3s, border-color .3s;
}
/* 峰时深红 / 空闲深绿（与原「梁文峰 / 梁文谷」灯牌同款配色） */
.pkv-pill.peak { background: #7f1d1d; color: #fecaca; border: 1px solid #991b1b; }
.pkv-pill.idle { background: #14532d; color: #bbf7d0; border: 1px solid #166534; }
.pkv-pill:hover { filter: brightness(1.12); }
.pkv-card {
  position: absolute; left: 0; right: auto; bottom: calc(100% + 8px);
  width: 300px; margin-bottom: 0; border-radius: 12px; overflow: hidden;
  background: var(--dsw-alias-bg-overlay, #ffffff);
  color: var(--dsw-alias-label-primary, #171717);
  border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.12));
  box-shadow: 0 12px 32px rgba(0,0,0,0.22);
}
.pkv-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 12px; cursor: move; touch-action: none;
  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.08));
  background: var(--dsw-alias-bg-layer-1, #fafafa);
}
.pkv-title { font-size: 13px; font-weight: 600; }
.pkv-x { border: none; background: transparent; cursor: pointer; color: var(--dsw-alias-label-secondary, #6b7280); font-size: 16px; line-height: 1; padding: 2px 8px; border-radius: 6px; }
.pkv-x:hover { background: rgba(0,0,0,0.08); }
.pkv-body { padding: 12px; }
.pkv-state { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; }
.pkv-note { font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280); margin-top: 8px; line-height: 1.5; }
.pkv-meta { font-size: 11px; color: var(--dsw-alias-label-secondary, #9ca3af); margin-top: 6px; word-break: break-all; }
.pkv-error { font-size: 12px; color: var(--dsw-alias-state-error-primary, #ef4444); }
.pkv-loading { font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280); padding: 14px 12px; }
.pkv-settings { padding: 0 12px 12px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.06)); }
.pkv-field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280); margin-top: 8px; }
.pkv-field textarea {
  width: 100%; padding: 6px 8px; font-size: 12px; border-radius: 6px; box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.12));
  background: var(--dsw-alias-bg-layer-1, #ffffff);
  color: var(--dsw-alias-label-primary, #171717);
  font-family: inherit; resize: vertical; min-height: 52px; line-height: 1.4;
}
.pkv-actions { display: flex; gap: 8px; padding: 0 12px 12px; }
.pkv-btn {
  flex: 1; border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,0.12));
  background: transparent; color: var(--dsw-alias-label-primary, #171717);
  border-radius: 8px; padding: 6px 10px; font-size: 12px; cursor: pointer;
  text-decoration: none; text-align: center; box-sizing: border-box;
}
.pkv-btn:hover { background: rgba(0,0,0,0.05); }
.pkv-btn.primary { background: var(--dsw-alias-brand-primary, #4d6bfe); color: #fff; border-color: transparent; }
.pkv-btn:disabled { opacity: 0.5; cursor: default; }

/* 移动端(竖屏)：胶囊与余额卡片并排放在输入框下方，并给底部腾出空间 */
@media (max-width: 767px) and (orientation: portrait) {
  .pkv-card {
    position: absolute; left: 0; right: auto; bottom: calc(100% + 8px);
    width: min(300px, calc(100vw - 24px)); margin-bottom: 0;
  }
  [data-conversation-content][data-content-phase="active"] [data-composer-seat] {
    padding-bottom: calc(env(safe-area-inset-bottom, 0px) + 44px);
  }
}
`

    function createPeakValleyWidget(ctx) {
      return function PeakValleyWidget() {
        const [open, setOpen] = React.useState(false)
        const [loading, setLoading] = React.useState(false)
        const [cfg, setCfg] = React.useState({ peakRanges: DEFAULT_PEAK_RANGES.slice() })
        const [error, setError] = React.useState(null)
        const [showSettings, setShowSettings] = React.useState(false)
        const [peakDraft, setPeakDraft] = React.useState(DEFAULT_PEAK_RANGES.join('\n'))
        const [tick, setTick] = React.useState(0)
        const dragRef = React.useRef(null)
        const pillRef = React.useRef(null)
        const [offset, setOffset] = React.useState({ dx: 0, dy: 0 })

        const refresh = React.useCallback(() => {
          setLoading(true)
          apiCall('getConfig').then((res) => {
            if (res && res.ok) {
              const next = res.config || {}
              const ranges = (Array.isArray(next.peakRanges) && next.peakRanges.length)
                ? next.peakRanges
                : DEFAULT_PEAK_RANGES.slice()
              next.peakRanges = ranges
              setCfg(next)
              setError(null)
              setPeakDraft(ranges.join('\n'))
            } else {
              setError((res && res.error) || '读取配置失败')
            }
          }).catch((err) => {
            setError(String(err && err.message ? err.message : err))
          }).finally(() => {
            setLoading(false)
          })
        }, [])

        React.useEffect(() => { refresh() }, [refresh])
        React.useEffect(() => ctx.interval(() => setTick((t) => t + 1), 30000), [])

        // 桌面：锚定会话头部右上角图标组左侧；移动端(竖屏)：输入框下方整组居中。
        // 定位完成前保持隐藏（html.peak-cards-hidden），避免刷新时闪现左下角兜底位置。
        React.useEffect(() => {
          const LAYOUT_VARS = ['--peak-pair-left', '--peak-pair-top', '--peak-pair-bottom', '--peak-balance-left', '--peak-balance-top', '--peak-balance-bottom']
          const GAP = 12
          const rootStyle = document.documentElement.style
          const lastVars = {}
          let lastVisible = null

          // 仅在值变化时写样式，避免流式输出期间每帧重复触发样式失效
          function writeVars(vars) {
            for (const name of LAYOUT_VARS) {
              const v = vars ? (vars[name] || '') : ''
              if (lastVars[name] === v) continue
              lastVars[name] = v
              if (v) rootStyle.setProperty(name, v)
              else rootStyle.removeProperty(name)
            }
          }
          function setVisible(v) {
            if (v === lastVisible) return
            lastVisible = v
            document.documentElement.classList.toggle('peak-cards-hidden', !v)
          }
          // 锚点回退链：角标按钮 → 「…」按钮组 → 标题行右缘。
          // 右侧栏展开时角标按钮不渲染（corner 为空且 display:none），此时用按钮组；
          // 空白会话 + 右侧栏展开时两者都不可见，退回标题行右缘，保证卡片不会永远隐藏。
          function findAnchor() {
            const corner = document.querySelector('header[data-window-drag] [data-conversation-header-corner]')
            if (!corner) return null
            const cr = corner.getBoundingClientRect()
            const util = corner.previousElementSibling
            const ur = util ? util.getBoundingClientRect() : null
            const utilOk = !!(ur && ur.width > 0 && ur.height > 0)
            const cornerOk = cr.width > 0 && cr.height > 0
            if (utilOk || cornerOk) {
              const leftRect = utilOk ? ur : cr
              const topRect = cornerOk ? cr : ur
              return { left: leftRect.left, centerY: topRect.top + topRect.height / 2 }
            }
            const row = corner.parentElement
            if (row) {
              const rr = row.getBoundingClientRect()
              if (rr.width > 0 && rr.height > 0) return { left: rr.right, centerY: rr.top + rr.height / 2 }
            }
            return null
          }
          function layoutPair() {
            const pill = pillRef.current
            if (!pill || typeof window === 'undefined') return
            const pr = pill.getBoundingClientRect()
            const bal = document.getElementById('peak-balance-card')
            const wBal = bal ? bal.getBoundingClientRect().width : 0
            const pairWidth = pr.width + (bal ? GAP + wBal : 0)
            const mobile = window.matchMedia('(max-width: 767px) and (orientation: portrait)').matches
            if (mobile) {
              const left = Math.max(8, (window.innerWidth - pairWidth) / 2)
              const bottom = 'calc(env(safe-area-inset-bottom, 0px) + 8px)'
              writeVars({
                '--peak-pair-left': left + 'px',
                '--peak-balance-left': (left + pr.width + GAP) + 'px',
                '--peak-pair-top': 'auto',
                '--peak-balance-top': 'auto',
                '--peak-pair-bottom': bottom,
                '--peak-balance-bottom': bottom,
              })
              setVisible(true)
              return
            }
            const anchor = findAnchor()
            if (anchor) {
              const left = Math.max(8, anchor.left - GAP - pairWidth)
              const top = anchor.centerY - pr.height / 2
              writeVars({
                '--peak-pair-left': left + 'px',
                '--peak-balance-left': (left + pr.width + GAP) + 'px',
                '--peak-pair-top': top + 'px',
                '--peak-balance-top': top + 'px',
                '--peak-pair-bottom': 'auto',
                '--peak-balance-bottom': 'auto',
              })
              setVisible(true)
              return
            }
            // 无锚点：空白首页（未选会话）按设计显示左下角兜底；会话加载中则保持隐藏
            const content = document.querySelector('[data-conversation-content]')
            const blankHome = !!content && !content.hasAttribute('data-conversation-session')
            writeVars(null)
            setVisible(blankHome)
          }
          layoutPair()
          // DOM 变化（头部渲染、会话切换、余额文本到达）即时重定位，rAF 合帧避免抖动
          let raf = 0
          const schedule = () => {
            if (raf) return
            raf = requestAnimationFrame(() => { raf = 0; layoutPair() })
          }
          const mo = new MutationObserver(schedule)
          mo.observe(document.body, {
            childList: true, subtree: true,
            attributes: true, attributeFilter: ['data-content-phase', 'data-conversation-session', 'data-phase'],
          })
          window.addEventListener('resize', layoutPair)
          window.addEventListener('orientationchange', layoutPair)
          const timer = setInterval(layoutPair, 1000)
          return () => {
            mo.disconnect()
            if (raf) cancelAnimationFrame(raf)
            window.removeEventListener('resize', layoutPair)
            window.removeEventListener('orientationchange', layoutPair)
            clearInterval(timer)
            writeVars(null)
            document.documentElement.classList.remove('peak-cards-hidden')
          }
        }, [])

        const ranges = (cfg.peakRanges && cfg.peakRanges.length) ? cfg.peakRanges : DEFAULT_PEAK_RANGES
        const now = beijingAt(Date.now())
        const state = currentState(now, ranges)
        const trans = nextTransition(ranges)
        sharedPeak = { state: state, ranges: ranges }

        const stateLabel = state === 'peak' ? '峰时' : '空闲'
        let pillText = stateLabel
        if (trans) {
          pillText = stateLabel + ' · ' + fmtDuration(trans.minutes) + '后转' + (trans.next === 'peak' ? '峰' : '空闲')
        }

        const toggle = () => {
          const next = !open
          setOpen(next)
          if (next) refresh()
          else setOffset({ dx: 0, dy: 0 }) // 收起时重置拖动偏移，避免胶囊残留在拖动后的位置
        }

        const openSettings = () => {
          setPeakDraft((cfg.peakRanges || DEFAULT_PEAK_RANGES).join('\n'))
          setShowSettings((s) => !s)
        }

        const saveSettings = () => {
          const patch = { peakRanges: parseRangesText(peakDraft) }
          setLoading(true)
          apiCall('setConfig', patch).then((res) => {
            if (res && res.ok) {
              const next = res.config || {}
              const saved = (Array.isArray(next.peakRanges) && next.peakRanges.length)
                ? next.peakRanges
                : DEFAULT_PEAK_RANGES.slice()
              next.peakRanges = saved
              setCfg(next)
              setPeakDraft(saved.join('\n'))
              setError(null)
              setShowSettings(false)
              setLoading(false)
            } else {
              setError((res && res.error) || '保存失败')
              setLoading(false)
            }
          }).catch((err) => {
            setError(String(err && err.message ? err.message : err))
            setLoading(false)
          })
        }

        const onDown = (e) => {
          const t = e.target
          if (t && typeof t.closest === 'function' && t.closest('button, a, input, textarea, label')) return
          const el = e.currentTarget
          if (el && typeof el.setPointerCapture === 'function') {
            try { el.setPointerCapture(e.pointerId) } catch (err) {}
          }
          dragRef.current = { sx: e.clientX, sy: e.clientY, dx: offset.dx, dy: offset.dy }
        }
        const onMove = (e) => {
          const d = dragRef.current
          if (!d) return
          setOffset({ dx: d.dx + (e.clientX - d.sx), dy: d.dy + (e.clientY - d.sy) })
        }
        const onUp = () => { dragRef.current = null }

        const note = state === 'peak'
          ? '当前为峰时（工作日 09:00–12:00 / 14:00–18:00）'
          : '当前为空闲时段（工作日非高峰、周末或法定节假日）'

        let body = null
        if (loading) {
          body = React.createElement('div', { className: 'pkv-loading' }, '加载中…')
        } else if (error) {
          body = React.createElement('div', { className: 'pkv-body' }, React.createElement('div', { className: 'pkv-error' }, error))
        } else {
          body = React.createElement('div', { className: 'pkv-body' },
            React.createElement('div', { className: 'pkv-state' },
              React.createElement('span', null, stateLabel),
            ),
            React.createElement('div', { className: 'pkv-note' }, note),
            React.createElement('div', { className: 'pkv-meta' }, '峰时区间：' + ranges.join(' / ') + '（仅工作日）'),
            React.createElement('div', { className: 'pkv-meta' }, '周末、法定节假日：全天空闲'),
            React.createElement('div', { className: 'pkv-meta' }, '时区：北京时间（Asia/Shanghai）'),
            React.createElement('div', { className: 'pkv-meta' }, '节假日表：2026–2027 国务院安排'),
          )
        }

        const settingsPanel = React.createElement('div', { className: 'pkv-settings' },
          React.createElement('label', { className: 'pkv-field' },
            React.createElement('span', null, '峰时区间（每行一个 HH:MM-HH:MM）'),
            React.createElement('textarea', { value: peakDraft, placeholder: '09:00-12:00\n14:00-18:00', onChange: (e) => setPeakDraft(e.target.value) }),
          ),
          React.createElement('div', { className: 'pkv-meta' }, '仅工作日生效；周末和法定节假日自动全天空闲。'),
          React.createElement('div', { className: 'pkv-actions', style: { padding: '10px 0 0' } },
            React.createElement('button', { type: 'button', className: 'pkv-btn primary', onClick: saveSettings }, '保存'),
          ),
        )

        const card = React.createElement('div', { className: 'pkv-card' },
          React.createElement('div', { className: 'pkv-head', onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp },
            React.createElement('span', { className: 'pkv-title' }, '峰谷提醒'),
            React.createElement('button', { type: 'button', className: 'pkv-x', onClick: toggle, title: '收起' }, '\u00d7'),
          ),
          body,
          showSettings ? settingsPanel : null,
          React.createElement('div', { className: 'pkv-actions' },
            React.createElement('button', { type: 'button', className: 'pkv-btn', onClick: openSettings }, showSettings ? '完成' : '设置'),
            React.createElement('button', { type: 'button', className: 'pkv-btn', onClick: refresh, disabled: loading }, '刷新'),
          ),
        )

        const pill = React.createElement('div', { ref: pillRef, className: 'pkv-pill ' + state, onClick: toggle, title: '峰谷时间提醒' },
          React.createElement('span', null, pillText),
        )

        return React.createElement('div', { className: 'pkv-root', style: { transform: 'translate(' + offset.dx + 'px,' + offset.dy + 'px)' } },
          open ? card : null,
          pill,
        )
      }
    }

    // ═══════════════════════════════════════════════════════════════
    //  D) 峰时 DeepSeek 官方模型发送守卫（捕获阶段拦截发送，确认后放行）
    // ═══════════════════════════════════════════════════════════════
    // 官方 DeepSeek 的两个 provider：API Key 路由与账号登录路由
    var OFFICIAL_PROVIDERS = { 'deepseek-official': 1, 'deepseek-account': 1 }
    var GUARD_SEND_LABEL = '发送消息' // 兜底文案；实际文案在点击时惰性解析（词典注册晚于本模块加载）
    var redispatching = false
    var guardTranslator = null

    function currentModelIsOfficialDeepseek() {
      var spans = document.querySelectorAll('[data-composer-card] [data-provider-id]')
      for (var i = 0; i < spans.length; i++) {
        if (OFFICIAL_PROVIDERS[spans[i].getAttribute('data-provider-id')]) return true
      }
      return false
    }

    function peakRangesNow() {
      return (sharedPeak && sharedPeak.ranges && sharedPeak.ranges.length) ? sharedPeak.ranges : DEFAULT_PEAK_RANGES
    }

    function isWorkdayClient(now) {
      if (now.day === 0 || now.day === 6) return false
      return HOLIDAYS[now.y + '-' + pad2(now.mo) + '-' + pad2(now.d)] !== 1
    }

    function isPeakNow() {
      var now = beijingNow()
      if (!now || !isWorkdayClient(now)) return false
      var mins = now.h * 60 + now.m
      return peakRangesNow().some(function (r) { return inRange(mins, r) })
    }

    function humanMinutes(min) {
      if (min == null) return ''
      var d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60
      var parts = []
      if (d > 0) parts.push(d + '天')
      if (h > 0) parts.push(h + '小时')
      if (m > 0 || parts.length === 0) parts.push(m + '分钟')
      return parts.join('')
    }

    function minutesUntilValley() {
      var ranges = peakRangesNow()
      var nowMs = Date.now()
      if (currentState(beijingAt(nowMs), ranges) !== 'peak') return ''
      for (var i = 1; i <= 14 * 1440; i++) {
        if (currentState(beijingAt(nowMs + i * 60000), ranges) !== 'peak') return i
      }
      return null
    }

    var WARN_STYLE_ID = 'peak-model-warn-style'
    function ensureWarnStyle() {
      if (document.getElementById(WARN_STYLE_ID)) return
      var style = document.createElement('style')
      style.id = WARN_STYLE_ID
      style.textContent = [
        '#peak-model-warn-overlay{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);font:14px/1.6 system-ui,sans-serif}',
        '#peak-model-warn{width:min(420px,calc(100vw - 32px));background:#111827;border:1px solid #374151;border-radius:12px;padding:20px;color:#e5e7eb;box-shadow:0 12px 32px rgba(0,0,0,.4)}',
        '#peak-model-warn h3{margin:0 0 10px;font-size:15px;color:#fecaca;font-weight:600}',
        '#peak-model-warn .warn-text{margin:0 0 18px;color:#d1d5db;font-size:14px}',
        '#peak-model-warn .warn-actions{display:flex;gap:10px}',
        '#peak-model-warn .warn-btn{flex:1;padding:8px 0;border-radius:8px;font-size:14px;cursor:pointer;border:1px solid transparent}',
        '#peak-model-warn .warn-ok{background:#7f1d1d;color:#fecaca}',
        '#peak-model-warn .warn-ok:hover{background:#991b1b}',
        '#peak-model-warn .warn-cancel{background:transparent;color:#9ca3af;border-color:#374151}',
        '#peak-model-warn .warn-cancel:hover{background:#1f2937}',
      ].join('')
      document.head.appendChild(style)
    }

    function showWarnDialog(origin) {
      ensureWarnStyle()
      var old = document.getElementById('peak-model-warn-overlay')
      if (old) old.remove()
      var remain = minutesUntilValley()
      var overlay = document.createElement('div')
      overlay.id = 'peak-model-warn-overlay'
      var box = document.createElement('div')
      box.id = 'peak-model-warn'
      var h = document.createElement('h3')
      h.textContent = '当前为峰时'
      var p = document.createElement('p')
      p.className = 'warn-text'
      p.textContent = (remain ? humanMinutes(remain) : '即将') + '后转谷。你确定要现在使用 Deepseek 模型吗？'
      var actions = document.createElement('div')
      actions.className = 'warn-actions'
      var ok = document.createElement('button')
      ok.className = 'warn-btn warn-ok'
      ok.textContent = '确定'
      var cancel = document.createElement('button')
      cancel.className = 'warn-btn warn-cancel'
      cancel.textContent = '取消'
      ok.addEventListener('click', function () {
        overlay.remove()
        redispatchSend(origin)
      })
      cancel.addEventListener('click', function () { overlay.remove() })
      actions.appendChild(ok)
      actions.appendChild(cancel)
      box.appendChild(h)
      box.appendChild(p)
      box.appendChild(actions)
      overlay.appendChild(box)
      document.body.appendChild(overlay)
      ok.focus()
    }

    function sendButton() {
      var card = document.querySelector('[data-composer-card]')
      if (!card) return null
      // 惰性解析发送按钮文案：词典可能在本模块加载后才注册
      var label = GUARD_SEND_LABEL
      try {
        if (guardTranslator && typeof guardTranslator === 'function') {
          var l = guardTranslator('input.send')
          if (typeof l === 'string' && l && l !== 'input.send') label = l
        }
      } catch (e) {}
      var btns = card.querySelectorAll('button')
      for (var i = btns.length - 1; i >= 0; i--) {
        var b = btns[i]
        var cls = (b.className || '').split(/\s+/)
        var isPrimary = false
        for (var j = 0; j < cls.length; j++) {
          if (/_primary$/.test(cls[j])) { isPrimary = true; break }
        }
        if (!isPrimary) continue
        if ((b.getAttribute('aria-label') || '') === label) return b
      }
      return null
    }

    function redispatchSend(origin) {
      redispatching = true
      try {
        if (origin === 'key') {
          var editor = document.querySelector('[data-composer-card] [contenteditable="true"]')
          if (editor) {
            editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
          }
        } else {
          var btn = sendButton()
          if (btn) btn.click()
        }
      } finally {
        setTimeout(function () { redispatching = false }, 0)
      }
    }

    function setupGuard(ctx) {
      // 捕获翻译器（不做一次性解析：conversation 词典可能晚于本模块注册）
      try {
        if (ctx.locale && typeof ctx.locale.bind === 'function') {
          guardTranslator = ctx.locale.bind('conversation')
        }
      } catch (e) {}

      function onClickSend(e) {
        if (redispatching) return
        if (e.defaultPrevented || e.button !== 0) return
        var target = e.target
        if (!(target && target.closest && target.closest('[data-composer-card]'))) return
        if (!currentModelIsOfficialDeepseek() || !isPeakNow()) return
        var btn = sendButton()
        if (!btn) return
        e.preventDefault()
        e.stopPropagation()
        showWarnDialog('click')
      }

      function onKeyDown(e) {
        if (redispatching) return
        if (e.defaultPrevented || e.key !== 'Enter') return
        if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return
        if (e.isComposing || e.keyCode === 229 || e.repeat) return
        var t = e.target
        var editor = t && t.closest ? t.closest('[contenteditable="true"]') : null
        if (!editor) return
        var card = editor.closest('[data-composer-card]')
        if (card) {
          var btns = card.querySelectorAll('button')
          for (var i = 0; i < btns.length; i++) {
            // 命令菜单打开时 Enter 是选中菜单项，不做拦截
            if (btns[i].getAttribute('aria-expanded') === 'true') return
          }
        }
        if (!currentModelIsOfficialDeepseek() || !isPeakNow()) return
        e.preventDefault()
        e.stopPropagation()
        showWarnDialog('key')
      }

      document.addEventListener('click', onClickSend, true)
      document.addEventListener('keydown', onKeyDown, true)
      if (typeof ctx.effect === 'function') {
        ctx.effect(function () {
          return function () {
            document.removeEventListener('click', onClickSend, true)
            document.removeEventListener('keydown', onKeyDown, true)
            var overlay = document.getElementById('peak-model-warn-overlay')
            if (overlay) overlay.remove()
            var style = document.getElementById(WARN_STYLE_ID)
            if (style) style.remove()
          }
        }, 'dsh-peak-companion: peak model guard')
      }
    }

    // ---------- 合并入口 ----------
    function apply(ctx) {
      const slots = ctx.get('slots')
      // 先隐藏再创建卡片：定位由组件的 layoutPair 完成，避免首帧闪现在兜底位置。
      // 若 slots 服务不可用（组件不会挂载、无人定位），则不隐藏，沿用兜底位置。
      if (slots !== undefined) document.documentElement.classList.add('peak-cards-hidden')
      reminder.apply(ctx)
      setupGuard(ctx)
      const removeStyles = insertStyles(CSS)
      if (typeof ctx.effect === 'function') {
        ctx.effect(function () {
          return function () {
            removeStyles()
            document.documentElement.classList.remove('peak-cards-hidden')
          }
        }, 'dsh-peak-companion: styles')
      }
      if (slots === undefined) return
      const PeakValleyWidget = createPeakValleyWidget(ctx)
      slots.inject('shell.overlay', () => slots.register(
        { name: 'shell.overlay', id: 'dsh-peak-companion', order: 9000, label: '峰谷提醒' },
        () => React.createElement(PeakValleyWidget),
      ))
    }

    exports.apply = apply
    exports.inject = ['timer']
    return module.exports
  },
})