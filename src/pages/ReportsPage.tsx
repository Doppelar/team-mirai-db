import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import SearchBar from '../components/SearchBar'
import TagBadge from '../components/TagBadge'
import LoadingSpinner from '../components/LoadingSpinner'
import ErrorMessage from '../components/ErrorMessage'
import ConfigWarning from '../components/ConfigWarning'
import ShowMoreButton from '../components/ShowMoreButton'
import { useVisibleCount } from '../lib/use-visible-count'
import {
  fetchReports,
  fetchMembers,
  fetchAgenda,
  resolveMembers,
  resolveAgenda,
  isSupabaseConfigured,
} from '../lib/supabase'
import { getYouTubeThumbnail } from '../lib/youtube'
import { categoryTagIds as toCategoryTagIds, detectCategory } from '../lib/categories'
import type { Report, Member, Agenda } from '../types/database'

function stringifyError(error: unknown): string {
  if (error instanceof Error) {
    return JSON.stringify(
      {
        name: error.name,
        message: error.message,
        stack: error.stack,
      },
      null,
      2
    )
  }

  if (error === null || error === undefined) return String(error)
  if (typeof error !== 'object') return String(error)

  try {
    return JSON.stringify(error, null, 2)
  } catch {
    return String(error)
  }
}

function formatDate(dateStr: string) {
  const d = new Date(dateStr)
  return d.toLocaleDateString('ja-JP', { year: 'numeric', month: 'long', day: 'numeric' })
}

