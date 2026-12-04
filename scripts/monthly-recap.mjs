// 月1回の自動追加: チームみらい公式の「今月の成果」ページから、
// タイムラインを party_achievements に、まだ無い動画を reports に足す。
//
// 使い方: SUPABASE_URL=... SUPABASE_KEY=... node scripts/monthly-recap.mjs [--dry-run] [--months=3]
//
// ページ: https://team-mir.ai/monthly/YYYY-MM/recap.html
// 中の <script> に const … = [{date, side, who, title, url, stage, pj, kind, imp, press, extra, …}] が入っている。
// まだ公開されていない月は 404 なので、そのまま飛ばす。
// すでにある項目（日付＋題名）・動画（動画ID）は足さないので、何度動かしても重ならない。

import {
  db, grab, finish, isShort, videoInfo, videoIdOf, plain, warnings, UA, TOPICS,
} from './common.mjs'

const DRY_RUN = process.argv.includes('--dry-run')
const MONTHS = Number((process.argv.find((a) => a.startsWith('--months=')) || '--months=3').slice(9))
const FIRST_MONTH = '2026-10' // これより前の月のページは無い

const recapUrl = (month) => `https://team-mir.ai/monthly/${month}/recap.html`

/** 今月からさかのぼって n か月分の「YYYY-MM」。日本時間で数える。 */
export function monthsToCheck(n, now = new Date()) {
  const jst = new Date(now.getTime() + 9 * 3600000)
  const out = []
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth() - i, 1))
    const month = d.toISOString().slice(0, 7)
    if (month < FIRST_MONTH) break
    out.push(month)
  }
  return out.reverse()
}

