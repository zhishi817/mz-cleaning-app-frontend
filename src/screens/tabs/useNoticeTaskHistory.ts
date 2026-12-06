import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { listWorkTasks, type WorkTask } from '../../lib/api'
import { taskBusinessDateKey } from '../../lib/taskBusinessDate'

type Direction = 'recent' | 'older' | 'future' | 'refresh'
const SEARCH_DELAY_MS = 250
const RECENT_DAYS = 14
const OLDER_PAGE_DAYS = 31
const FUTURE_DAYS = 60
const EMPTY_TASKS: WorkTask[] = []
type HistoryAccess = {
  token?: string | null
  userId: string
  roleScope: string
  view: 'all' | 'mine'
}

function shiftDay(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function historyStart(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  const latestDay = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCFullYear(date.getUTCFullYear() - 1)
  const end = new Date(date)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  date.setUTCDate(Math.min(latestDay, end.getUTCDate()))
  return date.toISOString().slice(0, 10)
}

function newSession(day: string, access: HistoryAccess) {
  return {
    access,
    today: day,
    tasks: new Map<string, WorkTask>(),
    recentTaskIds: new Set<string>(),
    oldest: '',
    latest: day,
    busy: null as Direction | null,
    failed: null as Direction | null,
  }
}

export function useNoticeTaskHistory({
  token, userId, roleScope, view, enabled, searchText,
}: HistoryAccess & {
  enabled: boolean
  searchText: string
}) {
  const day = taskBusinessDateKey()
  // Applicability includes login and authorization scope. Nothing is persisted
  // or handed to the separate ordinary Tasks store.
  const session = useMemo(() => newSession(day, { roleScope, token, userId, view }), [day, roleScope, token, userId, view])
  const activeSession = useRef<typeof session | null>(null)
  const [, renderChanged] = useState(0)
  useLayoutEffect(() => {
    activeSession.current = session
    return () => { activeSession.current = null }
  }, [session])

  const load = useCallback(async (direction: Direction) => {
    const { token, userId, view } = session.access
    if (!enabled || !token || !userId || activeSession.current !== session || session.busy) return
    const minDay = historyStart(session.today)
    const maxDay = shiftDay(session.today, FUTURE_DAYS)
    let date_from: string
    let date_to: string
    if (direction === 'recent' || direction === 'refresh') {
      if (direction === 'recent' && session.oldest) return
      date_to = session.today
      date_from = shiftDay(date_to, 1 - RECENT_DAYS)
    } else if (direction === 'older') {
      if (!session.oldest || session.oldest <= minDay) return
      date_to = shiftDay(session.oldest, -1)
      date_from = shiftDay(date_to, 1 - OLDER_PAGE_DAYS)
      if (date_from < minDay) date_from = minDay
    } else {
      if (!session.oldest || session.latest >= maxDay) return
      date_from = shiftDay(session.latest, 1)
      date_to = shiftDay(date_from, RECENT_DAYS - 1)
      if (date_to > maxDay) date_to = maxDay
    }
    session.busy = direction
    session.failed = null
    renderChanged(x => x + 1)
    try {
      // Existing permissions and payload; terms (including passwords) stay on-device.
      const rows = await listWorkTasks(token, { date_from, date_to, view })
      if (activeSession.current !== session) return
      if (!Array.isArray(rows)) throw new Error('history_result_invalid')
      if (direction === 'recent' || direction === 'refresh') {
        // Only the recent slice is refreshed. Keep explicitly loaded older/future
        // matches, but do not restore a stale duplicate of a recent record.
        const refreshed = new Map<string, WorkTask>()
        for (const task of rows) if (task.id && !refreshed.has(task.id)) refreshed.set(task.id, task)
        const recentTaskIds = new Set(refreshed.keys())
        for (const [id, task] of session.tasks) {
          if (!session.recentTaskIds.has(id) && !refreshed.has(id)) refreshed.set(id, task)
        }
        session.tasks = refreshed
        session.recentTaskIds = recentTaskIds
        session.oldest ||= date_from
      } else {
        // Prefer an already-loaded representation if a linked task occurs in two buckets.
        for (const task of rows) if (task.id && !session.tasks.has(task.id)) session.tasks.set(task.id, task)
        if (direction === 'older') session.oldest = date_from
        else session.latest = date_to
      }
    } catch {
      if (activeSession.current === session) session.failed = direction
    } finally {
      if (activeSession.current === session) {
        session.busy = null
        renderChanged(x => x + 1)
      }
    }
  }, [enabled, session])

  useEffect(() => {
    if (!enabled || !searchText || !token || !userId || session.oldest || session.failed) return
    const timer = setTimeout(() => { void load('recent') }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [enabled, load, searchText, session, token, userId])

  return {
    tasks: enabled ? Array.from(session.tasks.values()) : EMPTY_TASKS,
    busy: session.busy,
    failed: session.failed,
    started: !!session.oldest,
    canLoadOlder: !!session.oldest && session.oldest > historyStart(day),
    canLoadFuture: !!session.oldest && session.latest < shiftDay(day, FUTURE_DAYS),
    load,
  }
}
