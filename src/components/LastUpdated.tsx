import { useEffect, useState } from 'react'
import { fetchLastUpdated, isSupabaseConfigured } from '../lib/supabase'

/** 日本時間で「2026年12月18日 12:34」の形にする。 */
function formatJst(iso: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('ja-JP', {
      timeZone: 'Asia/Tokyo',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value])
  )
  return `${parts.year}年${parts.month}月${parts.day}日 ${parts.hour}:${parts.minute}`
}

/** データ（動画・成果・活動・出演者）のうち、一番新しく追加・変更された日時。 */
export default function LastUpdated() {
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)

  useEffect(() => {
    if (!isSupabaseConfigured) return
    fetchLastUpdated().then(setUpdatedAt).catch(() => setUpdatedAt(null))
  }, [])

  if (!updatedAt) return null
  return (
    <p className="text-xs text-white/80 whitespace-nowrap" title="動画・成果・活動・出演者のデータが最後に追加・変更された日時（日本時間）">
      最終更新 <time dateTime={updatedAt}>{formatJst(updatedAt)}</time>
    </p>
  )
}
