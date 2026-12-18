import { createClient } from '@supabase/supabase-js'
import type {
  Agenda,
  Member,
  MemberMonthlyActivity,
  PartyAchievement,
  Report,
} from '../types/database'
import { byId } from './lookup'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    'Supabase環境変数が設定されていません。.env ファイルに VITE_SUPABASE_URL と VITE_SUPABASE_ANON_KEY を設定してください。'
  )
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-key'
)

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey)

/** 動画・成果・活動・出演者のうち、一番新しい updated_at（読めない表は飛ばす）。無ければ null。 */
export async function fetchLastUpdated(): Promise<string | null> {
  const tables = ['reports', 'party_achievements', 'member_monthly_activities', 'members']
  const latest = await Promise.all(
    tables.map(async (table) => {
      const { data, error } = await supabase
        .from(table)
        .select('updated_at')
        .not('updated_at', 'is', null)
        .order('updated_at', { ascending: false })
        .limit(1)
      if (error) return null
      return (data?.[0]?.updated_at as string | undefined) ?? null
    })
  )
  const times = latest.filter((t): t is string => Boolean(t))
  if (!times.length) return null
  return times.reduce((a, b) => (new Date(a) > new Date(b) ? a : b))
}

type ColumnMissingError = {
  code?: string
  message?: string
  details?: string | null
}

function isMissingTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code, message } = error as ColumnMissingError
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    message?.toLowerCase().includes('does not exist') === true
  )
}

function getMissingColumnFromError(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null

  const { code, message } = error as ColumnMissingError
  if (code !== 'PGRST204' && code !== '42703') return null
  if (!message) return null

  const quotedMatch = message.match(/'([^']+)'/)
  if (quotedMatch?.[1]) return quotedMatch[1]

  const bareMatch = message.match(/column\s+[a-zA-Z0-9_]+\.(\w+)\s+does not exist/i)
  if (bareMatch?.[1]) return bareMatch[1]

  return null
}

function isSingleResultZeroRowsError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code, details, message } = error as ColumnMissingError
  return (
    code === 'PGRST116' &&
    details === 'The result contains 0 rows' &&
    message === 'Cannot coerce the result to a single JSON object'
  )
}

function normalizeReport(row: Partial<Report>): Report {
  return {
    id: row.id ?? '',
    title: row.title ?? '',
    report_date: row.report_date ?? '',
    content: row.content ?? '',
    youtube_url: row.youtube_url ?? '',
    video_duration: row.video_duration ?? '',
    member_ids: Array.isArray(row.member_ids) ? row.member_ids : [],
    agenda_ids: Array.isArray(row.agenda_ids) ? row.agenda_ids : [],
    created_at: row.created_at ?? '',
    updated_at: row.updated_at ?? '',
  }
}

function normalizeMember(row: Partial<Member>): Member {
  return {
    id: row.id ?? '',
    name: row.name ?? '',
    role: row.role ?? '',
    bio: row.bio ?? '',
    homepage_url: row.homepage_url ?? '',
    instagram_url: row.instagram_url ?? '',
    x_url: row.x_url ?? '',
    youtube_url: row.youtube_url ?? '',
    threads_url: row.threads_url ?? '',
    tiktok_url: row.tiktok_url ?? '',
    avatar_url: row.avatar_url ?? '',
    is_active: row.is_active ?? true,
    created_at: row.created_at ?? '',
    updated_at: row.updated_at ?? '',
  }
}

function normalizeAgenda(row: Partial<Agenda>): Agenda {
  return {
    id: row.id ?? '',
    name: row.name ?? '',
    color: row.color ?? '#3B82F6',
    description: row.description ?? '',
    created_at: row.created_at ?? '',
  }
}

function normalizeMemberMonthlyActivity(
  row: Partial<MemberMonthlyActivity>
): MemberMonthlyActivity {
  return {
    id: row.id ?? '',
    member_id: row.member_id ?? '',
    activity_month: row.activity_month ?? '',
    committee: row.committee ?? '',
    title: row.title ?? '',
    content: row.content ?? '',
    link_url: row.link_url ?? '',
    created_at: row.created_at ?? '',
    updated_at: row.updated_at ?? '',
  }
}

