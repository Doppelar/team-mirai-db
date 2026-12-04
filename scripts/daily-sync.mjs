// 毎日の自動追加: YouTube と党の「国会記録」note から、新しい動画と議員の活動を Supabase に足す。
// 使い方: SUPABASE_URL=... SUPABASE_KEY=... node scripts/daily-sync.mjs [--dry-run] [--days=7]
//
// YouTube のチャンネルは、サイトの「出演者」に登録された youtube_url から読む。
// - 公式・安野さんのチャンネル → reports（週報 / 関連動画 / ショート）
// - ほかの出演者のチャンネル（ショート以外） → member_monthly_activities
// - 議員の note（NOTE_ACCOUNTS） → member_monthly_activities
// - 党の「国会記録」note（質疑・発言・討論の全文） → member_monthly_activities
// - 議員の公式サイトの「国会での活動」（HOMEPAGE_SOURCES） → 質疑のテーマを題名にする・なければ足す
// X・Instagram・Threads・TikTok はログインなしで投稿を読めないため対象外。
// すでにある動画（動画ID）・活動（リンク）は足さない。

import {
  db, grab, finish, isShort, videoInfo, videoIdOf, jstDate, plain, warnings, UA, TOPICS,
} from './common.mjs'

const DRY_RUN = process.argv.includes('--dry-run')
const DAYS = Number((process.argv.find((a) => a.startsWith('--days=')) || '--days=7').slice(7))

const since = new Date(Date.now() - DAYS * 86400000)

// 動画（reports）として登録する出演者。shorts: ショートも足すか
const VIDEO_MEMBERS = [
  { member: 'チームみらい公式', shorts: true },
  { member: '安野', shorts: false },
]
// 議員の note（サイトに note の欄がないのでここに書く）
const NOTE_ACCOUNTS = [
  { account: 'ymineshima_mirai', member: '峰島' },
  { account: 'btaros', member: '須田' },
  { account: 'aoifurukawa', member: '古川' },
  { account: 'dobassie', member: '土橋' },
]
const NOTE_RSS = 'https://note.com/team_mirai_log/rss'
// 「国会での活動」を載せている議員の公式サイト（RSS がないのでページから読む）
const HOMEPAGE_SOURCES = [{ url: 'https://eitarosuda.com/', member: '須田', house: '衆議院' }]
// 公式サイトの質疑カード: <a class="qa" href="…"> … 2026.7.22<span class="qa-c">国土交通委員会</span> … <div class="qa-t">テーマ</div>
const QA_CARD = /<a class="qa" href="([^"]+)"[\s\S]*?class="qa-date">(\d{4})\.(\d{1,2})\.(\d{1,2})<span class="qa-c">([^<]+)<\/span>[\s\S]*?class="qa-t">([^<]+)</g
// 自動で付けた題名（手で直していないもの）
const AUTO_TITLE = /^\S+で(質疑・発言|質疑|発言|討論|質問)$/

// 動画のハッシュタグや note の名前（漢字）→ 出演者名の頭（DB の名前は空白を除いて前方一致で探す）
const ALIASES = {
  峰島侑也: '峰島', 高山聡史: '高山', 河合道雄: '河合', 古川あおい: '古川', 土橋章宏: '土橋',
  武藤かず子: '武藤', 安野貴博: '安野', 林拓海: '林', 小林修平: '小林', 須田英太郎: '須田',
  山田瑛理: '山田えり', 宇佐美登: '宇佐美', 加藤直樹: '加藤直樹', 山田ゆうじ: '山田ゆうじ',
}
// 定例会見に分ける題名
const PRESS = /定例会見|党首会見|ぶら下がり会見|記者会見/
const decode = (s) =>
  s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&amp;/g, '&')
const tag = (xml, name) => decode((xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)) || [])[1] || '').trim()
// 配信予定のときの題名から「開始予定」の部分を外し、題名の日付を返す。書き方の例:
//   …NEWS (2026年11月27日19:00頃開始予定)        → …NEWS
//   …党首会見 (2026年9月17日）　開始予定11:00〜   → …党首会見 (2026年9月17日）
//   …シェアする配信｜2026年10月9日20:30〜開始予定 → …シェアする配信
function unschedule(title) {
  const d = title.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
  if (!/開始予定/.test(title) || !d) return { title, date: null }
  const cleaned = title
    .replace(/\s*[(（][^()（）]*開始予定[^()（）]*[)）]/, '')
    .replace(/\s*[｜|]\s*\d{4}年\d{1,2}月\d{1,2}日\s*[\d:：]*〜?\s*開始予定/, '')
    .replace(/[\s　]*開始予定\s*[\d:：]*〜?/, '')
    .trim()
  return { title: cleaned, date: `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` }
}

