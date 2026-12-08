// チームみらいTIMES の最新号を確かめ、リンク集のリンク先（src/lib/timesLatest.ts）を書き換える。
//
// 使い方: node scripts/times-latest.mjs [--dry-run]
//
// 号の一覧ページは無いので、今の号の次（vol03.html, vol04.html …）を順に見て、404 になるまで進む。
// 号のページには発行日が書かれていないため、党の成果（データベース）には足さない。
// 発行そのものは「今月の成果」のタイムラインに載り、monthly-recap.mjs が取り込む。

import { readFile, writeFile } from 'node:fs/promises'

const DRY_RUN = process.argv.includes('--dry-run')
const FILE = new URL('../src/lib/timesLatest.ts', import.meta.url)
const UA = { 'User-Agent': 'Mozilla/5.0 (team-mirai-archive sync)', 'Accept-Language': 'ja' }

export const issueUrl = (vol) => `https://team-mir.ai/times/vol${String(vol).padStart(2, '0')}.html`

/** 号のページの <title> から「チームみらいTIMES ○月号」を取り出す。TIMES のページでなければ null。 */
export function issueTitleOf(html) {
  const t = html.match(/<title>([^<]*)<\/title>/)?.[1]?.trim()
  return t && t.includes('チームみらいTIMES') ? t : null
}

/** 号のページを読む。無ければ null、読めなければ例外（書き換えずに止める）。 */
async function fetchIssue(vol) {
  for (let i = 1; i <= 3; i++) {
    try {
      const res = await fetch(issueUrl(vol), { headers: UA })
      if (res.status === 404) return null
      if (res.ok) return issueTitleOf(await res.text())
    } catch { /* もう一度 */ }
    await new Promise((r) => setTimeout(r, i * 3000))
  }
  throw new Error(`${issueUrl(vol)} が読めません`)
}

async function main() {
  const src = await readFile(FILE, 'utf8')
  const current = Number(src.match(/vol:\s*(\d+)/)?.[1])
  if (!current) throw new Error('timesLatest.ts から今の号が読めません')

  let latest = null
  // 飛び番に備えて少し先まで見る必要はないが、念のため上限を置く
  for (let vol = current + 1; vol <= current + 12; vol++) {
    const title = await fetchIssue(vol)
    if (!title) break
    latest = { vol, title, url: issueUrl(vol) }
  }

  if (!latest) return console.log(`新しい号はありません（いまは vol${String(current).padStart(2, '0')}）`)
  console.log(`新しい号: ${latest.title} ${latest.url}`)
  if (DRY_RUN) return console.log('（--dry-run のため書き換えていません）')

  const next = src
    .replace(/vol:\s*\d+/, `vol: ${latest.vol}`)
    .replace(/title:\s*'[^']*'/, `title: '${latest.title.replace(/'/g, "\\'")}'`)
    .replace(/url:\s*'[^']*'/, `url: '${latest.url}'`)
  await writeFile(FILE, next)
  console.log('timesLatest.ts を書き換えました')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