function normalizePartyAchievement(row: Partial<PartyAchievement>): PartyAchievement {
  return {
    id: row.id ?? '',
    achievement_date: row.achievement_date ?? '',
    title: row.title ?? '',
    summary: row.summary ?? '',
    impact: row.impact ?? '',
    link_url: row.link_url ?? '',
    created_at: row.created_at ?? '',
    updated_at: row.updated_at ?? '',
  }
}

async function insertAgendaWithFallback(payload: Record<string, unknown>) {
  let currentPayload = { ...payload }

  // Some environments are missing newly added columns.
  // Retry by removing the specific missing column from payload.
  for (let i = 0; i < 5; i += 1) {
    const { data, error } = await supabase.from('agenda').insert(currentPayload).select().single()
    if (!error) return data as Agenda
    if (isSingleResultZeroRowsError(error)) return normalizeAgenda(payload as Partial<Agenda>)

    const missingColumn = getMissingColumnFromError(error)
    if (!missingColumn || !(missingColumn in currentPayload)) throw error

    delete currentPayload[missingColumn]
  }

  throw new Error('Agenda insert failed after fallback retries')
}

async function updateAgendaWithFallback(id: string, payload: Record<string, unknown>) {
  let currentPayload = { ...payload }

  for (let i = 0; i < 5; i += 1) {
    const { data, error } = await supabase
      .from('agenda')
      .update(currentPayload)
      .eq('id', id)
      .select()
      .single()
    if (!error) return data as Agenda
    if (isSingleResultZeroRowsError(error)) throw new Error('更新対象のタグが見つかりません')

    const missingColumn = getMissingColumnFromError(error)
    if (!missingColumn || !(missingColumn in currentPayload)) throw error

    delete currentPayload[missingColumn]
  }

  throw new Error('Agenda update failed after fallback retries')
}

// --- Reports ---

async function insertReportWithFallback(payload: Record<string, unknown>) {
  let currentPayload = { ...payload }
  for (let i = 0; i < 5; i += 1) {
    const { data, error } = await supabase.from('reports').insert(currentPayload).select().single()
    if (!error) return normalizeReport(data as Partial<Report>)
    if (isSingleResultZeroRowsError(error)) return normalizeReport(payload as Partial<Report>)

    const missingColumn = getMissingColumnFromError(error)
    if (missingColumn && missingColumn in currentPayload) {
      throw new Error(
        `reportsテーブルに '${missingColumn}' カラムがありません。SQL Editorで列を追加してください。`
      )
    }
    throw error
  }
  throw new Error('Report insert failed after fallback retries')
}

async function updateReportWithFallback(id: string, payload: Record<string, unknown>) {
  let currentPayload = { ...payload }
  for (let i = 0; i < 5; i += 1) {
    const { data, error } = await supabase
      .from('reports')
      .update(currentPayload)
      .eq('id', id)
      .select()
      .single()
    if (!error) return normalizeReport(data as Partial<Report>)
    if (isSingleResultZeroRowsError(error)) return normalizeReport({ id, ...payload })

    const missingColumn = getMissingColumnFromError(error)
    if (missingColumn && missingColumn in currentPayload) {
      throw new Error(
        `reportsテーブルに '${missingColumn}' カラムがありません。SQL Editorで列を追加してください。`
      )
    }
    throw error
  }
  throw new Error('Report update failed after fallback retries')
}

export async function fetchReports() {
  const query = supabase
    .from('reports')
    .select('*')
    .order('report_date', { ascending: false })

  const { data, error } = await query
  if (!error) return (data ?? []).map((row) => normalizeReport(row as Partial<Report>))

  const missingColumn = getMissingColumnFromError(error)
  if (!missingColumn) throw error

  const { data: fallbackData, error: fallbackError } = await supabase.from('reports').select('*')
  if (fallbackError) throw fallbackError
  return (fallbackData ?? []).map((row) => normalizeReport(row as Partial<Report>))
}

export async function fetchReport(id: string) {
  const { data, error } = await supabase
    .from('reports')
    .select('*')
    .eq('id', id)
    .single()
  if (error) throw error
  return normalizeReport(data as Partial<Report>)
}