async function feed(channelId) {
  const res = await grab(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: UA }, `YouTube RSS ${channelId}`)
  if (!res) return []
  return (await res.text()).split('<entry>').slice(1).map((e) => ({
    id: tag(e, 'yt:videoId'), title: tag(e, 'title'), published: tag(e, 'published'),
  }))
}

// youtube.com/channel/UC… はそのまま、@ハンドルはチャンネルのページから ID を読む
async function channelIdOf(url) {
  const direct = url.match(/\/channel\/(UC[A-Za-z0-9_-]{22})/)
  if (direct) return direct[1]
  const handle = url.match(/\/@([^/?#]+)/)
  if (!handle) return null
  const res = await grab(`https://www.youtube.com/@${handle[1]}`, { headers: UA }, `YouTube チャンネル @${handle[1]}`)
  if (!res) return null
  const html = await res.text()
  return (html.match(/"externalId":"(UC[A-Za-z0-9_-]{22})"/) || [])[1] || null
}

async function main() {
  const [members, agenda, reports, activities] = await Promise.all([
    db('members?select=id,name,youtube_url'),
    db('agenda?select=id,name'),
    db('reports?select=id,title,report_date,youtube_url,video_duration'),
    db('member_monthly_activities?select=id,link_url,title'),
  ])
  const member = (head) => members.find((m) => plain(m.name).startsWith(head) || (head === 'チームみらい公式' && m.name.includes('公式')))
  const tagId = (name) => agenda.find((a) => a.name === name)?.id
  const haveVideos = new Set(reports.map((r) => videoIdOf(r.youtube_url)).filter(Boolean))
  const haveLinks = new Set(activities.map((a) => a.link_url).filter(Boolean))
  const membersIn = (text) =>
    Object.entries(ALIASES).filter(([k]) => text.includes(k)).map(([, v]) => member(v)).filter(Boolean)

  const newReports = []
  const newActivities = []

  // サイトに登録された YouTube を、チャンネルIDにする
  const channels = []
  for (const m of members) {
    if (!m.youtube_url) continue
    const id = await channelIdOf(m.youtube_url)
    if (!id) { warnings.push(`YouTube のチャンネルが読めません: ${m.name} ${m.youtube_url}`); continue }
    const video = VIDEO_MEMBERS.find((v) => member(v.member)?.id === m.id)
    channels.push({ id, member: m, video: Boolean(video), shorts: video?.shorts ?? false })
  }

  // 1. 公式・安野さんのチャンネル → 動画
  for (const ch of channels.filter((c) => c.video)) {
    for (const v of await feed(ch.id)) {
      if (new Date(v.published) < since || haveVideos.has(v.id)) continue
      const short = await isShort(v.id)
      if (short && !ch.shorts) continue
      const info = await videoInfo(v.id)
      if (!info || info.upcoming) continue // 読めなかったもの・配信前や配信中のものは、次の回にまわす
      const kind = short ? 'ショート' : /週刊チームみらいNEWS|週次報告/.test(v.title) ? '週報' : PRESS.test(v.title) ? '定例会見' : '関連動画'
      const who = membersIn(v.title)
      const fallback = ch.member
      const tags = [...TOPICS.filter(([, re]) => re.test(v.title)).map(([n]) => tagId(n)), tagId(kind)].filter(Boolean)
      const planned = unschedule(v.title.replace(/\s*#\S+/g, '').trim() || v.title)
      newReports.push({
        id: crypto.randomUUID(),
        title: planned.title,
        report_date: planned.date || jstDate(v.published),
        content: info.description,
        youtube_url: short ? `https://youtube.com/shorts/${v.id}` : `https://youtu.be/${v.id}`,
        video_duration: short ? '' : info.duration,
        member_ids: (who.length ? who : fallback ? [fallback] : []).map((m) => m.id),
        agenda_ids: [...new Set(tags)],
      })
      haveVideos.add(v.id)
    }
  }

  // 2. ほかの出演者のチャンネル → 活動（ショートは除く）
  for (const ch of channels.filter((c) => !c.video)) {
    const m = ch.member
    for (const v of await feed(ch.id)) {
      const link = `https://www.youtube.com/watch?v=${v.id}`
      if (new Date(v.published) < since || haveLinks.has(link) || haveVideos.has(v.id)) continue
      if (await isShort(v.id)) continue
      newActivities.push({
        member_id: m.id, activity_month: jstDate(v.published), committee: 'YouTube',
        title: v.title.replace(/\s*#\S+/g, '').trim() || v.title, content: '本人の YouTube チャンネルで公開。', link_url: link,
      })
      haveLinks.add(link)
    }
  }

  // 3. 議員の note → 活動
  for (const n of NOTE_ACCOUNTS) {
    const m = member(n.member)
    if (!m) { warnings.push(`出演者が見つかりません: ${n.member}`); continue }
    const res = await grab(`https://note.com/${n.account}/rss`, { headers: UA }, `note ${n.account}`)
    if (!res?.ok) continue
    for (const item of (await res.text()).split('<item>').slice(1)) {
      const link = tag(item, 'link')
      const pub = tag(item, 'pubDate')
      if (!link || haveLinks.has(link) || new Date(pub) < since) continue
      const desc = tag(item, 'description').replace(/<[^>]+>/g, ' ').replace(/続きをみる/g, '').replace(/\s+/g, ' ').trim()
      newActivities.push({
        member_id: m.id, activity_month: jstDate(pub), committee: 'note',
        title: tag(item, 'title'), content: desc.slice(0, 500), link_url: link,
      })
      haveLinks.add(link)
    }
  }

  // 4. 国会記録 note → 活動
  const rssRes = await grab(NOTE_RSS, { headers: UA }, '国会記録 note')
  const rss = rssRes?.ok ? await rssRes.text() : ''
  for (const item of rss.split('<item>').slice(1)) {
    const title = tag(item, 'title')
    const link = tag(item, 'link')
    const pub = tag(item, 'pubDate')
    if (!link || haveLinks.has(link) || new Date(pub) < since) continue
    // 例: 【全文】衆議院 内閣委員会 質疑／国会対策委員長・高山聡史（2026年11月18日）
    //     【全文】衆議院本会議 健康保険法等改正案に対する討論／チームみらい 政調会長・古川あおい（2026年4月28日）
    const head = title.match(/^【全文】(衆議院|参議院)\s*(.+?)／/)
    if (!head) { warnings.push(`読めない題名: ${title}`); continue }
    const name = Object.keys(ALIASES).find((k) => title.replace(/[\s・]/g, '').includes(k))
    const m = name ? member(ALIASES[name]) : null
    if (!m) { warnings.push(`出演者が見つかりません: ${title}`); continue }
    const [, house, rest] = head
    const simple = rest.trim().match(/^(\S+?)\s*(質疑・発言|質疑|発言|討論|質問)$/)
    const body = simple ? simple[1] : rest.trim().split(/\s+/)[0]
    const d = title.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
    const desc = tag(item, 'description').replace(/<[^>]+>/g, ' ').replace(/続きをみる/g, '').replace(/\s+/g, ' ').trim()
    const detail = (desc.match(/(案件[＝:：][\s\S]*|答弁者[＝:：][\s\S]*)$/) || [])[1] || ''
    newActivities.push({
      member_id: m.id,
      // 題名の日付が切れていれば公開日
      activity_month: d ? `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}` : jstDate(pub),
      committee: `${house} ${body}`,
      title: simple ? `${body}で${simple[2]}` : rest.trim(),
      content: (detail || desc).slice(0, 1000) || '質問と答弁の全文は、リンク先の国会記録（note）で読めます。',
      link_url: link,
    })
    haveLinks.add(link)
  }

  // 5. 議員の公式サイトの「国会での活動」→ 質疑のテーマを題名にする（なければ足す）
  const titleUpdates = []
  for (const site of HOMEPAGE_SOURCES) {
    const m = member(site.member)
    if (!m) { warnings.push(`出演者が見つかりません: ${site.member}`); continue }
    const res = await grab(site.url, { headers: UA }, `公式サイト ${site.url}`)
    if (!res?.ok) continue
    const cards = [...(await res.text()).matchAll(QA_CARD)]
    if (!cards.length) warnings.push(`公式サイトの国会活動が読めません（ページの作りが変わったかも）: ${site.url}`)
    const content = `${m.name.replace(/[\s　]/g, '')}さんの公式サイト（${new URL(site.url).host}）の「国会での活動」より。質疑の全文はリンク先で読めます。`
    for (const [, link, y, mo, d, committee, topic0] of cards) {
      const topic = decode(topic0).trim()
      const pending = newActivities.find((a) => a.link_url === link)
      const saved = activities.find((a) => a.link_url === link)
      if (pending) Object.assign(pending, { title: topic, content })
      else if (saved) {
        // 自動で付けた題名（「〜で質疑」など）のときだけ差し替える。手で直した題名は残す
        if (saved.title !== topic && AUTO_TITLE.test(saved.title)) titleUpdates.push({ id: saved.id, title: topic, content, label: `${m.name} ${topic}` })
      } else {
        newActivities.push({
          member_id: m.id, activity_month: `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`,
          committee: `${site.house} ${decode(committee).trim()}`, title: topic, content, link_url: link,
        })
        haveLinks.add(link)
      }
    }
  }

  // 6. 配信予定の題名のまま入った動画・長さが空の動画を直す（配信が終わってから）
  // 長さは「最近のもの」に限らず直す。生配信は終わるまで長さが読めず、
  // さかのぼり日数（--days）の外に出てしまうと、前は永久に空のままだった。
  // 1回に読む本数は FIX_LIMIT までにして、新しいものから順に片づける。
  const FIX_LIMIT = 40
  const reportUpdates = []
  const toFix = reports
    .filter((r) => {
      const vid = videoIdOf(r.youtube_url || '')
      if (!vid || r.youtube_url.includes('/shorts/')) return false
      return unschedule(r.title || '').date || !r.video_duration
    })
    .sort((a, b) => b.report_date.localeCompare(a.report_date))
  if (toFix.length > FIX_LIMIT) warnings.push(`直したい動画が ${toFix.length} 件あります。今回は新しい ${FIX_LIMIT} 件だけ読みます`)
  for (const r of toFix.slice(0, FIX_LIMIT)) {
    const vid = videoIdOf(r.youtube_url || '')
    const planned = unschedule(r.title || '')
    const info = await videoInfo(vid)
    if (!info || info.upcoming) continue
    const patch = {}
    if (planned.date) Object.assign(patch, { title: planned.title, report_date: planned.date })
    if (!r.video_duration && info.duration) patch.video_duration = info.duration
    if (Object.keys(patch).length) {
      reportUpdates.push({ id: r.id, patch, label: `${patch.report_date || r.report_date} ${patch.title || r.title} ${patch.video_duration || ''}` })
    }
  }

  console.log(`動画 ${newReports.length} 件`)
  for (const r of newReports) console.log(`  ${r.report_date} ${r.title}`)
  console.log(`活動 ${newActivities.length} 件`)
  for (const a of newActivities) console.log(`  ${a.activity_month} ${members.find((m) => m.id === a.member_id)?.name} ${a.title}`)
  console.log(`題名の差し替え ${titleUpdates.length} 件`)
  for (const u of titleUpdates) console.log(`  ${u.label}`)
  console.log(`動画の直し ${reportUpdates.length} 件`)
  for (const u of reportUpdates) console.log(`  ${u.label}`)
  if (DRY_RUN) return console.log('（--dry-run のため書き込んでいません）')

  if (newReports.length) await db('reports', { method: 'POST', body: JSON.stringify(newReports), headers: { Prefer: 'return=minimal' } })
  if (newActivities.length) await db('member_monthly_activities', { method: 'POST', body: JSON.stringify(newActivities), headers: { Prefer: 'return=minimal' } })
  for (const u of titleUpdates) {
    await db(`member_monthly_activities?id=eq.${u.id}`, { method: 'PATCH', body: JSON.stringify({ title: u.title, content: u.content }) })
  }
  for (const u of reportUpdates) {
    await db(`reports?id=eq.${u.id}`, { method: 'PATCH', body: JSON.stringify(u.patch) })
  }
  console.log('書き込み完了')
}

main().then(finish).catch((e) => {
  console.error(e)
  process.exit(1)
})