/** recap ページの <script> から、タイムラインの配列を取り出す。 */
export function timelineOf(html) {
  const js = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
  const lists = []
  for (const m of js.matchAll(/const [A-Z_]+ = (\[)/g)) {
    const start = m.index + m[0].length - 1
    // 対応する ] を括弧の対応で探す（文字列の中の括弧は数えない）
    let depth = 0, inStr = false, esc = false, end = -1
    for (let i = start; i < js.length; i++) {
      const c = js[i]
      if (inStr) {
        if (esc) esc = false
        else if (c === '\\') esc = true
        else if (c === '"') inStr = false
        continue
      }
      if (c === '"') inStr = true
      else if (c === '[') depth++
      else if (c === ']') { depth--; if (depth === 0) { end = i; break } }
    }
    if (end < 0) continue
    try { lists.push(JSON.parse(js.slice(start, end + 1))) } catch { /* 配列でないものは飛ばす */ }
  }
  // 日付と題名を持つものがタイムライン（STAGES などの飾り用の配列と見分ける）
  return lists.find((a) => a[0]?.date && a[0]?.title) || []
}

/** タイムラインの1件を party_achievements の1行にする。 */
export function toAchievement(it, month) {
  const who = it.who?.length ? `・${it.who.join('・')}` : ''
  const lines = [`${it.side}${who}／${it.stage}${it.appear ? '／出演・登壇' : ''}`]
  if (it.pj) lines.push(`プロジェクト: ${it.pj}`)
  if (it.kind) lines.push(`種別: ${it.kind}`)
  for (const [name, url] of it.press || []) lines.push(`報道: ${name}${url ? ` ${url}` : ''}`)
  for (const [label, url] of it.extra || []) lines.push(`${label}: ${url}`)
  lines.push(`出典: チームみらい今月の成果 ${month.replace('-', '年')}月 ${recapUrl(month)}`)
  const impact = [
    it.hl ? `注目${it.hl_title && it.hl_title !== it.title ? `: ${it.hl_title}` : ''}` : '',
    it.imp ? `X ${it.imp}imp` : '',
  ].filter(Boolean).join(' / ')
  return {
    id: crypto.randomUUID(),
    achievement_date: `${month.slice(0, 4)}-${it.date}`,
    title: it.title,
    summary: lines.join('\n'),
    impact,
    link_url: it.url || recapUrl(month),
  }
}

async function main() {
  const [members, agenda, achievements, reports, activities] = await Promise.all([
    db('members?select=id,name'),
    db('agenda?select=id,name'),
    db('party_achievements?select=achievement_date,title'),
    db('reports?select=youtube_url'),
    db('member_monthly_activities?select=link_url'),
  ])
  const tagId = (name) => agenda.find((a) => a.name === name)?.id
  const memberId = (who) => members.find((m) => plain(m.name).startsWith(who))?.id
  const haveAchievements = new Set(achievements.map((a) => `${a.achievement_date}|${a.title}`))
  const haveVideos = new Set([
    ...reports.map((r) => videoIdOf(r.youtube_url)),
    ...activities.map((a) => videoIdOf(a.link_url)),
  ].filter(Boolean))

  const newAchievements = []
  const newReports = []
  const months = monthsToCheck(MONTHS)

  for (const month of months) {
    const res = await grab(recapUrl(month), { headers: UA }, `今月の成果 ${month}`)
    if (!res) continue
    if (res.status === 404) { console.log(`${month}: まだ公開されていません`); continue }
    const items = timelineOf(await res.text())
    if (!items.length) { warnings.push(`${month} のタイムラインが読めません（ページの作りが変わったかも）`); continue }
    console.log(`${month}: ${items.length} 件`)

    for (const it of items) {
      const row = toAchievement(it, month)
      const key = `${row.achievement_date}|${row.title}`
      if (haveAchievements.has(key)) continue
      haveAchievements.add(key)
      newAchievements.push(row)
    }

    // タイムラインの中の YouTube 動画で、動画にも活動にも無いもの → 関連動画 / ショート
    for (const it of items) {
      const id = videoIdOf(it.url || '')
      if (!id || haveVideos.has(id)) continue
      haveVideos.add(id)
      const info = await videoInfo(id)
      if (!info || info.upcoming) continue
      const short = info.seconds > 0 && info.seconds <= 60 && await isShort(id)
      const kind = short ? 'ショート' : '関連動画'
      const title = (info.title || it.title).replace(/\s*#\S+/g, '').trim() || info.title || it.title
      const who = (it.who || []).map(memberId).filter(Boolean)
      if (who.length !== (it.who || []).length) warnings.push(`出演者が見つかりません: ${it.who?.join('・')}（${it.title}）`)
      newReports.push({
        id: crypto.randomUUID(),
        title,
        report_date: `${month.slice(0, 4)}-${it.date}`,
        content: info.description,
        youtube_url: short ? `https://youtube.com/shorts/${id}` : `https://youtu.be/${id}`,
        video_duration: short ? '' : info.duration,
        member_ids: who,
        agenda_ids: [...new Set([
          ...TOPICS.filter(([, re]) => re.test(title)).map(([n]) => tagId(n)),
          tagId(kind),
        ].filter(Boolean))],
      })
    }
  }

  console.log(`成果 ${newAchievements.length} 件`)
  for (const a of newAchievements) console.log(`  ${a.achievement_date} ${a.title}`)
  console.log(`動画 ${newReports.length} 件`)
  for (const r of newReports) console.log(`  ${r.report_date} ${r.title}`)
  if (DRY_RUN) return console.log('（--dry-run のため書き込んでいません）')

  // 一度に送る量が多いと弾かれるので50件ずつ
  for (let i = 0; i < newAchievements.length; i += 50) {
    await db('party_achievements', {
      method: 'POST',
      body: JSON.stringify(newAchievements.slice(i, i + 50)),
      headers: { Prefer: 'return=minimal' },
    })
  }
  if (newReports.length) {
    await db('reports', { method: 'POST', body: JSON.stringify(newReports), headers: { Prefer: 'return=minimal' } })
  }
  console.log('書き込み完了')
}

main().then(finish).catch((e) => {
  console.error(e)
  process.exit(1)
})