export async function createReport(report: Omit<Report, 'id' | 'created_at' | 'updated_at'>) {
  const reportWithId = {
    id: crypto.randomUUID(),
    ...report,
  }
  return insertReportWithFallback(reportWithId as Record<string, unknown>)
}

export async function updateReport(id: string, report: Partial<Report>) {
  return updateReportWithFallback(id, report as Record<string, unknown>)
}

export async function deleteReport(id: string) {
  if (!id) throw new Error('削除対象の週報IDが不正です')

  const { data, error } = await supabase.from('reports').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('削除対象の週報が見つかりません')
}

// --- Members ---

export async function fetchMembers(activeOnly = false) {
  let query = supabase.from('members').select('*').order('name')
  if (activeOnly) query = query.eq('is_active', true)
  const { data, error } = await query
  if (!error) {
    const rows = (data ?? []).map((row) => normalizeMember(row as Partial<Member>))
    return activeOnly ? rows.filter((row) => row.is_active) : rows
  }

  const missingColumn = getMissingColumnFromError(error)
  if (!missingColumn) throw error

  const { data: fallbackData, error: fallbackError } = await supabase
    .from('members')
    .select('id,name,role')
    .order('name')
  if (fallbackError) throw fallbackError

  const rows = (fallbackData ?? []).map((row) => normalizeMember(row as Partial<Member>))
  return activeOnly ? rows.filter((row) => row.is_active) : rows
}

async function insertMemberWithFallback(payload: Record<string, unknown>) {
  let currentPayload = { ...payload }
  for (let i = 0; i < 5; i += 1) {
    const { data, error } = await supabase.from('members').insert(currentPayload).select().single()
    if (!error) return normalizeMember(data as Partial<Member>)
    if (isSingleResultZeroRowsError(error)) return normalizeMember(payload as Partial<Member>)

    const missingColumn = getMissingColumnFromError(error)
    if (!missingColumn || !(missingColumn in currentPayload)) throw error

    delete currentPayload[missingColumn]
  }

  throw new Error('Member insert failed after fallback retries')
}

async function updateMemberWithFallback(id: string, payload: Record<string, unknown>) {
  let currentPayload = { ...payload }
  for (let i = 0; i < 5; i += 1) {
    const { data, error } = await supabase
      .from('members')
      .update(currentPayload)
      .eq('id', id)
      .select()
      .single()
    if (!error) return normalizeMember(data as Partial<Member>)
    if (isSingleResultZeroRowsError(error)) {
      throw new Error(`更新対象の出演者が見つかりません（id=${id}）。または更新権限がありません。`)
    }

    const missingColumn = getMissingColumnFromError(error)
    if (!missingColumn || !(missingColumn in currentPayload)) throw error

    delete currentPayload[missingColumn]
  }

  throw new Error('Member update failed after fallback retries')
}

export async function createMember(member: Omit<Member, 'id' | 'created_at' | 'updated_at'>) {
  return insertMemberWithFallback(member as Record<string, unknown>)
}

export async function updateMember(id: string, member: Partial<Member>) {
  return updateMemberWithFallback(id, member as Record<string, unknown>)
}

export async function deleteMember(id: string) {
  if (!id) throw new Error('削除対象の出演者IDが不正です')

  const { data, error } = await supabase.from('members').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data || data.length === 0) {
    throw new Error(`削除対象の出演者が見つかりません（id=${id}）。または削除権限がありません。`)
  }
}

// --- Agenda (Tags) ---

export async function fetchAgenda() {
  const { data, error } = await supabase
    .from('agenda')
    .select('*')
    .order('name')
  if (!error) return (data ?? []).map((row) => normalizeAgenda(row as Partial<Agenda>))

  const missingColumn = getMissingColumnFromError(error)
  if (!missingColumn) throw error

  const { data: fallbackData, error: fallbackError } = await supabase
    .from('agenda')
    .select('id,name')
    .order('name')
  if (fallbackError) throw fallbackError
  return (fallbackData ?? []).map((row) => normalizeAgenda(row as Partial<Agenda>))
}

export async function createAgenda(agenda: Omit<Agenda, 'id' | 'created_at'>) {
  const data = await insertAgendaWithFallback(agenda as Record<string, unknown>)
  return normalizeAgenda(data as Partial<Agenda>)
}