export default function ReportsPage() {
  const [reports, setReports] = useState<Report[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [agenda, setAgenda] = useState<Agenda[]>([])
  const [search, setSearch] = useState('')
  const [activeTagId, setActiveTagId] = useState<string | null>(null)
  const [activeMemberId, setActiveMemberId] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'member' | 'tag'>('date_desc')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadData = async () => {
    setLoading(true)
    setError(null)
    try {
      const [reportsData, membersData, agendaData] = await Promise.all([
        fetchReports(),
        fetchMembers(),
        fetchAgenda(),
      ])
      setReports(reportsData)
      setMembers(membersData)
      setAgenda(agendaData)
    } catch (e) {
      setError(stringifyError(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  const categoryTagIds = useMemo(() => toCategoryTagIds(agenda), [agenda])
  const nonShortAgenda = useMemo(
    () => agenda.filter((tag) => !categoryTagIds.has(tag.id)),
    [agenda, categoryTagIds]
  )

  const weeklyReports = useMemo(
    () => reports.filter((report) => detectCategory(report, agenda) === 'weekly'),
    [reports, agenda]
  )

  // ボタンの見た目はすぐ切り替え、重い一覧の描き直しは後回しにする
  const deferredSearch = useDeferredValue(search)
  const deferredTagId = useDeferredValue(activeTagId)
  const deferredMemberId = useDeferredValue(activeMemberId)
  const deferredSortBy = useDeferredValue(sortBy)
  const isStale =
    deferredSearch !== search ||
    deferredTagId !== activeTagId ||
    deferredMemberId !== activeMemberId ||
    deferredSortBy !== sortBy

  const sortedReports = useMemo(() => {
    const normalizedSearch = deferredSearch.trim().toLowerCase()
    const filteredReports = weeklyReports.filter((report) => {
      if (deferredMemberId && !report.member_ids.includes(deferredMemberId)) return false
      if (deferredTagId && !report.agenda_ids.includes(deferredTagId)) return false
      if (!normalizedSearch) return true

      const tagsText = resolveAgenda(report.agenda_ids, agenda)
        .map((tag) => tag.name)
        .join(' ')
      return [report.title, report.content, tagsText]
        .join(' ')
        .toLowerCase()
        .includes(normalizedSearch)
    })
    const sortBy = deferredSortBy
    return filteredReports.sort((a, b) => {
      if (sortBy === 'date_asc') {
        return a.report_date.localeCompare(b.report_date)
      }

      if (sortBy === 'member') {
        const aMembers = resolveMembers(a.member_ids, members)
        const bMembers = resolveMembers(b.member_ids, members)
        const aKey = aMembers.length > 0 ? aMembers.map((m) => m.name).sort().join(' ') : 'zzz'
        const bKey = bMembers.length > 0 ? bMembers.map((m) => m.name).sort().join(' ') : 'zzz'
        const byMember = aKey.localeCompare(bKey, 'ja')
        if (byMember !== 0) return byMember
        return b.report_date.localeCompare(a.report_date)
      }

      if (sortBy === 'tag') {
        const aTags = resolveAgenda(a.agenda_ids, agenda)
        const bTags = resolveAgenda(b.agenda_ids, agenda)
        const aKey = aTags.length > 0 ? aTags.map((tag) => tag.name).sort().join(' ') : 'zzz'
        const bKey = bTags.length > 0 ? bTags.map((tag) => tag.name).sort().join(' ') : 'zzz'
        const byTag = aKey.localeCompare(bKey, 'ja')
        if (byTag !== 0) return byTag
        return b.report_date.localeCompare(a.report_date)
      }

      return b.report_date.localeCompare(a.report_date)
    })
  }, [weeklyReports, agenda, members, deferredSearch, deferredTagId, deferredMemberId, deferredSortBy])

  const { visible, remaining, showMore, step } = useVisibleCount(sortedReports)

  const reportList = useMemo(
    () => (
      <div className="grid gap-4 sm:grid-cols-2">
        {visible.map((report) => {
          const reportMembers = resolveMembers(report.member_ids, members)
          const reportTags = resolveAgenda(report.agenda_ids, agenda)
          const thumbnail = getYouTubeThumbnail(report.youtube_url)

          return (
            <article
              key={report.id}
              className="bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-md transition-shadow flex flex-col"
            >
              {thumbnail ? (
                <a href={report.youtube_url} target="_blank" rel="noreferrer" className="block">
                  <img src={thumbnail} alt="" loading="lazy" decoding="async" className="w-full aspect-video object-cover" />
                </a>
              ) : (
                <div className="w-full aspect-video bg-gray-100 flex items-center justify-center text-sm text-gray-500">
                  サムネイル未取得
                </div>
              )}
              <div className="p-4 flex-1 flex flex-col gap-2">
                <time className="text-xs text-gray-500">期間: {formatDate(report.report_date)}</time>
                {report.video_duration && (
                  <p className="text-xs text-gray-500">動画時間: {report.video_duration}</p>
                )}
                <h2 className="font-semibold text-gray-900 line-clamp-2">{report.title}</h2>
                {report.content && (
                  <p className="text-sm text-gray-600 line-clamp-2">{report.content}</p>
                )}
                {reportTags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {reportTags.map((tag) => (
                      <TagBadge key={tag.id} name={tag.name} color={tag.color} />
                    ))}
                  </div>
                )}
                {reportMembers.length > 0 && (
                  <p className="text-xs text-gray-500 mt-auto pt-2">
                    登壇者: {reportMembers.map((m) => m.name).join('、')}
                  </p>
                )}
                <div className="flex items-center gap-3 pt-2">
                  {report.youtube_url && (
                    <a
                      href={report.youtube_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-mirai-600 hover:text-mirai-800 underline"
                    >
                      動画を見る
                    </a>
                  )}
                  <Link
                    to={`/reports/${report.id}`}
                    className="text-sm text-gray-600 hover:text-gray-800 underline"
                  >
                    詳細を見る
                  </Link>
                </div>
              </div>
            </article>
          )
        })}
      </div>
    ),
    [visible, members, agenda]
  )

  return (
    <div>
      <ConfigWarning show={!isSupabaseConfigured} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <h1 className="text-2xl font-bold text-gray-900">週報一覧</h1>
        <Link
          to="/reports/new"
          className="inline-flex items-center justify-center px-4 py-2 bg-mirai-600 text-white rounded-xl hover:bg-mirai-700 transition-colors font-medium text-sm"
        >
          + 新規登録
        </Link>
      </div>

      <div className="mb-6">
        <SearchBar
          value={search}
          onChange={setSearch}
          placeholder="タイトル・概要・タグで検索..."
        />
      </div>

      <div className="mb-6">
        <label className="block text-sm font-medium text-gray-700 mb-2">並び替え</label>
        <select
          value={sortBy}
          onChange={(e) =>
            setSortBy(e.target.value as 'date_desc' | 'date_asc' | 'member' | 'tag')
          }
          className="px-3 py-2 border border-gray-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-mirai-500"
        >
          <option value="date_desc">新しい順</option>
          <option value="date_asc">古い順</option>
          <option value="member">登壇者順</option>
          <option value="tag">タグ順</option>
        </select>
      </div>

      {members.length > 0 && (
        <div className="mb-6">
          <p className="text-sm font-medium text-gray-700 mb-2">登壇者で絞り込み</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveMemberId(null)}
              className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                activeMemberId === null
                  ? 'bg-mirai-600 text-white border-mirai-600'
                  : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
              }`}
            >
              すべて
            </button>
            {members
              .filter((member) => member.is_active)
              .map((member) => (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => setActiveMemberId(member.id)}
                  className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                    activeMemberId === member.id
                      ? 'bg-mirai-600 text-white border-mirai-600'
                      : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
                  }`}
                  aria-pressed={activeMemberId === member.id}
                >
                  {member.name}
                </button>
              ))}
          </div>
        </div>
      )}

      {nonShortAgenda.length > 0 && (
        <div className="mb-6">
          <p className="text-sm font-medium text-gray-700 mb-2">タグで絞り込み</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTagId(null)}
              className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                activeTagId === null
                  ? 'bg-mirai-600 text-white border-mirai-600'
                  : 'bg-white text-gray-700 border-gray-300 hover:border-gray-400'
              }`}
            >
              すべて
            </button>
            {nonShortAgenda.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={() => setActiveTagId(tag.id)}
                className={`rounded-full transition-transform ${
                  activeTagId === tag.id
                    ? 'ring-2 ring-mirai-400 ring-offset-2 scale-105'
                    : 'hover:scale-105'
                }`}
                aria-pressed={activeTagId === tag.id}
              >
                <TagBadge name={tag.name} color={tag.color} size="md" />
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && <LoadingSpinner />}
      {error && <ErrorMessage message={error} onRetry={loadData} />}

      {!loading && !error && sortedReports.length === 0 && (
        <div className="text-center py-12 text-gray-500">
          {search || activeTagId || activeMemberId
            ? '検索結果がありません'
            : '週報がまだ登録されていません'}
        </div>
      )}

      {!loading && !error && sortedReports.length > 0 && (
        <div className={`transition-opacity ${isStale ? 'opacity-60' : ''}`}>
          <p className="text-sm text-gray-600 mb-3">
            全{sortedReports.length}件のうち{visible.length}件を表示
          </p>
          {reportList}
          <ShowMoreButton remaining={remaining} step={step} onClick={showMore} />
        </div>
      )}
    </div>
  )
}
