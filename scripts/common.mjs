// daily-sync.mjs と monthly-recap.mjs が共通で使う道具。
// 外のページを読む取り方（しつこく試す・失敗しても止まらない）と、Supabase への読み書き。

export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
export const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.VITE_SUPABASE_ANON_KEY
if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('SUPABASE_URL と SUPABASE_KEY を設定してください')

export const UA = { 'User-Agent': 'Mozilla/5.0 (team-mirai-archive sync)', 'Accept-Language': 'ja' }

// 外から読むときの注意と、読めなかったページ。最後にまとめて出す。
export const warnings = []
export const failures = []

// 外のページを読む。一度の失敗で全部を止めないよう、間をあけて3回まで試し、
// それでも駄目なら null を返して先へ進む（呼んだ側は finish() で終了コードにする）。
export async function grab(url, opts = {}, label = url) {
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(url, opts)
      if (res.ok || res.status === 404 || opts.redirect === 'manual') return res
      if (i === 3) { failures.push(`${label}: ${res.status}`); return null }
    } catch (e) {
      if (i === 3) { failures.push(`${label}: ${e.code || e.message}`); return null }
    }
    await new Promise((r) => setTimeout(r, i * 3000))
  }
  return null
}

const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' }
export async function db(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } })
  const text = await res.text()
  if (!res.ok) throw new Error(`${res.status} ${path} ${text}`)
  return text ? JSON.parse(text) : null
}

export const jstDate = (d) => new Date(new Date(d).getTime() + 9 * 3600000).toISOString().slice(0, 10)
export const videoIdOf = (u) => (String(u || '').match(/(?:youtu\.be\/|v=|live\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/) || [])[1]
export const plain = (s) => s.replace(/[\s　]/g, '')

// 話題タグ（既存のタグ名）とキーワード
export const TOPICS = [
  ['消費税減税', /消費税|消費減税/],
  ['情報漏洩', /サイバー|情報漏洩|情報漏えい/],
  ['選挙制度', /定数削減|選挙制度|比例定数/],
  ['政治と金の問題', /調研費|政治資金|政治とカネ|政治と金/],
  ['裏話', /チみラジ/],
  ['雇用', /雇用|失業/],
  ['社会保障国民会議', /社会保障国民会議/],
]

export async function isShort(id) {
  const res = await grab(`https://www.youtube.com/shorts/${id}`, { headers: UA, redirect: 'manual' }, `YouTube shorts 判定 ${id}`)
  return res?.status === 200
}

// 読めなかったときは null を返す（長さを空のまま上書きしないため）
export async function videoInfo(id) {
  // 海外のサーバー（GitHub Actions）では同意画面が出て長さが読めないことがあるため、同意済みの Cookie を付ける
  const headers = { ...UA, Cookie: 'CONSENT=YES+cb; SOCS=CAI' }
  const res = await grab(`https://www.youtube.com/watch?v=${id}&hl=ja`, { headers }, `YouTube 動画 ${id}`)
  if (!res) return null
  const html = await res.text()
  const str = (key) => {
    const m = html.match(new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`))
    return m ? JSON.parse(`"${m[1]}"`) : ''
  }
  const ms = Number((html.match(/"approxDurationMs":"(\d+)"/) || [])[1] || 0)
  const sec = Number((html.match(/"lengthSeconds":"(\d+)"/) || [])[1] || 0) || Math.round(ms / 1000)
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60
  const two = (n) => String(n).padStart(2, '0')
  return {
    title: str('title'),
    channel: str('ownerChannelName'),
    publishDate: (html.match(/"publishDate":"([^"]*)"/) || [])[1] || '',
    description: str('shortDescription').slice(0, 3000),
    seconds: sec,
    duration: sec ? (h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`) : '',
    live: /"isLiveContent":true/.test(html),
    upcoming: /"isUpcoming":true/.test(html) || /"isLive":true/.test(html),
  }
}

/** 注意と失敗をまとめて出し、読めなかったページがあれば終了コード1にする。 */
export function finish() {
  for (const w of warnings) console.warn(`注意: ${w}`)
  if (!failures.length) return
  // 読めた分はすでに書き込んである。気づけるように、ここで初めて失敗として終わる。
  for (const f of failures) console.error(`読めませんでした: ${f}`)
  console.error(`${failures.length} 件が読めませんでした（書き込んだ分はそのままです）`)
  process.exitCode = 1
}
