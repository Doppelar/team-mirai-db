import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import LoadingSpinner from '../components/LoadingSpinner'
import ErrorMessage from '../components/ErrorMessage'
import ConfigWarning from '../components/ConfigWarning'
import { fetchReports, fetchMembers, resolveMembers, isSupabaseConfigured } from '../lib/supabase'
import { getYouTubeThumbnail } from '../lib/youtube'
import type { Report, Member } from '../types/database'

// チみラジ（チームみらいのポッドキャスト）の Spotify 番組
export const CHIMIRADI_SPOTIFY_SHOW_ID = '7HROweuHaX9i2DkOKbyXDs'
const SPOTIFY_URL = `https://open.spotify.com/show/${CHIMIRADI_SPOTIFY_SHOW_ID}`
const SPOTIFY_EMBED_URL = `https://open.spotify.com/embed/show/${CHIMIRADI_SPOTIFY_SHOW_ID}`

/** 題名か説明に「チみラジ」が入っている動画（YouTube 版）。初回は題名が「ポットキャスト」で、説明にだけ入っている。 */
export const isChimiradi = (report: Pick<Report, 'title' | 'content'>) =>
  report.title.includes('チみラジ') || (report.content ?? '').includes('チみラジ')

const formatDate = (dateStr: string) =>
  new Date(dateStr).toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' })

/** チみラジ：Spotify の番組と、YouTube で公開された回の一覧。 */
export default function ChimiradiPage() {
  const [reports, setReports] = useState<Report[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadData = async () => {
    setLoading(true)
    setError(null)
    try {
      const [reportsData, membersData] = await Promise.all([fetchReports(), fetchMembers()])
      setReports(reportsData)
      setMembers(membersData)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const episodes = useMemo(
    () =>
      reports
        .filter((report) => isChimiradi(report))
        .sort((a, b) => b.report_date.localeCompare(a.report_date)),
    [reports]
  )

  return (
    <div>
      <ConfigWarning show={!isSupabaseConfigured} />

      <h1 className="text-2xl font-bold text-gray-900 mb-2">チみラジ</h1>
      <p className="text-sm text-gray-600 mb-6">
        チームみらいのポッドキャスト番組です。Spotify で全回を聴けます。YouTube で公開された回は下に並べています。
      </p>

      <section className="mb-8">
        <iframe
          title="チみラジ（Spotify）"
          src={SPOTIFY_EMBED_URL}
          width="100%"
          height="352"
          className="rounded-xl border-0"
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          loading="lazy"
        />
        <a
          href={SPOTIFY_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-block mt-2 text-sm text-mirai-600 hover:text-mirai-800 underline"
        >
          Spotify で開く
        </a>
      </section>

      <h2 className="text-lg font-bold text-gray-900 mb-4">YouTube で公開された回</h2>

      {loading && <LoadingSpinner />}
      {error && <ErrorMessage message={error} onRetry={loadData} />}

      {!loading && !error && episodes.length === 0 && (
        <div className="text-center py-12 text-gray-500">チみラジの動画はまだ登録されていません</div>
      )}

      {!loading && !error && episodes.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {episodes.map((report) => {
            const thumbnail = getYouTubeThumbnail(report.youtube_url)
            const reportMembers = resolveMembers(report.member_ids, members)
            return (
              <article
                key={report.id}
                className="bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-md transition-shadow flex flex-col"
              >
                {thumbnail && (
                  <a href={report.youtube_url} target="_blank" rel="noreferrer" className="block">
                    <img src={thumbnail} alt="" className="w-full aspect-video object-cover" />
                  </a>
                )}
                <div className="p-4 flex-1 flex flex-col gap-2">
                  <time className="text-xs text-gray-500">{formatDate(report.report_date)}</time>
                  <h3 className="font-semibold text-gray-900 line-clamp-2">{report.title}</h3>
                  {reportMembers.length > 0 && (
                    <p className="text-xs text-gray-500">出演: {reportMembers.map((m) => m.name).join('、')}</p>
                  )}
                  <div className="flex items-center gap-3 pt-2 mt-auto">
                    <a
                      href={report.youtube_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-mirai-600 hover:text-mirai-800 underline"
                    >
                      動画を見る
                    </a>
                    <Link to={`/reports/${report.id}`} className="text-sm text-gray-600 hover:text-gray-800 underline">
                      詳細を見る
                    </Link>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