export async function updateAgenda(id: string, agenda: Partial<Agenda>) {
  const data = await updateAgendaWithFallback(id, agenda as Record<string, unknown>)
  return normalizeAgenda(data as Partial<Agenda>)
}

export async function deleteAgenda(id: string) {
  if (!id) throw new Error('削除対象のタグIDが不正です')

  const { data, error } = await supabase.from('agenda').delete().eq('id', id).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('削除対象のタグが見つかりません')
}

// --- Member Monthly Activities ---

export async function fetchMemberMonthlyActivities(memberId: string) {
  const { data, error } = await supabase
    .from('member_monthly_activities')
    .select('*')
    .eq('member_id', memberId)
    .order('activity_month', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) {
    if (isMissingTableError(error)) return []
    throw error
  }
  return (data ?? []).map((row) => normalizeMemberMonthlyActivity(row as Partial<MemberMonthlyActivity>))
}

export async function fetchAllMemberMonthlyActivities() {
  const { data, error } = await supabase
    .from('member_monthly_activities')
    .select('*')
    .order('activity_month', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) {
    if (isMissingTableError(error)) return []
    throw error
  }
  return (data ?? []).map((row) =>
    normalizeMemberMonthlyActivity(row as Partial<MemberMonthlyActivity>)
  )
}

export async function createMemberMonthlyActivity(
  activity: Omit<MemberMonthlyActivity, 'id' | 'created_at' | 'updated_at'>
) {
  const { data, error } = await supabase
    .from('member_monthly_activities')
    .insert(activity)
    .select()
    .single()
  if (error) throw error
  return normalizeMemberMonthlyActivity(data as Partial<MemberMonthlyActivity>)
}

export async function deleteMemberMonthlyActivity(id: string) {
  if (!id) throw new Error('削除対象の月次活動IDが不正です')
  const { data, error } = await supabase
    .from('member_monthly_activities')
    .delete()
    .eq('id', id)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('削除対象の月次活動が見つかりません')
}

export async function updateMemberMonthlyActivity(
  id: string,
  activity: Partial<MemberMonthlyActivity>
) {
  const { data, error } = await supabase
    .from('member_monthly_activities')
    .update(activity)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return normalizeMemberMonthlyActivity(data as Partial<MemberMonthlyActivity>)
}

// --- Party Achievements ---

export async function fetchPartyAchievements() {
  const { data, error } = await supabase
    .from('party_achievements')
    .select('*')
    .order('achievement_date', { ascending: false })
    .order('created_at', { ascending: false })
  if (error) {
    if (isMissingTableError(error)) return []
    throw error
  }
  return (data ?? []).map((row) => normalizePartyAchievement(row as Partial<PartyAchievement>))
}

export async function createPartyAchievement(
  achievement: Omit<PartyAchievement, 'id' | 'created_at' | 'updated_at'>
) {
  const { data, error } = await supabase
    .from('party_achievements')
    .insert(achievement)
    .select()
    .single()
  if (error) throw error
  return normalizePartyAchievement(data as Partial<PartyAchievement>)
}

export async function deletePartyAchievement(id: string) {
  if (!id) throw new Error('削除対象の功績IDが不正です')
  const { data, error } = await supabase
    .from('party_achievements')
    .delete()
    .eq('id', id)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('削除対象の功績が見つかりません')
}

export async function updatePartyAchievement(id: string, achievement: Partial<PartyAchievement>) {
  const { data, error } = await supabase
    .from('party_achievements')
    .update(achievement)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return normalizePartyAchievement(data as Partial<PartyAchievement>)
}

// --- Helpers ---

export function resolveMembers(memberIds: string[], allMembers: Member[]): Member[] {
  const map = byId(allMembers)
  return memberIds
    .map((id) => map.get(id))
    .filter((m): m is Member => m !== undefined)
}

export function resolveAgenda(agendaIds: string[], allAgenda: Agenda[]): Agenda[] {
  const map = byId(allAgenda)
  return agendaIds
    .map((id) => map.get(id))
    .filter((a): a is Agenda => a !== undefined)
}
