import { canKeepTaskListOnFocus } from '../../lib/workTaskDetailPolicy'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, AppState, Image, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import type { KeyboardEvent, LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useAuth } from '../../lib/auth'
import { useAppRestartBlocker } from '../../lib/appRestartSafety'
import { useI18n } from '../../lib/i18n'
import { hairline, moderateScale } from '../../lib/scale'
import { layoutTokens } from '../../lib/theme'
import {
  changeGuestReadyNotification,
  createCleaningOfflineTask,
  createManualCleaningTask,
  linkManualCleaningTurnover,
  listCleaningAppPropertyCodes,
  listManualCheckinLinkCandidates,
  listManualCheckoutLinkCandidates,
  listUsers,
  reorderMixedWorkTasks,
  type ManualCheckinLinkCandidate,
  type ManualCleaningTurnoverLinkCandidate,
} from '../../lib/api'
import { markGuestCheckedOutByOrder, markGuestCheckedOutByTasks } from '../../lib/api'
import { listMzappAlerts, markMzappAlertRead } from '../../lib/api'
import { getMyProfile } from '../../lib/api'
import { listDayEndHandover } from '../../lib/api'
import { listWorkTasks } from '../../lib/api'
import { createWarehouseKeyEvent, getWarehouseKeyStatus, type WarehouseKeyStatus, type WorkTaskAvailableAction } from '../../lib/api'
import { processDayEndHandoverQueue } from '../../lib/dayEndHandoverQueue'
import {
  listKeyUploadQueueItems,
  processKeyUploadQueue,
  selectKeyPhotoEffectiveState,
  subscribeKeyUploadQueue,
} from '../../lib/keyUploadQueue'
import { checkinTimeNoteLabel } from '../../lib/cleaningCheckinDisplay'
import GuestLuggageCard from '../../components/GuestLuggageCard'
import WorkerDeepCleanIntakeCard from '../tasks/WorkerDeepCleanIntakeCard'
import { getNoticesSnapshot, initNoticesStore, prependNotice, subscribeNotices } from '../../lib/noticesStore'
import { getProfile, PROFILE_DOCUMENT_PRESENT, profileDocumentPresence, setProfile, type Profile } from '../../lib/profileStore'
import {
  cleaningTaskTitleSuffix,
  effectiveInspectionMode,
  inspectionModeLabel,
  inspectionScopeLabel,
  isCheckinSiteExecutionTask,
  isCleaningExecutionTask,
  isInspectionExecutionTask,
  isKeyHandoverExecutionTask,
  isPasswordOnlyInspectionTask,
  isSelfCompleteMode,
  isStayoverTaskType,
  taskPersonnelPresentation,
} from '../../lib/cleaningInspection'
import { canSwitchTaskMode, isTaskManagerUser } from '../../lib/roles'
import { isDailyTaskListVisible } from '../../lib/dailyTaskExecutionVisibility'
import { normalizeHttpUrl } from '../../lib/urls'
import { resolveKeyRequirementTags } from '../../lib/keyRequirementTags'
import { normalizeAuMobile } from '../../lib/phone'
import { isPropertyFollowupTask, propertyFollowupTaskDetail, propertyFollowupTaskTitle, propertyRepairOrDeepCleaningIssue } from '../../lib/propertyFollowupTaskDisplay'
import {
  allRelatedSourceIdsFromTask,
  checkinTimeForDisplay,
  checkoutTimeForDisplay,
  executionTaskIdsForRole,
  guestRequestForDisplay,
  isEarlyCheckinDisplay,
  isLateCheckinDisplay,
  isLateCheckoutDisplay,
  newCodeForDisplay,
  oldCodeForDisplay,
  turnoverDisplayOf,
} from '../../lib/turnoverDisplay'
import { getInspectionModeTone, getInspectionScopeTone, getKeyHandoverPendingNotice, getTaskKindTone, getTaskStatusMeta, TASK_TONE_COLORS, type TaskTone } from '../../lib/taskVisualTheme'
import { availableActionsForTask, guestReadyMutationTarget, guestReadyNotificationForActiveRole, guestReadyOperationId, isGuestReadyNotificationStatusAction, mergeGuestReadyNotificationActions, navigationForWorkTaskAction, navigationForWorkTaskRolePage, primaryActionsForTask, workTaskMatchesGuestReadyTarget } from '../../lib/workTaskActions'
import { dailyTaskCurrentIdentityKey, dailyTaskGroupCounts, dailyTaskPhaseHistoryLines, dailyTaskStatusCounts, isDailyTaskKeyHandoverStage, partitionDailyTasks, reconcileDailyTaskDisplay } from '../../lib/dailyTaskPresentation'
import { millisecondsUntilNextTaskBusinessDate, shouldFollowTaskBusinessDate, taskBusinessDateKey } from '../../lib/taskBusinessDate'
import { formatTaskLoadDiagnosticsText } from '../../lib/taskLoadDiagnostics'
import {
  createManualCleaningRequestId,
  normalizeManualTurnoverLinkCandidates,
  type ManualTurnoverLinkChoice,
} from '../../lib/manualTurnoverLink'
import {
  activateWorkTasksRealtime,
  canViewReadOnlyWorkRecordLockCodes,
  deactivateWorkTasksRealtime,
  getWorkTasksSnapshot,
  initWorkTasksStore,
  makeWorkTasksBucketKey,
  makeWorkTasksProjectionKey,
  patchWorkTaskItem,
  patchWorkTaskItems,
  requestWorkTasksRefresh,
  setWorkTasksRefreshForeground,
  subscribeWorkTasks,
  type WorkTaskItem,
  type WorkTasksView,
} from '../../lib/workTasksStore'
import type { DayEndOverviewUser, DayEndRoleStats, DayEndTargetRole, TasksStackParamList } from '../../navigation/RootNavigator'

type Period = 'today' | 'week' | 'month'
type QuickCreateMode = 'checkout' | 'checkin' | 'offline'
type QuickCreateCheckinLinkDecision = 'link' | 'independent' | null
type QuickCreateCandidateLoadState = 'idle' | 'loading' | 'ready' | 'error'
type QuickCreateOfflineTaskType = 'property' | 'company' | 'other'
type QuickCreatePropertyOption = { id: string; code: string; region?: string | null }
type QuickCreateUserOption = { id: string; username?: string | null; display_name?: string | null }
type ExistingTurnoverLinkDraft = {
  sourceSide: 'checkout' | 'checkin'
  sourceTaskId: string
  propertyId: string
  propertyCode: string
  taskDate: string
  candidates: ManualCleaningTurnoverLinkCandidate[]
  choice: ManualTurnoverLinkChoice
  state: QuickCreateCandidateLoadState
  error: string | null
}
type QuickCreateFocusField = 'date' | 'property' | 'offline-title' | 'offline-content' | 'time' | 'lock-code' | 'nights' | 'guest-note'
type QuickCreateFieldLayout = { y: number; height: number }
type DayEndOverviewDisplayUser = DayEndOverviewUser & { displayRole: DayEndTargetRole }
type Props = NativeStackScreenProps<TasksStackParamList, 'TasksList'>
type TaskCacheHint = { message: string; lastSyncedAt: string | null } | null

const QUICK_CREATE_OFFLINE_TASK_TYPES: { key: QuickCreateOfflineTaskType; label: string }[] = [
  { key: 'property', label: '房源任务' },
  { key: 'company', label: '公司任务' },
  { key: 'other', label: '其他任务' },
]

function quickCreateUserName(user: QuickCreateUserOption) {
  return String(user.display_name || user.username || user.id || '').trim() || user.id
}

function quickCreateCheckoutCandidateLabel(candidate: Pick<ManualCheckinLinkCandidate, 'property_code' | 'property_id'> & { checkout_time?: string | null }) {
  const room = candidate.property_code || candidate.property_id
  const checkoutTime = candidate.checkout_time || '退房时间未填写'
  return `${room} · ${checkoutTime}退房`
}

function quickCreateCheckinCandidateLabel(candidate: ManualCleaningTurnoverLinkCandidate) {
  const room = candidate.property_code || candidate.property_id
  const checkinTime = candidate.checkin_time || '入住时间未填写'
  return `${room} · ${checkinTime}入住`
}

export function quickCreateKeyboardBehavior(os: string = Platform.OS): 'padding' | 'height' {
  return os === 'ios' ? 'padding' : 'height'
}

const QUICK_CREATE_FOCUS_TOP_GAP = 12
const QUICK_CREATE_FOCUS_BOTTOM_GAP = 16
const QUICK_CREATE_SCROLL_BOTTOM_SPACE = 84

export function quickCreateFocusedFieldScrollTarget(input: {
  fieldTop: number
  fieldHeight: number
  viewportHeight: number
  currentOffset: number
  topGap?: number
  bottomGap?: number
}): number | null {
  const fieldTop = Number(input.fieldTop)
  const fieldHeight = Number(input.fieldHeight)
  const viewportHeight = Number(input.viewportHeight)
  const currentOffset = Math.max(0, Number(input.currentOffset) || 0)
  const topGap = Math.max(0, Number(input.topGap ?? QUICK_CREATE_FOCUS_TOP_GAP) || 0)
  const bottomGap = Math.max(0, Number(input.bottomGap ?? QUICK_CREATE_FOCUS_BOTTOM_GAP) || 0)
  if (!Number.isFinite(fieldTop) || !Number.isFinite(fieldHeight) || !Number.isFinite(viewportHeight) || fieldHeight <= 0 || viewportHeight <= topGap + bottomGap) return null

  const visibleTop = currentOffset + topGap
  const visibleBottom = currentOffset + viewportHeight - bottomGap
  const fieldBottom = fieldTop + fieldHeight
  if (fieldHeight > viewportHeight - topGap - bottomGap || fieldTop < visibleTop) {
    return Math.max(0, fieldTop - topGap)
  }
  if (fieldBottom > visibleBottom) {
    return Math.max(0, fieldBottom - viewportHeight + bottomGap)
  }
  return null
}

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

function ymd(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function formatSyncTimestamp(raw: string | null) {
  const value = String(raw || '').trim()
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

function buildTaskCacheHint(lastSyncedAt: string | null, failedRefresh = false): TaskCacheHint {
  return {
    message: failedRefresh ? '当前显示离线缓存，联网后下拉刷新。' : '已加载本地缓存，正在同步最新任务。',
    lastSyncedAt: lastSyncedAt || null,
  }
}

function parseYmd(value: string) {
  const [y, m, d] = value.split('-').map(v => Number(v))
  return new Date(y, (m || 1) - 1, d || 1)
}

function addDays(d: Date, days: number) {
  const nd = new Date(d)
  nd.setDate(nd.getDate() + days)
  return nd
}

function isBeforeToday(taskDate0: any) {
  const taskDate = String(taskDate0 || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(taskDate)) return false
  return taskDate < taskBusinessDateKey()
}

function startOfWeekMonday(d: Date) {
  const nd = new Date(d)
  const day = nd.getDay()
  const diff = day === 0 ? -6 : 1 - day
  nd.setDate(nd.getDate() + diff)
  nd.setHours(0, 0, 0, 0)
  return nd
}

export function shouldScrollWeekRowToEnd(date: Date) {
  const day = date.getDay()
  return day === 0 || day >= 5
}

export function shouldStackWifiDetails(windowWidth: number, fontScale: number) {
  return windowWidth <= 390 || fontScale >= 1.2
}

export function taskWeekDateKeys(selectedDate: string) {
  const start = startOfWeekMonday(parseYmd(selectedDate))
  return Array.from({ length: 7 }, (_, index) => ymd(addDays(start, index)))
}

function daysInMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()
}

function isManagerRoleName(roleName: string) {
  const r = String(roleName || '').trim()
  return r === 'admin' || r === 'offline_manager' || r === 'customer_service' || r === 'inventory_manager'
}

function isManagerRole(roleNames: string[]) {
  const rs = (roleNames || []).map((x) => String(x || '').trim()).filter(Boolean)
  return rs.some(isManagerRoleName)
}

function isCleanerRole(roleNames: string[]) {
  const rs = (roleNames || []).map((x) => String(x || '').trim()).filter(Boolean)
  return rs.includes('cleaner') || rs.includes('cleaner_inspector')
}

function isInspectorOnlyRole(roleNames: string[]) {
  const rs = (roleNames || []).map((x) => String(x || '').trim()).filter(Boolean)
  return rs.includes('cleaning_inspector') && !rs.includes('cleaner') && !rs.includes('cleaner_inspector')
}

function checkoutTaskIdsFromTask(task: WorkTaskItem | null, action?: WorkTaskAvailableAction | null) {
  const actionSourceId = String(action?.source_id || '').trim()
  if (actionSourceId) return [actionSourceId]
  if (!task || !isCleaningExecutionTask(task)) return []
  return executionTaskIdsForRole(task, 'cleaning')
}

function normalizeDayEndRoles(items: Array<string | DayEndTargetRole>) {
  const roles = new Set<DayEndTargetRole>()
  for (const item of items || []) {
    if (item === 'cleaning' || item === 'inspection') roles.add(item)
  }
  return Array.from(roles.values()).sort()
}

function createDayEndRoleStats(): DayEndRoleStats {
  return { assigned: 0, done: 0, pending: 0, activeRooms: [], doneRooms: [] }
}

function pushUniqueRoom(list: string[], roomCode: string) {
  if (!roomCode || list.includes(roomCode)) return
  list.push(roomCode)
}

function isInspectionWorkSubmitted(status0: any, task?: any) {
  if (task && isDailyTaskKeyHandoverStage(task)) return true
  const s = String(status0 || '').trim().toLowerCase()
  return isDoneLikeStatus(s, task)
}

function applyDayEndRoleProgress(stats: DayEndRoleStats, status0: any, roomCode: string, isSubmitted: boolean) {
  stats.assigned += 1
  if (isSubmitted) {
    stats.done += 1
    pushUniqueRoom(stats.doneRooms, roomCode)
    return
  }
  const status = String(status0 || '').trim().toLowerCase()
  if (status === 'in_progress') {
    pushUniqueRoom(stats.activeRooms, roomCode)
    return
  }
  stats.pending += 1
}

function formatDayEndRoleStats(label: string, stats?: DayEndRoleStats | null) {
  if (!stats || stats.assigned <= 0) return ''
  const parts = [`${label} ${stats.done}/${stats.assigned}`]
  if (stats.activeRooms.length) parts.push(`进行中 ${stats.activeRooms.join('、')}`)
  else if (stats.pending > 0) parts.push(`待处理 ${stats.pending}`)
  if (stats.doneRooms.length) parts.push(`已完成 ${stats.doneRooms.join('、')}`)
  return parts.join(' · ')
}

function dayEndRoleRank(roles: DayEndTargetRole[]) {
  const normalized = normalizeDayEndRoles(roles)
  if (normalized.includes('cleaning')) return 0
  if (normalized.includes('inspection')) return 1
  return 2
}

function compareDayEndOverviewUsers(a: DayEndOverviewUser, b: DayEndOverviewUser) {
  const roleDelta = dayEndRoleRank(a.roles) - dayEndRoleRank(b.roles)
  if (roleDelta) return roleDelta
  const completionDelta = Number(a.complete === true) - Number(b.complete === true)
  if (completionDelta) return completionDelta
  return String(a.userName || a.userId || '').localeCompare(String(b.userName || b.userId || ''), 'en')
}

function compareDayEndOverviewDisplayUsers(a: DayEndOverviewDisplayUser, b: DayEndOverviewDisplayUser) {
  const completionDelta = Number(a.complete === true) - Number(b.complete === true)
  if (completionDelta) return completionDelta
  return String(a.userName || a.userId || '').localeCompare(String(b.userName || b.userId || ''), 'en')
}

function buildDayEndOverviewDisplayUsers(users: DayEndOverviewUser[]): DayEndOverviewDisplayUser[] {
  const cleaners: DayEndOverviewDisplayUser[] = []
  const inspectors: DayEndOverviewDisplayUser[] = []
  for (const entry of users || []) {
    const cleaningAssigned = Number(entry.stats?.cleaning?.assigned || 0)
    const inspectionAssigned = Number(entry.stats?.inspection?.assigned || 0)
    if (cleaningAssigned > 0 || (cleaningAssigned <= 0 && entry.roles.includes('cleaning'))) {
      cleaners.push({ ...entry, displayRole: 'cleaning' })
    }
    if (inspectionAssigned > 0 || (inspectionAssigned <= 0 && entry.roles.includes('inspection'))) {
      inspectors.push({ ...entry, displayRole: 'inspection' })
    }
  }
  return [
    ...cleaners.sort(compareDayEndOverviewDisplayUsers),
    ...inspectors.sort(compareDayEndOverviewDisplayUsers),
  ]
}

function dayEndProgressIdentity(task: { id?: any; source_id?: any; title?: any; property?: { code?: any } | null }, code: string) {
  return code || String(task.property?.code || task.title || '').trim() || String(task.source_id || task.id || '').trim()
}

function resolveCleaningProgressUserId(task: { task_kind?: any; assignee_id?: any; cleaner_id?: any; cleaner_name?: any; inspector_id?: any }) {
  const cleanerId = String(task.cleaner_id || '').trim()
  if (cleanerId) return cleanerId
  const kind = String(task.task_kind || '').trim().toLowerCase()
  const assigneeId = String(task.assignee_id || '').trim()
  if (!assigneeId) return ''
  if (kind === 'cleaning') return assigneeId
  const cleanerName = String(task.cleaner_name || '').trim()
  const inspectorId = String(task.inspector_id || '').trim()
  if (cleanerName && assigneeId !== inspectorId) return assigneeId
  return ''
}

function dayEndTargetContentLabel(roles: DayEndTargetRole[]) {
  const hasCleaning = roles.includes('cleaning')
  const hasInspection = roles.includes('inspection')
  if (hasCleaning && hasInspection) return '清洁、检查与 Reject 床品'
  if (hasInspection) return '消耗品与 Reject 床品'
  return '备用钥匙、脏床品、仓库钥匙与 Reject 床品'
}

function buildDayEndOverviewBaseUsers(tasks: Array<{
  task_kind?: any
  execution_role?: any
  execution_semantics?: any
  source_type?: any
  status?: any
  cleaning_status?: any
  inspection_status?: any
  cleaning_task_ids?: any
  inspection_task_ids?: any
  assignee_id?: any
  cleaner_id?: any
  inspector_id?: any
  assignee_name?: any
  cleaner_name?: any
  inspector_name?: any
  id?: any
  source_id?: any
  title?: any
  property?: { code?: any } | null
}>): DayEndOverviewUser[] {
  const map = new Map<string, { userId: string; userName: string; roles: Set<DayEndTargetRole>; roomCodes: Set<string>; stats: { cleaning: DayEndRoleStats; inspection: DayEndRoleStats } }>()
  const seenRoleRooms = new Set<string>()
  for (const task of tasks || []) {
    const st = String(task.status || '').trim().toLowerCase()
    if (st === 'cancelled' || st === 'canceled') continue
    const kind = String(task.task_kind || '').trim().toLowerCase()
    const code = String(task.property?.code || '').trim()
    const hasCleaningWork =
      isCleaningExecutionTask(task)
      || (Array.isArray(task.cleaning_task_ids) && task.cleaning_task_ids.length > 0)
      || !!String(task.cleaning_status || '').trim()
    const hasInspectionWork =
      isInspectionExecutionTask(task)
      || (Array.isArray(task.inspection_task_ids) && task.inspection_task_ids.length > 0)
      || !!String(task.inspection_status || '').trim()
    if (hasCleaningWork) {
      const cleanerId = resolveCleaningProgressUserId(task)
      if (cleanerId) {
        const cleaningStatus = String(task.cleaning_status || (kind === 'cleaning' ? task.status : '') || '').trim().toLowerCase()
        const progressKey = ['cleaning', cleanerId, dayEndProgressIdentity(task, code)].join('|')
        if (!seenRoleRooms.has(progressKey)) {
          seenRoleRooms.add(progressKey)
          const entry = map.get(cleanerId) || {
            userId: cleanerId,
            userName: String(task.cleaner_name || task.assignee_name || '').trim(),
            roles: new Set<DayEndTargetRole>(),
            roomCodes: new Set<string>(),
            stats: { cleaning: createDayEndRoleStats(), inspection: createDayEndRoleStats() },
          }
          entry.roles.add('cleaning')
          if (!entry.userName) entry.userName = String(task.cleaner_name || task.assignee_name || '').trim()
          if (code) entry.roomCodes.add(code)
          applyDayEndRoleProgress(entry.stats.cleaning, cleaningStatus, code, isCleaningWorkSubmitted(cleaningStatus, task))
          map.set(cleanerId, entry)
        }
      }
    }
    if (hasInspectionWork) {
      const inspectorId = String(task.inspector_id || (kind === 'inspection' ? task.assignee_id : '') || '').trim()
      if (!inspectorId) continue
      const inspectionStatus = String(task.inspection_status || (kind === 'inspection' ? task.status : '') || '').trim().toLowerCase()
      const progressKey = ['inspection', inspectorId, dayEndProgressIdentity(task, code)].join('|')
      if (seenRoleRooms.has(progressKey)) continue
      seenRoleRooms.add(progressKey)
      const entry = map.get(inspectorId) || {
        userId: inspectorId,
        userName: String(task.inspector_name || task.assignee_name || '').trim(),
        roles: new Set<DayEndTargetRole>(),
        roomCodes: new Set<string>(),
        stats: { cleaning: createDayEndRoleStats(), inspection: createDayEndRoleStats() },
      }
      entry.roles.add('inspection')
      if (!entry.userName) entry.userName = String(task.inspector_name || task.assignee_name || '').trim()
      if (code) entry.roomCodes.add(code)
      applyDayEndRoleProgress(entry.stats.inspection, inspectionStatus, code, isInspectionWorkSubmitted(inspectionStatus, task))
      map.set(inspectorId, entry)
    }
  }
  return Array.from(map.values())
    .map((entry) => ({
      userId: entry.userId,
      userName: entry.userName || entry.userId,
      roles: normalizeDayEndRoles(Array.from(entry.roles.values())),
      roomCodes: Array.from(entry.roomCodes.values()).sort((a, b) => a.localeCompare(b, 'en')),
      complete: null,
      stats: {
        cleaning: { ...entry.stats.cleaning, activeRooms: entry.stats.cleaning.activeRooms.slice().sort((a, b) => a.localeCompare(b, 'en')), doneRooms: entry.stats.cleaning.doneRooms.slice().sort((a, b) => a.localeCompare(b, 'en')) },
        inspection: { ...entry.stats.inspection, activeRooms: entry.stats.inspection.activeRooms.slice().sort((a, b) => a.localeCompare(b, 'en')), doneRooms: entry.stats.inspection.doneRooms.slice().sort((a, b) => a.localeCompare(b, 'en')) },
      },
    }))
    .sort(compareDayEndOverviewUsers)
}

function isCleaningWorkSubmitted(status0: any, task?: any) {
  const s = String(status0 || '').trim().toLowerCase()
  if (s === 'keys_hung') return task ? isDailyTaskKeyHandoverStage(task) : true
  return ['cleaned', 'restock_pending', 'restocked', 'to_inspect', 'to_hang_keys', 'done', 'completed', 'ready'].includes(s)
}

function urgencyRank(u: string) {
  const s = String(u || '').trim().toLowerCase()
  if (s === 'urgent') return 3
  if (s === 'high') return 2
  if (s === 'medium') return 1
  return 0
}

function urgencyMeta(value: any) {
  const s = String(value || '').trim().toLowerCase()
  if (!s) return null
  if (s === 'urgent') return { text: '紧急', pill: styles.urgencyUrgent, textStyle: styles.urgencyUrgentText }
  if (s === 'high') return { text: '高优先', pill: styles.urgencyHigh, textStyle: styles.urgencyHighText }
  if (s === 'medium') return null
  return { text: '低优先', pill: styles.urgencyLow, textStyle: styles.urgencyLowText }
}

function taskSortIndexValue(task: WorkTaskItem) {
  const raw = (task as any).sort_index
  if (raw == null) return Number.POSITIVE_INFINITY
  const n = Number(raw)
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY
}

function taskRegionValue(task: WorkTaskItem) {
  return String((task as any).region || task.property?.region || '').trim()
}

const MANAGER_REGION_ORDER = ['West Melbourne', 'Melbourne', 'Docklands', 'Southbank', 'St Kilda'] as const

function managerRegionRank(region0: string) {
  const region = String(region0 || '').trim().toLowerCase()
  if (!region) return Number.POSITIVE_INFINITY
  const idx = MANAGER_REGION_ORDER.findIndex((item) => item.toLowerCase() === region)
  return idx >= 0 ? idx : MANAGER_REGION_ORDER.length
}

function taskCleanerSortValue(task: WorkTaskItem) {
  const personnel = taskPersonnelPresentation(task as any)
  if (personnel.mode === 'execution') return personnel.executorName
  return personnel.cleanerName || personnel.inspectorName
}

function taskManagerSearchText(task: WorkTaskItem) {
  return [
    task.property?.code,
    task.property?.address,
    task.title,
    (task as any).region,
    task.property?.region,
    (task as any).executor_name,
    (task as any).cleaner_name,
    (task as any).cleaner_id,
    task.assignee_id,
    (task as any).inspector_name,
    (task as any).inspector_id,
  ]
    .map((value) => String(value || '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ')
}

function compareManagerTaskGrouping(a: WorkTaskItem, b: WorkTaskItem) {
  const ar = taskRegionValue(a)
  const br = taskRegionValue(b)
  const aRegionEmpty = !ar
  const bRegionEmpty = !br
  if (aRegionEmpty !== bRegionEmpty) return aRegionEmpty ? 1 : -1
  const regionRankDelta = managerRegionRank(ar) - managerRegionRank(br)
  if (regionRankDelta) return regionRankDelta
  const regionDelta = ar.localeCompare(br)
  if (regionDelta) return regionDelta

  const ac = taskCleanerSortValue(a)
  const bc = taskCleanerSortValue(b)
  const aCleanerEmpty = !ac
  const bCleanerEmpty = !bc
  if (aCleanerEmpty !== bCleanerEmpty) return aCleanerEmpty ? 1 : -1
  const cleanerDelta = ac.localeCompare(bc)
  if (cleanerDelta) return cleanerDelta

  return 0
}

function taskKindLabel(kind: string) {
  const s = String(kind || '').trim().toLowerCase()
  if (s === 'cleaning') return '清洁'
  if (s === 'inspection') return '检查'
  if (s === 'execution') return '执行'
  if (s === 'maintenance') return '维修'
  if (s === 'deep_cleaning') return '深清'
  if (s === 'daily_necessities') return '日用品'
  if (s === 'offline') return '线下'
  if (s) return s
  return '任务'
}

function taskTagStylePair(tone: TaskTone) {
  if (tone === 'special') return { container: styles.tagSpecial, text: styles.tagSpecialText }
  if (tone === 'pending') return { container: styles.tagPending, text: styles.tagPendingText }
  if (tone === 'danger') return { container: styles.tagDanger, text: styles.tagDangerText }
  if (tone === 'success') return { container: styles.tagSuccess, text: styles.tagSuccessText }
  if (tone === 'info') return { container: styles.tagInfo, text: styles.tagInfoText }
  return { container: styles.tagNormal, text: styles.tagNormalText }
}

function statusPillStylePair(tone: TaskTone) {
  if (tone === 'special') return { pill: styles.statusPurple, text: styles.statusTextPurple }
  if (tone === 'pending') return { pill: styles.statusAmber, text: styles.statusTextAmber }
  if (tone === 'success') return { pill: styles.statusGreen, text: styles.statusTextGreen }
  if (tone === 'neutral') return { pill: styles.statusGray, text: styles.statusTextGray }
  return { pill: styles.statusBlue, text: styles.statusTextBlue }
}

function isDoneLikeStatus(status0: string, task?: any) {
  if (task && isDailyTaskKeyHandoverStage(task)) return true
  const s = String(status0 || '').trim().toLowerCase()
  if (s === 'keys_hung') return task ? isDailyTaskKeyHandoverStage(task) : true
  return s === 'done' || s === 'completed' || s === 'ready' || s === 'cleaned' || s === 'restock_pending' || s === 'restocked' || s === 'inspected'
}

function stripPhotoLines(text: any) {
  const s = String(text || '').trim()
  if (!s) return ''
  const lines = s
    .split('\n')
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .filter((x) => !/^照片\s*\d*\s*:/i.test(x))
  return lines.join('\n').trim()
}

function initialsOf(name: string) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/g)
    .filter(Boolean)
  const a = (parts[0] || '?')[0] || '?'
  const b = parts.length > 1 ? (parts[parts.length - 1] || '')[0] || '' : ''
  return `${a}${b}`.toUpperCase()
}

function warehouseKeyStatusText(status: string) {
  const s = String(status || '').trim().toLowerCase()
  if (s === 'borrowed' || s === 'in_transit') return '已借出'
  if (s === 'available') return '可借用'
  return s || '未知'
}

function warehouseKeyEventText(action: string) {
  const s = String(action || '').trim().toLowerCase()
  if (s === 'borrow') return '借出'
  if (s === 'return') return '归还'
  if (s === 'handover') return '转交'
  return '更新'
}

export function formatWarehouseKeyLatestEvent(
  event: Pick<WarehouseKeyStatus['events'][number], 'action' | 'actor_name' | 'created_at'> | null | undefined,
  referenceDate = new Date(),
) {
  const action = warehouseKeyEventText(String(event?.action || ''))
  const actorName = String(event?.actor_name || '').trim() || '未知'
  const raw = String(event?.created_at || '').trim()
  const baseText = `${actorName}${action}`
  if (!raw) return baseText
  const normalized = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(raw)
    ? raw.replace(' ', 'T')
    : raw
  const d = new Date(normalized)
  if (Number.isNaN(d.getTime())) return baseText
  const today = ymd(referenceDate)
  const yesterday = ymd(addDays(referenceDate, -1))
  const date = ymd(d)
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  if (date === today) return `${baseText} ${time}`
  if (date === yesterday) return `昨天 ${baseText} ${time}`
  return `${date} ${baseText} ${time}`
}

function isSouthbankCleaningTask(task: WorkTaskItem) {
  if (!isCleaningExecutionTask(task) && !isInspectionExecutionTask(task) && !isKeyHandoverExecutionTask(task)) return false
  const status = String(task.status || '').trim().toLowerCase()
  if (status === 'cancelled' || status === 'canceled') return false
  const region = String(task.property?.region || '').trim().toLowerCase().replace(/\s+/g, '')
  return region.includes('southbank')
}

function isCleaningTaskAssignedToUser(task: WorkTaskItem, userId: string) {
  const uid = String(userId || '').trim()
  if (!uid) return false
  const cleaning = isCleaningExecutionTask(task)
  const inspection = isInspectionExecutionTask(task)
  const handover = isKeyHandoverExecutionTask(task)
  if (!cleaning && !inspection && !handover) return false
  if (handover) return String(task.assignee_id || '').trim() === uid
  if (inspection && !cleaning) return String((task as any).inspector_id || task.assignee_id || '').trim() === uid
  if (cleaning && !inspection) return String((task as any).cleaner_id || task.assignee_id || '').trim() === uid
  return String((task as any).cleaner_id || (task as any).inspector_id || task.assignee_id || '').trim() === uid
}

function hasMobileExecutor(task: WorkTaskItem) {
  const cleaning = isCleaningExecutionTask(task)
  const inspection = isInspectionExecutionTask(task)
  const handover = isKeyHandoverExecutionTask(task)
  if (!cleaning && !inspection && !handover) return !!String(task.assignee_id || '').trim()
  if (handover) return !!String(task.assignee_id || '').trim()
  if (inspection && !cleaning) return !!String((task as any).inspector_id || task.assignee_id || '').trim()
  if (cleaning && !inspection) return !!String((task as any).cleaner_id || task.assignee_id || '').trim()
  return !!String((task as any).cleaner_id || (task as any).inspector_id || task.assignee_id || '').trim()
}

function QuickCreateCalendar({ value, onCancel, onConfirm }: {
  value: string
  onCancel: () => void
  onConfirm: (day: string) => void
}) {
  const [day, setDay] = useState(value)
  const [month, setMonth] = useState(() => parseYmd(value))
  const year = month.getFullYear()
  const index = month.getMonth()
  const start = startOfWeekMonday(new Date(year, index, 1))
  return (
    <ScrollView testID="quick-calendar" keyboardShouldPersistTaps="handled">
      <View style={styles.monthNavRow}>
        <Pressable testID="quick-calendar-prev" accessibilityRole="button" style={styles.monthNavBtn} onPress={() => setMonth(new Date(year, index - 1, 1))}>
          <Text style={styles.monthNavBtnText}>上月</Text>
        </Pressable>
        <Text style={styles.monthTitle}>{year}年{index + 1}月</Text>
        <Pressable testID="quick-calendar-next" accessibilityRole="button" style={styles.monthNavBtn} onPress={() => setMonth(new Date(year, index + 1, 1))}>
          <Text style={styles.monthNavBtnText}>下月</Text>
        </Pressable>
      </View>
      <View style={styles.monthHeader}>
        {['一', '二', '三', '四', '五', '六', '日'].map(label => (
          <Text key={label} style={styles.monthHeaderText}>{label}</Text>
        ))}
      </View>
      <View style={styles.monthGrid}>
        {Array.from({ length: 42 }, (_, offset) => {
          const date = addDays(start, offset)
          const key = ymd(date)
          if (date.getMonth() !== index) return <View key={key} style={styles.monthCell} />
          const selected = key === day
          return (
            <Pressable key={key} testID={'quick-calendar-' + key} accessibilityLabel={key} accessibilityRole="button"
              accessibilityState={{ selected }} style={styles.monthCell} onPress={() => setDay(key)}>
              <View style={[styles.monthCellInner, { minHeight: 36 }, selected && styles.monthCellSelected]}>
                <Text style={[styles.monthDay, selected && styles.monthDaySelected]}>{date.getDate()}</Text>
              </View>
            </Pressable>
          )
        })}
      </View>
      <View style={styles.createModeRow}>
        <Pressable testID="quick-calendar-cancel" accessibilityRole="button" style={styles.createModeBtn} onPress={onCancel}>
          <Text style={styles.createModeText}>取消</Text>
        </Pressable>
        <Pressable testID="quick-calendar-confirm" accessibilityRole="button" style={[styles.createModeBtn, styles.createModeBtnOn]} onPress={() => onConfirm(day)}>
          <Text style={[styles.createModeText, styles.createModeTextOn]}>确认 {day}</Text>
        </Pressable>
      </View>
    </ScrollView>
  )
}

export default function TasksScreen(props: Props) {
  const { status, user, token } = useAuth()
  const { locale, t } = useI18n()
  const { width: windowWidth, fontScale } = useWindowDimensions()
  const prefersWrappedSegments = windowWidth < 360 || fontScale >= 1.25
  const prefersCompactTaskHeader = windowWidth <= 390 || fontScale >= 1.1
  const prefersStackedWifiDetails = shouldStackWifiDetails(windowWidth, fontScale)
  const roleNames = useMemo(() => {
    const arr = Array.isArray((user as any)?.roles) ? ((user as any).roles as any[]) : []
    const ids = arr.map((x) => String(x || '').trim()).filter(Boolean)
    const primary = String((user as any)?.role || '').trim()
    if (primary) ids.unshift(primary)
    return Array.from(new Set(ids))
  }, [user])
  const activeRole = String((user as any)?.role || '').trim().toLowerCase()
  const permissionCodes = useMemo(() => {
    const values = Array.isArray((user as any)?.permissions) ? ((user as any).permissions as any[]) : []
    return Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)))
  }, [user])
  const canManagerMode = useMemo(
    () => isManagerRole(roleNames) || isTaskManagerUser(user),
    [roleNames, user],
  )
  const canSeeDayEndOverview = useMemo(() => roleNames.includes('admin') || roleNames.includes('offline_manager'), [roleNames])
  const canTaskManagerView = useMemo(() => isTaskManagerUser(user), [user])
  const canSwitchMode = useMemo(() => canSwitchTaskMode(user), [user])
  const [mode, setMode] = useState<'cleaning' | 'manager'>('cleaning')
  const [period, setPeriod] = useState<Period>('today')
  const [selectedDate, setSelectedDate] = useState<string>(() => taskBusinessDateKey())
  const [loadError, setLoadError] = useState<string | null>(null)
  const [taskLoadDiagnosticsText, setTaskLoadDiagnosticsText] = useState<string | null>(null)
  const [taskLoadDiagnosticsCopied, setTaskLoadDiagnosticsCopied] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [view, setView] = useState<WorkTasksView>('all')
  const [reorderMode, setReorderMode] = useState(false)
  const [orderMarks, setOrderMarks] = useState<Record<string, string>>({})
  const [orderList, setOrderList] = useState<string[]>([])
  const [savingOrder, setSavingOrder] = useState(false)
  const savingOrderRef = useRef(false)
  const [, bump] = useState(0)
  const notifiedInspectionsRef = useRef<Record<string, boolean>>({})
  const [banner, setBanner] = useState<{ title: string; message: string } | null>(null)
  const [dayEndComplete, setDayEndComplete] = useState<boolean | null>(null)
  const [dayEndOverviewUsers, setDayEndOverviewUsers] = useState<DayEndOverviewUser[]>([])
  const [dayEndOverviewLoading, setDayEndOverviewLoading] = useState(false)
  const [staffProgressCollapsed, setStaffProgressCollapsed] = useState(true)
  const [dayEndOverviewRevision, setDayEndOverviewRevision] = useState(0)
  const dayEndOverviewByDateRef = useRef<Record<string, DayEndOverviewUser[]>>({})
  const [warehouseKey, setWarehouseKey] = useState<WarehouseKeyStatus | null>(null)
  const [warehouseKeyLoading, setWarehouseKeyLoading] = useState(false)
  const [warehouseKeyBusy, setWarehouseKeyBusy] = useState(false)
  const [warehouseKeyExpanded, setWarehouseKeyExpanded] = useState(false)
  const [warehouseTransferOpen, setWarehouseTransferOpen] = useState(false)
  const [warehouseNote, setWarehouseNote] = useState('')
  const [quickCreateOpen, setQuickCreateOpen] = useState(false)
  const [quickCreateMode, setQuickCreateMode] = useState<QuickCreateMode>('checkin')
  const [quickCreateBusy, setQuickCreateBusy] = useState(false)
  const [quickCreateProperty, setQuickCreateProperty] = useState('')
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [quickCreateDate, setQuickCreateDate] = useState(() => taskBusinessDateKey())
  const [quickCreateTime, setQuickCreateTime] = useState('3pm')
  const [quickCreateOldCode, setQuickCreateOldCode] = useState('')
  const [quickCreateNewCode, setQuickCreateNewCode] = useState('')
  const [quickCreateNights, setQuickCreateNights] = useState('')
  const [quickCreateGuestNote, setQuickCreateGuestNote] = useState('')
  const [quickCreateLinkedCheckoutTaskId, setQuickCreateLinkedCheckoutTaskId] = useState<string | null>(null)
  const [quickCreateCheckinLinkDecision, setQuickCreateCheckinLinkDecision] = useState<QuickCreateCheckinLinkDecision>(null)
  const [quickCreateCheckoutCandidates, setQuickCreateCheckoutCandidates] = useState<ManualCheckinLinkCandidate[]>([])
  const [quickCreateCandidateLoadState, setQuickCreateCandidateLoadState] = useState<QuickCreateCandidateLoadState>('idle')
  const [quickCreateCandidateError, setQuickCreateCandidateError] = useState<string | null>(null)
  const [quickCreateCandidateLoadedScope, setQuickCreateCandidateLoadedScope] = useState<string | null>(null)
  const [quickCreateCandidateRefreshNonce, setQuickCreateCandidateRefreshNonce] = useState(0)
  const [quickCreateRequestId, setQuickCreateRequestId] = useState(() => createManualCleaningRequestId())
  const [quickCreateReplayConflict, setQuickCreateReplayConflict] = useState(false)
  const quickCreateInteractionLocked = quickCreateBusy || quickCreateReplayConflict
  const [quickCreateLinkedCheckinTaskId, setQuickCreateLinkedCheckinTaskId] = useState<string | null>(null)
  const [quickCreateCheckoutLinkDecision, setQuickCreateCheckoutLinkDecision] = useState<QuickCreateCheckinLinkDecision>(null)
  const [quickCreateCheckinCandidates, setQuickCreateCheckinCandidates] = useState<ManualCleaningTurnoverLinkCandidate[]>([])
  const [quickCreateCheckoutCandidateLoadState, setQuickCreateCheckoutCandidateLoadState] = useState<QuickCreateCandidateLoadState>('idle')
  const [quickCreateCheckoutCandidateError, setQuickCreateCheckoutCandidateError] = useState<string | null>(null)
  const [quickCreateCheckoutCandidateLoadedScope, setQuickCreateCheckoutCandidateLoadedScope] = useState<string | null>(null)
  const [quickCreateCheckoutCandidateRefreshNonce, setQuickCreateCheckoutCandidateRefreshNonce] = useState(0)
  const [existingTurnoverLink, setExistingTurnoverLink] = useState<ExistingTurnoverLinkDraft | null>(null)
  const [existingTurnoverLinkBusy, setExistingTurnoverLinkBusy] = useState(false)
  const [quickCreateOfflineTitle, setQuickCreateOfflineTitle] = useState('')
  const [quickCreateOfflineContent, setQuickCreateOfflineContent] = useState('')
  const [quickCreateOfflineTaskType, setQuickCreateOfflineTaskType] = useState<QuickCreateOfflineTaskType>('other')
  const [quickCreatePropertyOptions, setQuickCreatePropertyOptions] = useState<QuickCreatePropertyOption[]>([])
  const [quickCreateUsers, setQuickCreateUsers] = useState<QuickCreateUserOption[]>([])
  const [quickCreateAssigneeId, setQuickCreateAssigneeId] = useState<string | null>(null)
  const [quickCreateAssigneeOpen, setQuickCreateAssigneeOpen] = useState(false)
  useAppRestartBlocker('screen:tasks-quick-create', quickCreateOpen || quickCreateBusy, {
    kind: quickCreateBusy ? 'submitting' : 'unsaved',
    message: quickCreateBusy ? '新任务正在提交' : '新建任务表单有尚未保存的输入',
  })
  useAppRestartBlocker('screen:tasks-warehouse-transfer', warehouseTransferOpen || warehouseKeyBusy, {
    kind: warehouseKeyBusy ? 'submitting' : 'unsaved',
    message: warehouseKeyBusy ? '仓库钥匙交接正在提交' : '仓库钥匙交接表单尚未完成',
  })
  useAppRestartBlocker('screen:tasks-reorder', reorderMode || savingOrder, {
    kind: savingOrder ? 'submitting' : 'unsaved',
    message: savingOrder ? '任务排序正在保存' : '任务排序尚未保存或取消',
  })
  useAppRestartBlocker('screen:tasks-turnover-link', !!existingTurnoverLink || existingTurnoverLinkBusy, {
    kind: existingTurnoverLinkBusy ? 'submitting' : 'unsaved',
    message: existingTurnoverLinkBusy ? '同日周转关联正在提交' : '同日周转关联尚未确认或取消',
  })
  const quickCreateSubmitInFlightRef = useRef(false)
  const quickCreateCandidateRequestRef = useRef(0)
  const quickCreateCheckoutCandidateRequestRef = useRef(0)
  const existingTurnoverLinkRequestRef = useRef(0)
  const quickCreateScrollRef = useRef<ScrollView>(null)
  const quickCreateFieldLayoutsRef = useRef<Partial<Record<QuickCreateFocusField, QuickCreateFieldLayout>>>({})
  const quickCreateViewportLayoutHeightRef = useRef(0)
  const quickCreateViewportWindowYRef = useRef<number | null>(null)
  const quickCreateKeyboardTopRef = useRef<number | null>(null)
  const quickCreateViewportHeightRef = useRef(0)
  const quickCreateScrollOffsetRef = useRef(0)
  const quickCreateFocusedFieldRef = useRef<QuickCreateFocusField | null>(null)
  const quickCreateFocusSessionRef = useRef(0)
  const quickCreateRevealFrameRef = useRef<ReturnType<typeof requestAnimationFrame> | null>(null)
  const bannerTimerRef = useRef<any>(null)
  const [search, setSearch] = useState('')
  const weekRowRef = useRef<ScrollView>(null)
  const weekPagerRef = useRef<ScrollView>(null)
  const weekPagerAdjustingRef = useRef(false)
  const lastAlertsFetchRef = useRef(0)
  const shownAlertIdsRef = useRef<Record<string, boolean>>({})
  const warehouseNoticeSeenRef = useRef('')
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [taskNoticeArmed, setTaskNoticeArmed] = useState(false)
  const [checkedOutPendingMap, setCheckedOutPendingMap] = useState<Record<string, boolean>>({})
  const [guestReadyPendingMap, setGuestReadyPendingMap] = useState<Record<string, boolean>>({})
  const selectedDateRef = useRef(selectedDate)
  const periodRef = useRef<Period>(period)
  const businessDateRef = useRef(taskBusinessDateKey())
  const taskScreenMountedRef = useRef(true)
  const keyQueueReconcilePromiseRef = useRef<Promise<void> | null>(null)
  const dayEndQueueReconcilePromiseRef = useRef<Promise<void> | null>(null)
  const currentQueueRefreshContextRef = useRef<{
    sessionKey: string
    scopeKey: string
    token: string
    userId: string
    date_from: string
    date_to: string
    view: WorkTasksView
    projectionKey: string
  } | null>(null)
  const currentTaskBucketKeyRef = useRef<string | null>(null)
  const currentTaskProjectionKeyRef = useRef<string | null>(null)
  const currentTaskDisplayScopeRef = useRef<string | null>(null)
  const [taskCacheHint, setTaskCacheHint] = useState<TaskCacheHint>(null)
  const [isShowingCachedTasks, setIsShowingCachedTasks] = useState(false)
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<Record<string, boolean>>({})

  const advanceFollowedBusinessDate = useCallback(() => {
    const previousBusinessDate = businessDateRef.current
    const nextBusinessDate = taskBusinessDateKey()
    businessDateRef.current = nextBusinessDate
    if (!shouldFollowTaskBusinessDate({
      period: periodRef.current,
      selectedDate: selectedDateRef.current,
      previousBusinessDate,
      nextBusinessDate,
    })) return false
    selectedDateRef.current = nextBusinessDate
    setSelectedDate(nextBusinessDate)
    return true
  }, [])
  const [copiedFeedbackKey, setCopiedFeedbackKey] = useState<string | null>(null)
  const copyFeedbackTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const allowDerivedTaskNotices = String(token || '').startsWith('local:')
  const [keyQueueByTaskId, setKeyQueueByTaskId] = useState<Record<string, true>>({})

  const openTaskLoadDiagnostics = useCallback(() => {
    setTaskLoadDiagnosticsText(formatTaskLoadDiagnosticsText())
    setTaskLoadDiagnosticsCopied(false)
  }, [])

  const copyTaskLoadDiagnostics = useCallback(async () => {
    const report = taskLoadDiagnosticsText || formatTaskLoadDiagnosticsText()
    await Clipboard.setStringAsync(report)
    setTaskLoadDiagnosticsCopied(true)
  }, [taskLoadDiagnosticsText])

  const reloadKeyQueueState = useCallback(async () => {
    const items = await listKeyUploadQueueItems().catch(() => [])
    const next: Record<string, true> = {}
    for (const item of items || []) {
      const key = String(item.cleaning_task_id || '').trim()
      if (key) next[key] = true
    }
    setKeyQueueByTaskId(next)
  }, [])

  const handleTaskRefreshFailure = useCallback((message: string, preserveError: boolean) => {
    const snapshot = getWorkTasksSnapshot()
    const snapshotMatchesCurrentScope = snapshot.ready === true
      && !!snapshot.bucketKey
      && snapshot.bucketKey === currentTaskBucketKeyRef.current
      && snapshot.projectionKey === currentTaskProjectionKeyRef.current
    const cachedItems = snapshotMatchesCurrentScope && Array.isArray(snapshot.items) ? snapshot.items : []
    if (cachedItems.length > 0) {
      setIsShowingCachedTasks(true)
      setTaskCacheHint(buildTaskCacheHint(snapshot.lastFullSyncTimestamp || null, true))
      if (!preserveError) setLoadError(null)
      return
    }
    setIsShowingCachedTasks(false)
    setTaskCacheHint(null)
    if (!preserveError) setLoadError(message)
  }, [])

  const toggleTaskCollapsed = useCallback((taskId: string) => {
    setCollapsedTaskIds((prev) => {
      const currentlyCollapsed = prev[taskId] ?? true
      return { ...prev, [taskId]: !currentlyCollapsed }
    })
  }, [])

  const flashCopiedFeedback = useCallback((key: string) => {
    const prevTimer = copyFeedbackTimersRef.current[key]
    if (prevTimer) clearTimeout(prevTimer)
    setCopiedFeedbackKey(key)
    copyFeedbackTimersRef.current[key] = setTimeout(() => {
      setCopiedFeedbackKey((prev) => (prev === key ? null : prev))
      delete copyFeedbackTimersRef.current[key]
    }, 1600)
  }, [])

  useEffect(() => {
    taskScreenMountedRef.current = true
    return () => {
      taskScreenMountedRef.current = false
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current)
        bannerTimerRef.current = null
      }
      Object.values(copyFeedbackTimersRef.current).forEach((timer) => clearTimeout(timer))
      copyFeedbackTimersRef.current = {}
    }
  }, [])

  useEffect(() => {
    void reloadKeyQueueState()
    const unsubscribe = subscribeKeyUploadQueue(() => {
      void reloadKeyQueueState()
    })
    return unsubscribe
  }, [reloadKeyQueueState])

  function seedTaskNoticeBaseline(list: WorkTaskItem[]) {
    const next = { ...notifiedInspectionsRef.current }
    const isInspector = roleNames.includes('cleaning_inspector') || roleNames.includes('cleaner_inspector')
    if (isInspector && period === 'today') {
      for (const t of list) {
        if (isInspectionExecutionTask(t) && String(t.status || '').toLowerCase() === 'to_inspect') next[t.id] = true
      }
    }
    const role = String(user?.role || '')
    if (role === 'cleaning_inspector' || role === 'cleaner_inspector') {
      for (const t of list) {
        if (
          isInspectionExecutionTask(t) &&
          String(t.status || '').toLowerCase() === 'in_progress' &&
          !!String((t as any).key_photo_url || '').trim()
        ) {
          next[`key:${t.id}`] = true
        }
      }
    }
    if ((role === 'cleaner' || role === 'cleaner_inspector') && period === 'today') {
      for (const t of list) {
        if (!isCleaningExecutionTask(t)) continue
        const raw = String((t as any).checked_out_at || '').trim()
        const ms = Date.parse(raw)
        if (raw && Number.isFinite(ms) && Date.now() - ms < 6 * 60 * 60 * 1000) next[`co:${t.id}`] = true
      }
    }
    if (canManagerMode && mode === 'manager' && period === 'today') {
      for (const t of list) {
        if (isInspectionExecutionTask(t) && isDailyTaskKeyHandoverStage(t)) {
          next[`hung:${t.id}`] = true
        }
      }
    }
    notifiedInspectionsRef.current = next
  }

  const greetingName = useMemo(() => {
    const raw = String(user?.username || '').trim()
    if (!raw) return 'User'
    return raw.includes('@') ? raw.split('@')[0] || raw : raw
  }, [user?.username])
  useEffect(() => {
    if (!(canManagerMode && mode === 'manager') && search) setSearch('')
  }, [canManagerMode, mode, search])

  useEffect(() => {
    let alive = true
    const refresh = async () => {
      const saved = await getProfile(user)
      if (!alive) return
      setAvatarUrl(saved?.avatar_url || null)
      if (!token) return
      try {
        const remote = await getMyProfile(token)
        if (!alive) return
        const nextAvatar = String(remote.avatar_url || '').trim() || null
        setAvatarUrl(nextAvatar)
        const merged: Profile = {
          avatar_url: nextAvatar,
          display_name: String(remote.display_name || remote.username || saved?.display_name || user?.username || ''),
          phone_au: String(remote.phone_au || saved?.phone_au || ''),
          legal_name: String(remote.legal_name || saved?.legal_name || ''),
          bank_account_name: String(remote.bank_account_name || saved?.bank_account_name || ''),
          bank_bsb: String(remote.bank_bsb || saved?.bank_bsb || ''),
          bank_account_number: String(remote.bank_account_number || saved?.bank_account_number || ''),
          personal_abn: String(remote.personal_abn || saved?.personal_abn || ''),
          supplier_business_name: saved?.supplier_business_name || '',
          gst_status: saved?.gst_status || 'unconfirmed',
          gst_effective_from: saved?.gst_effective_from || '',
          photo_id_url: remote.photo_id_uploaded === undefined ? profileDocumentPresence(saved?.photo_id_url) : remote.photo_id_uploaded ? PROFILE_DOCUMENT_PRESENT : null,
          visa_document_url: remote.visa_document_uploaded === undefined ? profileDocumentPresence(saved?.visa_document_url) : remote.visa_document_uploaded ? PROFILE_DOCUMENT_PRESENT : null,
          visa_grant_number: String(remote.visa_grant_number || saved?.visa_grant_number || ''),
        }
        await setProfile(user, merged)
      } catch {}
    }
    const nav: any = props.navigation as any
    const unsub = nav && typeof nav.addListener === 'function' ? nav.addListener('focus', refresh) : null
    refresh()
    return () => {
      alive = false
      try {
        if (typeof unsub === 'function') unsub()
      } catch {}
    }
  }, [props.navigation, token, user?.id, user?.username])

  const headerInitials = useMemo(() => initialsOf(greetingName), [greetingName])

  useEffect(() => {
    periodRef.current = period
    if (period === 'today') {
      const today = taskBusinessDateKey()
      businessDateRef.current = today
      setSelectedDate(today)
    }
  }, [period])

  useEffect(() => {
    selectedDateRef.current = selectedDate
  }, [selectedDate])

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const scheduleNextBoundary = () => {
      const delay = millisecondsUntilNextTaskBusinessDate()
      timer = setTimeout(() => {
        if (cancelled) return
        advanceFollowedBusinessDate()
        scheduleNextBoundary()
      }, delay + 250)
    }
    scheduleNextBoundary()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [advanceFollowedBusinessDate])

  useEffect(() => {
    const unsub = subscribeWorkTasks(() => bump(v => v + 1))
    return () => {
      unsub()
    }
  }, [])

  useEffect(() => {
    if (!user?.id) return
    if (!canManagerMode) {
      setMode('cleaning')
      setView('mine')
      return
    }
    if (!canSwitchMode) {
      setMode('manager')
      return
    }
    ;(async () => {
      try {
        const saved = String((await AsyncStorage.getItem('tasks_mode')) || '').trim()
        setMode(saved === 'manager' ? 'manager' : 'cleaning')
      } catch {
        setMode('cleaning')
      }
    })()
  }, [user?.id])

  useEffect(() => {
    if (!canManagerMode) {
      if (mode !== 'cleaning') setMode('cleaning')
      if (view !== 'mine') setView('mine')
      return
    }
    if (!canSwitchMode) {
      if (mode !== 'manager') setMode('manager')
      if (view !== 'all' && view !== 'mine') setView('all')
      return
    }
    if (mode === 'cleaning' && view !== 'mine') setView('mine')
    if (mode === 'manager' && view !== 'all' && view !== 'mine') setView('all')
  }, [canManagerMode, canSwitchMode, mode, view])

  useEffect(() => {
    if (!canSwitchMode) return
    ;(async () => {
      try {
        await AsyncStorage.setItem('tasks_mode', mode)
      } catch {}
    })()
  }, [canSwitchMode, mode])

  const selected = useMemo(() => {
    const raw = String(selectedDate || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return new Date()
    const d = parseYmd(raw)
    return Number.isFinite(d.getTime()) ? d : new Date()
  }, [selectedDate])

  const range = useMemo(() => {
    if (period === 'month') {
      const base = selected
      const start = new Date(base.getFullYear(), base.getMonth(), 1)
      const end = new Date(base.getFullYear(), base.getMonth(), daysInMonth(start))
      return { date_from: ymd(start), date_to: ymd(end) }
    }
    const base = selected
    const start = startOfWeekMonday(base)
    const end = addDays(start, 6)
    return { date_from: ymd(start), date_to: ymd(end) }
  }, [period, selected])

  const effectiveView = useMemo<WorkTasksView>(() => {
    return canManagerMode && mode === 'manager' ? view : 'mine'
  }, [canManagerMode, mode, view])
  const includeManagerUnassignedOffline = canTaskManagerView && mode === 'manager' && view === 'all'
  const includeManagerUnassignedStayoverCleaning = canTaskManagerView && mode === 'manager' && view === 'all'
  const currentTaskProjectionKey = useMemo(() => makeWorkTasksProjectionKey({
    roles: roleNames,
    permissions: permissionCodes,
    activeRole,
    view: effectiveView,
    includeManagerUnassignedOffline,
    includeManagerUnassignedStayoverCleaning,
  }), [activeRole, effectiveView, includeManagerUnassignedOffline, includeManagerUnassignedStayoverCleaning, permissionCodes, roleNames])
  const currentTaskBucketKey = useMemo(() => {
    if (status !== 'signedIn' || !user?.id || !token) return null
    return makeWorkTasksBucketKey({ userId: user.id, date_from: range.date_from, date_to: range.date_to, view: effectiveView })
  }, [effectiveView, range.date_from, range.date_to, status, token, user?.id])
  currentTaskBucketKeyRef.current = currentTaskBucketKey
  currentTaskProjectionKeyRef.current = currentTaskProjectionKey
  const currentTaskDisplayScope = currentTaskBucketKey ? `${currentTaskBucketKey}|${currentTaskProjectionKey}` : null
  currentTaskDisplayScopeRef.current = currentTaskDisplayScope
  const queueSessionKey = `${String(token || '')}|${String(user?.id || '')}`
  const queueScopeKey = `${queueSessionKey}|${range.date_from}|${range.date_to}|${effectiveView}|${currentTaskProjectionKey}`
  currentQueueRefreshContextRef.current = status === 'signedIn' && token && user?.id
    ? {
        sessionKey: queueSessionKey,
        scopeKey: queueScopeKey,
        token,
        userId: user.id,
        date_from: range.date_from,
        date_to: range.date_to,
        view: effectiveView,
        projectionKey: currentTaskProjectionKey,
      }
    : null

  const startOfflineQueueMaintenance = useCallback(() => {
    if (status !== 'signedIn' || !user?.id || !token) return
    const sessionKey = queueSessionKey
    const reconcile = async (result: { processed?: number } | null | undefined, invalidateDayEnd: boolean) => {
      if (Number(result?.processed || 0) <= 0) return
      const current = currentQueueRefreshContextRef.current
      if (!taskScreenMountedRef.current || !current || current.sessionKey !== sessionKey) return
      if (invalidateDayEnd) {
        dayEndOverviewByDateRef.current = {}
        setDayEndOverviewRevision((prev) => prev + 1)
      }
      // A successful upload changes authoritative task/day-end state after the
      // visible GET may already have completed. Force goes through the shared
      // MZ-049 coordinator, so concurrent refreshes still coalesce and a real
      // background transition defers the read until foreground resumes.
      try {
        await requestWorkTasksRefresh({
          token: current.token,
          userId: current.userId,
          date_from: current.date_from,
          date_to: current.date_to,
          view: current.view,
          projectionKey: current.projectionKey,
          isCurrent: () => taskScreenMountedRef.current
            && currentQueueRefreshContextRef.current?.scopeKey === current.scopeKey,
          mode: 'force',
          reason: 'offline_queue_reconciled',
        })
      } catch {
        const retry = currentQueueRefreshContextRef.current
        if (!taskScreenMountedRef.current || !retry || retry.sessionKey !== sessionKey) return
        // Match MZ-049 authority refreshes: preserve one bounded retry through
        // the coordinator after a transient authoritative GET failure.
        await requestWorkTasksRefresh({
          token: retry.token,
          userId: retry.userId,
          date_from: retry.date_from,
          date_to: retry.date_to,
          view: retry.view,
          projectionKey: retry.projectionKey,
          isCurrent: () => taskScreenMountedRef.current
            && currentQueueRefreshContextRef.current?.scopeKey === retry.scopeKey,
          mode: 'consistency',
          reason: 'offline_queue_reconcile_retry',
        }).catch(() => {})
      }
    }
    if (!keyQueueReconcilePromiseRef.current) {
      const keyRun = Promise.resolve()
        .then(() => processKeyUploadQueue(token))
        .then((result) => reconcile(result, false))
        .catch(() => {})
      keyQueueReconcilePromiseRef.current = keyRun
      void keyRun.finally(() => {
        if (keyQueueReconcilePromiseRef.current === keyRun) keyQueueReconcilePromiseRef.current = null
      })
    }
    if (!dayEndQueueReconcilePromiseRef.current) {
      const dayEndRun = Promise.resolve()
        .then(() => processDayEndHandoverQueue(token))
        .then((result) => reconcile(result, true))
        .catch(() => {})
      dayEndQueueReconcilePromiseRef.current = dayEndRun
      void dayEndRun.finally(() => {
        if (dayEndQueueReconcilePromiseRef.current === dayEndRun) dayEndQueueReconcilePromiseRef.current = null
      })
    }
  }, [queueSessionKey, status, token, user?.id])

  const refreshTasksData = useCallback(async (opts?: { silent?: boolean; preserveError?: boolean; mode?: 'passive' | 'force'; reason?: string }) => {
    if (status !== 'signedIn' || !user?.id || !token || !currentTaskDisplayScope) return
    const silent = opts?.silent === true
    const preserveError = opts?.preserveError === true
    const requestedScope = currentTaskDisplayScope
    const isCurrent = () => taskScreenMountedRef.current
      && currentTaskDisplayScopeRef.current === requestedScope
    if (!silent) {
      // A pull-to-refresh gesture proves this screen is interactively visible.
      // Release any force refresh that iOS may have queued while AppState was
      // briefly `inactive`, so the native refresh indicator cannot wait forever.
      setWorkTasksRefreshForeground(true)
      setRefreshing(true)
      dayEndOverviewByDateRef.current = {}
      setDayEndOverviewRevision((prev) => prev + 1)
    }
    try {
      // Offline write queues have their own app-start, foreground and
      // reconnect maintenance. A task-list pull must not wait for every
      // queued photo upload before it can settle the native refresh control.
      startOfflineQueueMaintenance()
      await requestWorkTasksRefresh({
        token,
        userId: user.id,
        date_from: range.date_from,
        date_to: range.date_to,
        view: effectiveView,
        projectionKey: currentTaskProjectionKey,
        isCurrent,
        mode: opts?.mode || 'force',
        reason: opts?.reason || 'tasks_screen_refresh',
      })
      if (!isCurrent()) return
      const realtimeActive = await activateWorkTasksRealtime({
        token,
        userId: user.id,
        date_from: range.date_from,
        date_to: range.date_to,
        view: effectiveView,
        projectionKey: currentTaskProjectionKey,
        includeManagerUnassignedOffline,
        includeManagerUnassignedStayoverCleaning,
        isCurrent,
      })
      if (!realtimeActive || !isCurrent()) return
      // SLA alerts are ancillary to the list refresh. Their independent
      // network timeout must not extend the pull-to-refresh spinner.
      void maybeFetchSlaAlerts().catch(() => {})
      seedTaskNoticeBaseline(getWorkTasksSnapshot().items || [])
      setTaskNoticeArmed(true)
      setIsShowingCachedTasks(false)
      setTaskCacheHint(null)
      setLoadError(null)
    } catch (e: any) {
      if (!isCurrent()) return
      handleTaskRefreshFailure(String(e?.message || '加载失败'), preserveError)
      throw e
    } finally {
      if (!silent && isCurrent()) setRefreshing(false)
    }
  }, [currentTaskDisplayScope, currentTaskProjectionKey, effectiveView, handleTaskRefreshFailure, includeManagerUnassignedOffline, includeManagerUnassignedStayoverCleaning, range.date_from, range.date_to, startOfflineQueueMaintenance, status, token, user?.id])

  useEffect(() => {
    if (status === 'signedIn' && token && user?.id) return
    deactivateWorkTasksRealtime()
    setTaskCacheHint(null)
    setIsShowingCachedTasks(false)
    setRefreshing(false)
  }, [status, token, user?.id])

  useEffect(() => {
    setTaskCacheHint(null)
    setIsShowingCachedTasks(false)
    setLoadError(null)
    setRefreshing(false)
  }, [currentTaskDisplayScope])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (status !== 'signedIn' || !user?.id || !token || !currentTaskBucketKey || !currentTaskDisplayScope) return
      const requestedScope = currentTaskDisplayScope
      const isCurrent = () => !cancelled
        && taskScreenMountedRef.current
        && currentTaskDisplayScopeRef.current === requestedScope
      setTaskNoticeArmed(false)
      void initNoticesStore().catch(() => null)
      const hydrated = await initWorkTasksStore({
        bucketKey: currentTaskBucketKey,
        projectionKey: currentTaskProjectionKey,
        session: { token, userId: user.id },
        canApply: isCurrent,
      })
      if (!hydrated || !isCurrent()) return
      const hydratedSnapshot = getWorkTasksSnapshot()
      const hydratedCurrentProjection = hydratedSnapshot.ready === true
        && hydratedSnapshot.bucketKey === currentTaskBucketKey
        && hydratedSnapshot.projectionKey === currentTaskProjectionKey
      if (!hydratedCurrentProjection) return
      const hasCachedItems = Array.isArray(hydratedSnapshot.items) && hydratedSnapshot.items.length > 0
      setLoadError(null)
      setIsShowingCachedTasks(hasCachedItems)
      setTaskCacheHint(hasCachedItems ? buildTaskCacheHint(hydratedSnapshot.lastFullSyncTimestamp || null, false) : null)
      try {
        await refreshTasksData({ silent: true, mode: 'force', reason: 'tasks_initial_load' })
      } catch (e: any) {
        if (isCurrent()) handleTaskRefreshFailure(String((e as any)?.message || '加载失败'), false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [currentTaskBucketKey, currentTaskDisplayScope, currentTaskProjectionKey, handleTaskRefreshFailure, refreshTasksData, status, token, user?.id])

  useEffect(() => {
    if (status !== 'signedIn' || !token || !user?.id) return
    const nav: any = props.navigation as any
    const onFocus = async () => {
      if (advanceFollowedBusinessDate()) return
      if (canKeepTaskListOnFocus(getWorkTasksSnapshot(), currentTaskBucketKeyRef.current, currentTaskProjectionKeyRef.current)) return
      try {
        await refreshTasksData({ silent: true, preserveError: true, mode: 'passive', reason: 'tasks_screen_focus' })
      } catch {}
    }
    const unsub = nav && typeof nav.addListener === 'function' ? nav.addListener('focus', onFocus) : null
    return () => {
      try {
        if (typeof unsub === 'function') unsub()
      } catch {}
    }
  }, [advanceFollowedBusinessDate, props.navigation, refreshTasksData, status, token, user?.id])

  useEffect(() => {
    if (!token || !user?.id) return
    let cancelled = false
    setWorkTasksRefreshForeground(AppState.currentState !== 'background')
    const onAppActive = async () => {
      if (cancelled) return
      if (advanceFollowedBusinessDate()) return
      try {
        await refreshTasksData({ silent: true, preserveError: true, mode: 'passive', reason: 'tasks_app_active' })
      } catch {}
    }
    const sub = AppState.addEventListener('change', (nextState) => {
      // iOS reports `inactive` during short foreground interruptions. Only a
      // real background transition should suspend coordinated task refreshes.
      setWorkTasksRefreshForeground(nextState !== 'background')
      if (nextState !== 'active') return
      void onAppActive()
    })
    return () => {
      cancelled = true
      try {
        sub.remove()
      } catch {}
    }
  }, [advanceFollowedBusinessDate, refreshTasksData, token, user?.id])

  const taskSnapshot = getWorkTasksSnapshot()
  const snapshotMatchesCurrentScope = !!currentTaskBucketKey
    && taskSnapshot.bucketKey === currentTaskBucketKey
    && taskSnapshot.projectionKey === currentTaskProjectionKey
  const currentTaskBucketReady = snapshotMatchesCurrentScope && taskSnapshot.ready === true
  const items = useMemo(
    () => currentTaskBucketReady && Array.isArray(taskSnapshot.items) ? taskSnapshot.items : [],
    [currentTaskBucketReady, taskSnapshot.items],
  )
  // Reconcile against the complete authorized bucket before grouping by the
  // display date. A current projection stays on its scheduled date while an
  // immutable completion record belongs to the actual work-record date, so a
  // per-day reconciliation cannot see both sides of a cross-day completion.
  const reconciledItems = useMemo(() => reconcileDailyTaskDisplay(items), [items])
  const quickCreateResolvedProperty = useMemo(() => {
    const raw = String(quickCreateProperty || '').trim().toUpperCase()
    if (!raw) return null
    return quickCreatePropertyOptions.find((item) => [item.id, item.code].some((value) => String(value || '').trim().toUpperCase() === raw)) || null
  }, [quickCreateProperty, quickCreatePropertyOptions])
  const quickCreateCandidateScope = useMemo(() => {
    if (!quickCreateOpen || quickCreateMode !== 'checkin' || !quickCreateResolvedProperty?.id || !/^\d{4}-\d{2}-\d{2}$/.test(quickCreateDate)) return null
    return `${quickCreateResolvedProperty.id}|${quickCreateDate}`
  }, [quickCreateDate, quickCreateMode, quickCreateOpen, quickCreateResolvedProperty?.id])
  const quickCreateCandidateScopeReady = !!quickCreateCandidateScope
    && quickCreateCandidateLoadedScope === quickCreateCandidateScope
    && quickCreateCandidateLoadState === 'ready'
  const quickCreateVisibleCheckoutCandidates = quickCreateCandidateScopeReady ? quickCreateCheckoutCandidates : []
  useEffect(() => {
    const requestId = ++quickCreateCandidateRequestRef.current
    setQuickCreateCheckoutCandidates([])
    setQuickCreateLinkedCheckoutTaskId(null)
    setQuickCreateCheckinLinkDecision(null)
    setQuickCreateCandidateError(null)
    setQuickCreateCandidateLoadedScope(null)
    setQuickCreateLinkedCheckinTaskId(null)
    setQuickCreateCheckoutLinkDecision(null)
    setQuickCreateCheckinCandidates([])
    setQuickCreateCheckoutCandidateLoadState('idle')
    setQuickCreateCheckoutCandidateError(null)
    setQuickCreateCheckoutCandidateLoadedScope(null)
    if (!token || !quickCreateCandidateScope || !quickCreateResolvedProperty?.id) {
      setQuickCreateCandidateLoadState('idle')
      return () => {
        if (quickCreateCandidateRequestRef.current === requestId) quickCreateCandidateRequestRef.current += 1
      }
    }
    setQuickCreateCandidateLoadState('loading')
    void listManualCheckinLinkCandidates(token, {
      property_id: quickCreateResolvedProperty.id,
      task_date: quickCreateDate,
    }).then((items) => {
      if (quickCreateCandidateRequestRef.current !== requestId) return
      const deduped = Array.from(new Map(items.map((item) => [item.id, item])).values())
      setQuickCreateCheckoutCandidates(deduped)
      setQuickCreateCandidateLoadedScope(quickCreateCandidateScope)
      setQuickCreateCandidateLoadState('ready')
      if (deduped.length === 0) {
        setQuickCreateCheckinLinkDecision('independent')
        setQuickCreateLinkedCheckoutTaskId(null)
      } else if (deduped.length === 1) {
        setQuickCreateCheckinLinkDecision('link')
        setQuickCreateLinkedCheckoutTaskId(deduped[0].id)
      }
    }).catch((error: any) => {
      if (quickCreateCandidateRequestRef.current !== requestId) return
      setQuickCreateCandidateLoadState('error')
      setQuickCreateCandidateError(String(error?.message || '退房关联候选加载失败，请重试'))
    })
    return () => {
      if (quickCreateCandidateRequestRef.current === requestId) quickCreateCandidateRequestRef.current += 1
    }
  }, [quickCreateCandidateRefreshNonce, quickCreateCandidateScope, quickCreateDate, quickCreateResolvedProperty?.id, token])
  const quickCreateCheckoutCandidateScope = useMemo(() => {
    if (!quickCreateOpen || quickCreateMode !== 'checkout' || !quickCreateResolvedProperty?.id || !/^\d{4}-\d{2}-\d{2}$/.test(quickCreateDate)) return null
    return `${quickCreateResolvedProperty.id}|${quickCreateDate}`
  }, [quickCreateDate, quickCreateMode, quickCreateOpen, quickCreateResolvedProperty?.id])
  const quickCreateCheckoutCandidateScopeReady = !!quickCreateCheckoutCandidateScope
    && quickCreateCheckoutCandidateLoadedScope === quickCreateCheckoutCandidateScope
    && quickCreateCheckoutCandidateLoadState === 'ready'
  const quickCreateVisibleCheckinCandidates = quickCreateCheckoutCandidateScopeReady ? quickCreateCheckinCandidates : []
  useEffect(() => {
    const requestId = ++quickCreateCheckoutCandidateRequestRef.current
    setQuickCreateCheckinCandidates([])
    setQuickCreateLinkedCheckinTaskId(null)
    setQuickCreateCheckoutLinkDecision(null)
    setQuickCreateCheckoutCandidateError(null)
    setQuickCreateCheckoutCandidateLoadedScope(null)
    if (!token || !quickCreateCheckoutCandidateScope || !quickCreateResolvedProperty?.id) {
      setQuickCreateCheckoutCandidateLoadState('idle')
      return () => {
        if (quickCreateCheckoutCandidateRequestRef.current === requestId) quickCreateCheckoutCandidateRequestRef.current += 1
      }
    }
    setQuickCreateCheckoutCandidateLoadState('loading')
    void listManualCheckoutLinkCandidates(token, {
      property_id: quickCreateResolvedProperty.id,
      task_date: quickCreateDate,
    }).then((items) => {
      if (quickCreateCheckoutCandidateRequestRef.current !== requestId) return
      const deduped = normalizeManualTurnoverLinkCandidates(items)
      setQuickCreateCheckinCandidates(deduped)
      setQuickCreateCheckoutCandidateLoadedScope(quickCreateCheckoutCandidateScope)
      setQuickCreateCheckoutCandidateLoadState('ready')
      if (deduped.length === 0) {
        setQuickCreateCheckoutLinkDecision('independent')
        setQuickCreateLinkedCheckinTaskId(null)
      } else if (deduped.length === 1) {
        setQuickCreateCheckoutLinkDecision('link')
        setQuickCreateLinkedCheckinTaskId(deduped[0].id)
      }
    }).catch((error: any) => {
      if (quickCreateCheckoutCandidateRequestRef.current !== requestId) return
      setQuickCreateCheckoutCandidateLoadState('error')
      setQuickCreateCheckoutCandidateError(String(error?.message || '入住关联候选加载失败，请重试'))
    })
    return () => {
      if (quickCreateCheckoutCandidateRequestRef.current === requestId) quickCreateCheckoutCandidateRequestRef.current += 1
    }
  }, [quickCreateCheckoutCandidateRefreshNonce, quickCreateCheckoutCandidateScope, quickCreateDate, quickCreateResolvedProperty?.id, token])
  const tasksByDate = useMemo(() => {
    const map = new Map<string, WorkTaskItem[]>()
    for (const task of reconciledItems) {
      const list = map.get(task.date) || []
      list.push(task)
      map.set(task.date, list)
    }
    return map
  }, [reconciledItems])

  function findWorkTaskForCleaningIds(cleaningIds: any[]) {
    const ids = (cleaningIds || []).map((x: any) => String(x || '').trim()).filter(Boolean)
    if (!ids.length) return null
    const all = getWorkTasksSnapshot().items || []
    for (const task of all) {
      if (task.source_type !== 'cleaning_tasks') continue
      const srcIds = allRelatedSourceIdsFromTask(task)
      const srcId = String(task.source_id || '')
      for (const id of ids) {
        if (srcId === id || srcIds.includes(id)) return task
      }
    }
    return null
  }

  async function maybeFetchSlaAlerts() {
    if (!token) return
    const requestScope = currentQueueRefreshContextRef.current?.scopeKey
    const role = String(user?.role || '')
    const isCleaner = role === 'cleaner' || role === 'cleaner_inspector'
    const interval = isCleaner ? 120000 : 300000
    const now = Date.now()
    if (now - lastAlertsFetchRef.current < interval) return
    lastAlertsFetchRef.current = now
    let alerts: any[] = []
    try {
      alerts = await listMzappAlerts(token, { unread: true, kind: 'key_upload_sla', limit: 50 })
    } catch {
      return
    }
    if (!taskScreenMountedRef.current || currentQueueRefreshContextRef.current?.scopeKey !== requestScope) return
    const next = alerts.find(a => a && a.id && !shownAlertIdsRef.current[String(a.id)])
    if (!next) return
    const id = String(next.id)
    const payload = (next as any).payload || {}
    const level = String((next as any).level || payload.level || '')
    const position = Number(payload.position || (next as any).position || 0)
    const code = String(payload.property_code || '').trim()
    const addr = String(payload.property_address || '').trim()
    const phone = payload.cleaner_phone_au == null ? null : String(payload.cleaner_phone_au || '').trim()
    const cleaningIds = Array.isArray(payload.cleaning_task_ids) ? payload.cleaning_task_ids : []
    const workTask = findWorkTaskForCleaningIds(cleaningIds)
    if (!taskScreenMountedRef.current || currentQueueRefreshContextRef.current?.scopeKey !== requestScope) return
    shownAlertIdsRef.current[id] = true
    void markMzappAlertRead(token, id).catch(() => {})
    const title = level === 'escalate' ? '钥匙未上传（超时）' : '请上传钥匙照片'
    const lines = [position ? `第 ${position} 个房间` : '', code ? `房源：${code}` : '', addr ? addr : ''].filter(Boolean)
    const msg = lines.join('\n')
    if (level === 'escalate') {
      Alert.alert(
        title,
        msg,
        [
          {
            text: '打电话',
            onPress: async () => {
              if (!phone) {
                Alert.alert(t('common_error'), '清洁手机号缺失')
                return
              }
              const url = `tel:${phone.replace(/\s+/g, '')}`
              try {
                const ok = await Linking.canOpenURL(url)
                if (!ok) throw new Error('not supported')
                await Linking.openURL(url)
              } catch {
                Alert.alert(t('common_error'), `无法拨打：${phone}`)
              }
            },
          },
          {
            text: '查看任务',
            onPress: () => {
              if (!workTask) return
              if (canTaskManagerView && workTask.source_type === 'cleaning_tasks') {
                props.navigation.navigate('ManagerDailyTask', { taskId: workTask.id })
                return
              }
              props.navigation.navigate('TaskDetail', { id: workTask.id })
            },
          },
          { text: t('common_cancel') },
        ],
        { cancelable: true },
      )
      return
    }
    Alert.alert(
      title,
      msg,
      [
        {
          text: '去上传',
          onPress: () => {
            if (!workTask) return
            if (canTaskManagerView && workTask.source_type === 'cleaning_tasks') {
              props.navigation.navigate('ManagerDailyTask', { taskId: workTask.id })
              return
            }
            props.navigation.navigate('TaskDetail', { id: workTask.id, action: 'upload_key' })
          },
        },
        { text: t('common_cancel') },
      ],
      { cancelable: true },
    )
  }

  const weekDays = useMemo(() => {
    const labelsZh = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    const labelsEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    return taskWeekDateKeys(selectedDate).map((key, idx) => {
      const date = parseYmd(key)
      const hasTask = (tasksByDate.get(key) || []).length > 0
      const isSelected = key === selectedDate
      const dow = locale === 'en' ? labelsEn[idx] : labelsZh[idx]
      return { key, dow, day: date.getDate(), hasTask, isSelected }
    })
  }, [locale, selectedDate, tasksByDate])

  useEffect(() => {
    if (period !== 'today') return
    const d = parseYmd(selectedDate)
    const id = setTimeout(() => {
      if (shouldScrollWeekRowToEnd(d)) weekRowRef.current?.scrollToEnd({ animated: false })
      else weekRowRef.current?.scrollTo({ x: 0, y: 0, animated: false })
    }, 0)
    return () => clearTimeout(id)
  }, [period, selectedDate])

  const weekPagerWidth = useMemo(() => Math.max(1, Number(windowWidth || 0) - 32), [windowWidth])
  const weekPagerCenterIndex = 2

  const weekPagerPages = useMemo(() => {
    if (period !== 'week') return []
    const base = selected
    const start = startOfWeekMonday(base)
    const labelsZh = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
    const labelsEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    const labels = locale === 'en' ? labelsEn : labelsZh
    return Array.from({ length: 5 }).map((_, pageIdx) => {
      const weekStart = addDays(start, (pageIdx - weekPagerCenterIndex) * 7)
      const days = Array.from({ length: 7 }).map((__, idx) => {
        const date = addDays(weekStart, idx)
        const key = ymd(date)
        const hasTask = (tasksByDate.get(key) || []).length > 0
        const isSelected = key === selectedDate
        return { key, dow: labels[idx], day: date.getDate(), hasTask, isSelected }
      })
      return { key: ymd(weekStart), days }
    })
  }, [locale, period, selected, selectedDate, tasksByDate])

  useEffect(() => {
    if (period !== 'week') return
    const id = setTimeout(() => {
      weekPagerAdjustingRef.current = true
      weekPagerRef.current?.scrollTo({ x: weekPagerWidth * weekPagerCenterIndex, y: 0, animated: false })
      setTimeout(() => {
        weekPagerAdjustingRef.current = false
      }, 0)
    }, 0)
    return () => clearTimeout(id)
  }, [period, selectedDate, weekPagerWidth])

  const onWeekPagerMomentumEnd = (e: any) => {
    if (period !== 'week') return
    if (weekPagerAdjustingRef.current) return
    const x = Number(e?.nativeEvent?.contentOffset?.x || 0)
    const idx = Math.round(x / weekPagerWidth)
    const delta = idx - weekPagerCenterIndex
    if (!delta) return
    const next = addDays(selected, delta * 7)
    setSelectedDate(ymd(next))
  }

  const monthGrid = useMemo(() => {
    const base = selected
    const monthStart = new Date(base.getFullYear(), base.getMonth(), 1)
    const start = startOfWeekMonday(monthStart)
    const total = 42
    const month = monthStart.getMonth()
    const days = daysInMonth(monthStart)
    const labelsZh = ['一', '二', '三', '四', '五', '六', '日']
    const labelsEn = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
    const header = locale === 'en' ? labelsEn : labelsZh
    const cells = Array.from({ length: total }).map((_, idx) => {
      const date = addDays(start, idx)
      const inMonth = date.getMonth() === month && date.getDate() >= 1 && date.getDate() <= days
      const key = ymd(date)
      const hasTask = (tasksByDate.get(key) || []).length > 0
      const isSelected = key === selectedDate
      return { key, date, day: date.getDate(), inMonth, hasTask, isSelected }
    })
    return { header, cells }
  }, [locale, selected, selectedDate, tasksByDate])

  const monthTitle = useMemo(() => {
    const y = selected.getFullYear()
    const m = selected.getMonth()
    const m2 = m + 1
    if (locale === 'en') {
      const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
      return `${names[m] || m2} ${y}`
    }
    return `${y}年${m2}月`
  }, [locale, selected])

  const gotoPrevMonth = () => {
    const d = new Date(selected.getFullYear(), selected.getMonth() - 1, 1)
    setSelectedDate(ymd(d))
  }

  const gotoNextMonth = () => {
    const d = new Date(selected.getFullYear(), selected.getMonth() + 1, 1)
    setSelectedDate(ymd(d))
  }

  const selectedTasks = useMemo(() => {
    const list = (tasksByDate.get(selectedDate) || []).filter((task) => {
      if (!isDailyTaskListVisible(task, { includeManagerUnassignedOffline, includeManagerUnassignedStayoverCleaning })) return false
      if (task.work_record_visible === true && task.work_record_read_only === true) return true
      if (!includeManagerUnassignedOffline && !includeManagerUnassignedStayoverCleaning) return hasMobileExecutor(task)
      if (isCleaningExecutionTask(task) || isInspectionExecutionTask(task) || isKeyHandoverExecutionTask(task)) return true
      if (isPropertyFollowupTask(task)) return hasMobileExecutor(task)
      return true
    }).slice()
    list.sort((a, b) => {
      if (period === 'today') {
        const aStatus = String(a.status || '').trim().toLowerCase()
        const bStatus = String(b.status || '').trim().toLowerCase()
        const aDone = isDailyTaskKeyHandoverStage(a) || aStatus === 'done' || aStatus === 'completed'
        const bDone = isDailyTaskKeyHandoverStage(b) || bStatus === 'done' || bStatus === 'completed'
        if (aDone !== bDone) return aDone ? 1 : -1
      }

      if (canManagerMode && mode === 'manager') {
        const managerGroupDelta = compareManagerTaskGrouping(a, b)
        if (managerGroupDelta) return managerGroupDelta
      }

      const sortDelta = taskSortIndexValue(a) - taskSortIndexValue(b)
      if (sortDelta) return sortDelta

      const aIsExecutionTask = isCleaningExecutionTask(a) || isInspectionExecutionTask(a) || isKeyHandoverExecutionTask(a)
      const bIsExecutionTask = isCleaningExecutionTask(b) || isInspectionExecutionTask(b) || isKeyHandoverExecutionTask(b)
      const aIsOfflineTask = String(a.task_kind || '').toLowerCase() === 'offline'
      const bIsOfflineTask = String(b.task_kind || '').toLowerCase() === 'offline'
      if (!(aIsExecutionTask && bIsExecutionTask) && !(aIsOfflineTask && bIsOfflineTask)) {
        const ur = urgencyRank(b.urgency) - urgencyRank(a.urgency)
        if (ur) return ur
      }

      return String(a.title || '').localeCompare(String(b.title || ''))
    })
    return reconcileDailyTaskDisplay(list)
  }, [canManagerMode, includeManagerUnassignedOffline, includeManagerUnassignedStayoverCleaning, mode, period, selectedDate, tasksByDate])

  const showOwnWorkCount = status === 'signedIn' && activeRole === 'maintenance_staff' && mode !== 'manager'
  const ownWorkCount = useMemo(() => {
    if (!showOwnWorkCount || !user?.id) return 0
    const uid = String(user.id).trim()
    return new Set(selectedTasks.filter(task => String(task.assignee_id || '').trim() === uid
      && (task.source_type === 'property_maintenance' || task.source_type === 'external_maintenance_orders' || task.source_type === 'property_deep_cleaning'
        || String(task.task_kind || '').trim().toLowerCase() === 'maintenance'))
      .map(task => task.source_id ? JSON.stringify([task.source_type, task.source_id]) : task.id)).size
  }, [selectedTasks, showOwnWorkCount, user?.id])
  const dailyGroupStats = useMemo(() => dailyTaskGroupCounts(selectedTasks, {
    includeManagerUnassignedOffline,
    includeManagerUnassignedStayoverCleaning,
  }), [includeManagerUnassignedOffline, includeManagerUnassignedStayoverCleaning, selectedTasks])
  const dailyStatusStats = useMemo(
    () => dailyTaskStatusCounts(selectedTasks, selectedDate),
    [selectedDate, selectedTasks],
  )

  const isReorderableTask = useCallback((task: WorkTaskItem) => {
    if (task.work_record_read_only === true) return false
    if (canManagerMode && mode === 'manager') return false
    const cleaning = isCleaningExecutionTask(task)
    const inspection = isInspectionExecutionTask(task)
    const handover = isKeyHandoverExecutionTask(task)
    if (handover) {
      const currentUserId = String((user as any)?.id || '').trim()
      const executorId = String((task as any).executor_id || task.assignee_id || '').trim()
      const executionState = String((task as any).execution_state || '').trim().toLowerCase()
      return isPasswordOnlyInspectionTask(task)
        && (task as any).executor_reorderable === true
        && !isDoneLikeStatus(String(task.status || ''), task)
        && (!executionState || executionState === 'active')
        && !!currentUserId
        && executorId === currentUserId
    }
    if (!cleaning && !inspection) return true
    if (roleNames.includes('cleaner_inspector')) return cleaning || inspection
    if (roleNames.includes('cleaning_inspector')) return inspection
    if (roleNames.includes('cleaner')) return cleaning
    return false
  }, [canManagerMode, mode, roleNames, user])

  const canReorder = useMemo(
    () => selectedTasks.some(isReorderableTask),
    [isReorderableTask, selectedTasks],
  )

  useEffect(() => {
    if (!reorderMode) return
    setOrderList([])
    setOrderMarks({})
  }, [reorderMode, selectedDate])

  const renderTasks = useMemo(() => selectedTasks, [selectedTasks])
  const dayEndDate = selectedDate
  const staffProgressTitle = dayEndDate === taskBusinessDateKey() ? '今日工作情况' : `${dayEndDate} 工作情况`
  const currentUserId = String((user as any)?.id || '').trim()
  const showWarehouseKeyCard = useMemo(() => {
    if (period !== 'today') return false
    if (!currentUserId) return false
    const managerCanViewSouthbankKeys = canSeeDayEndOverview && canManagerMode && mode === 'manager' && view === 'all'
    return renderTasks.some((task) => isSouthbankCleaningTask(task) && (managerCanViewSouthbankKeys || isCleaningTaskAssignedToUser(task, currentUserId)))
  }, [canManagerMode, canSeeDayEndOverview, currentUserId, mode, period, renderTasks, view])
  const loadWarehouseKey = useCallback(async () => {
    if (!token || !showWarehouseKeyCard || !warehouseKeyExpanded) return
    setWarehouseKeyLoading(true)
    try {
      const data = await getWarehouseKeyStatus(token, { key_code: 'msq', date: dayEndDate })
      setWarehouseKey(data)
    } catch {
      setWarehouseKey(null)
    } finally {
      setWarehouseKeyLoading(false)
    }
  }, [dayEndDate, showWarehouseKeyCard, token, warehouseKeyExpanded])
  const submitWarehouseKeyEvent = useCallback(async (action: 'borrow' | 'return' | 'handover', toUserId?: string) => {
    if (!token) return
    try {
      setWarehouseKeyBusy(true)
      await createWarehouseKeyEvent(token, {
        key_code: 'msq',
        action,
        to_user_id: toUserId,
        note: warehouseNote.trim() || undefined,
        task_date: dayEndDate,
      })
      setWarehouseNote('')
      setWarehouseTransferOpen(false)
      await loadWarehouseKey()
      const title = action === 'borrow' ? '已借钥匙' : action === 'return' ? '已还钥匙' : '已转交钥匙'
      showBanner(title, 'MSQ 仓库钥匙状态已更新')
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '更新失败'))
    } finally {
      setWarehouseKeyBusy(false)
    }
  }, [dayEndDate, loadWarehouseKey, t, token, warehouseNote])
  const callWarehouseKeyHolder = useCallback(async () => {
    const phone = String(warehouseKey?.key?.holder_phone_au || '').trim()
    if (!phone) {
      Alert.alert(t('common_error'), '借出人手机号缺失')
      return
    }
    const url = `tel:${normalizeAuMobile(phone)}`
    try {
      const ok = await Linking.canOpenURL(url)
      if (!ok) throw new Error('not supported')
      await Linking.openURL(url)
    } catch {
      Alert.alert(t('common_error'), `无法拨打：${phone}`)
    }
  }, [t, warehouseKey])
  const isCleanerSelf = useMemo(() => {
    return roleNames.includes('cleaner') || roleNames.includes('cleaner_inspector')
  }, [roleNames.join('|')])
  const isInspectorSelf = useMemo(() => {
    return roleNames.includes('cleaning_inspector') || roleNames.includes('cleaner_inspector')
  }, [roleNames.join('|')])
  const isInspectorOnlySelf = useMemo(() => isInspectorOnlyRole(roleNames), [roleNames])
  useEffect(() => {
    setWarehouseKeyExpanded(false)
    setWarehouseTransferOpen(false)
  }, [period, selectedDate])

  useEffect(() => {
    if (!showWarehouseKeyCard) {
      setWarehouseKey(null)
      setWarehouseKeyExpanded(false)
      setWarehouseTransferOpen(false)
      return
    }
    if (!warehouseKeyExpanded) {
      setWarehouseTransferOpen(false)
      return
    }
    loadWarehouseKey()
    const nav: any = props.navigation as any
    const unsub = nav && typeof nav.addListener === 'function' ? nav.addListener('focus', loadWarehouseKey) : null
    return () => {
      try {
        if (typeof unsub === 'function') unsub()
      } catch {}
    }
  }, [loadWarehouseKey, props.navigation, showWarehouseKeyCard, warehouseKeyExpanded])

  useEffect(() => {
    if (!showWarehouseKeyCard || !warehouseKeyExpanded) return
    let cancelled = false
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || cancelled) return
      void loadWarehouseKey()
    })
    return () => {
      cancelled = true
      try {
        sub.remove()
      } catch {}
    }
  }, [loadWarehouseKey, showWarehouseKeyCard, warehouseKeyExpanded])

  useEffect(() => {
    if (!showWarehouseKeyCard || !warehouseKeyExpanded) return
    let cancelled = false
    const refreshForWarehouseNotice = () => {
      const notice = (getNoticesSnapshot().items || []).find((item) => {
        const data = (item as any)?.data || {}
        return String(data.kind || '').trim() === 'warehouse_key_updated'
          || String(data.entity || '').trim() === 'warehouse_key'
      })
      const noticeId = String((notice as any)?.data?.event_id || notice?.id || '').trim()
      if (!noticeId || warehouseNoticeSeenRef.current === noticeId) return
      warehouseNoticeSeenRef.current = noticeId
      if (!cancelled) void loadWarehouseKey()
    }
    initNoticesStore().then(refreshForWarehouseNotice).catch(() => null)
    const unsub = subscribeNotices(refreshForWarehouseNotice)
    return () => {
      cancelled = true
      try {
        unsub()
      } catch {}
    }
  }, [loadWarehouseKey, showWarehouseKeyCard, warehouseKeyExpanded])
  const selfDayEndTasks = useMemo(() => {
    if (period !== 'today') return []
    return renderTasks.filter((t) => {
      const st = String(t.status || '').trim().toLowerCase()
      if (st === 'cancelled' || st === 'canceled') return false
      if (roleNames.includes('cleaner_inspector')) return isCleaningExecutionTask(t) || isInspectionExecutionTask(t)
      if (roleNames.includes('cleaning_inspector')) return isInspectionExecutionTask(t)
      if (roleNames.includes('cleaner')) return isCleaningExecutionTask(t)
      return false
    })
  }, [period, renderTasks, roleNames.join('|')])
  const selfDayEndRoles = useMemo(() => {
    return normalizeDayEndRoles(
      selfDayEndTasks.map((task) => {
        return isInspectionExecutionTask(task) && !isCleaningExecutionTask(task) ? 'inspection' : 'cleaning'
      }),
    )
  }, [selfDayEndTasks])
  const dayEndOverviewDisplayUsers = useMemo(
    () => buildDayEndOverviewDisplayUsers(dayEndOverviewUsers),
    [dayEndOverviewUsers],
  )
  const dayEndViewerTarget = useMemo(() => {
    const currentUserId = String((user as any)?.id || '').trim()
    if ((isCleanerSelf || isInspectorSelf) && currentUserId) return { userId: currentUserId, userName: String((user as any)?.username || '').trim(), roles: selfDayEndRoles, roomCodes: [] as string[] }
    if (!canSeeDayEndOverview || !(canManagerMode && mode === 'manager')) return { userId: '', userName: '', roles: [] as DayEndTargetRole[], roomCodes: [] as string[] }
    if (dayEndOverviewUsers.length !== 1) return { userId: '', userName: '', roles: [] as DayEndTargetRole[], roomCodes: [] as string[] }
    const [entry] = dayEndOverviewUsers
    return { userId: entry.userId, userName: entry.userName, roles: entry.roles, roomCodes: entry.roomCodes }
  }, [canManagerMode, canSeeDayEndOverview, dayEndOverviewUsers, isCleanerSelf, isInspectorSelf, mode, selfDayEndRoles, user])
  const dayEndViewerRoles = useMemo(
    () => ((isCleanerSelf || isInspectorSelf) ? selfDayEndRoles : normalizeDayEndRoles(dayEndViewerTarget.roles || [])),
    [dayEndViewerTarget.roles, isCleanerSelf, isInspectorSelf, selfDayEndRoles],
  )
  const dayEndViewerInspectorOnly = dayEndViewerRoles.includes('inspection') && !dayEndViewerRoles.includes('cleaning')
  const dayEndViewerHasCleaning = dayEndViewerRoles.includes('cleaning')
  const dayEndViewerHasInspection = dayEndViewerRoles.includes('inspection')
  const dayEndTaskRoomCodes = useMemo(() => {
    if (canManagerMode && !isCleanerSelf && !isInspectorSelf) return (dayEndViewerTarget.roomCodes || []).slice().sort((a, b) => a.localeCompare(b, 'en'))
    return Array.from(
      new Set(
        selfDayEndTasks
          .map((t) => String(t.property?.code || '').trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, 'en'))
  }, [canManagerMode, dayEndViewerTarget.roomCodes, isCleanerSelf, isInspectorSelf, selfDayEndTasks])

  useEffect(() => {
    if (!token) return
    if (period !== 'today') return
    if (!(isCleanerSelf || isInspectorSelf ? selfDayEndTasks.length : dayEndViewerTarget.userId)) return
    if (!dayEndViewerTarget.userId) {
      setDayEndComplete(null)
      return
    }
    setDayEndComplete(null)
    let cancelled = false
    const load = async () => {
      try {
        const r = await listDayEndHandover(token, { date: dayEndDate, user_id: isCleanerSelf || isInspectorSelf ? undefined : dayEndViewerTarget.userId })
        if (cancelled) return
        const complete = !!(r as any)?.submitted_at
        setDayEndComplete(complete)
      } catch {
        if (cancelled) return
        setDayEndComplete(null)
      }
    }
    load()
    const nav: any = props.navigation as any
    const unsub = nav && typeof nav.addListener === 'function' ? nav.addListener('focus', load) : null
    return () => {
      cancelled = true
      try {
        if (typeof unsub === 'function') unsub()
      } catch {}
    }
  }, [canManagerMode, dayEndDate, dayEndOverviewRevision, dayEndViewerTarget.userId, isCleanerSelf, isInspectorOnlySelf, isInspectorSelf, period, props.navigation, selfDayEndTasks.length, token])
  useEffect(() => {
    if (!token || !canSeeDayEndOverview || !(canManagerMode && mode === 'manager')) {
      setDayEndOverviewUsers([])
      setDayEndOverviewLoading(false)
      return
    }
    if (staffProgressCollapsed) {
      setDayEndOverviewLoading(false)
      return
    }
    const cached = dayEndOverviewByDateRef.current[dayEndDate]
    if (cached) {
      setDayEndOverviewUsers(cached)
      setDayEndOverviewLoading(false)
      return
    }
    let cancelled = false
    ;(async () => {
      setDayEndOverviewUsers([])
      setDayEndOverviewLoading(true)
      try {
        const tasks = await listWorkTasks(token, { date_from: dayEndDate, date_to: dayEndDate, view: 'all' })
        const baseUsers = buildDayEndOverviewBaseUsers(tasks.filter((task) => isCleaningExecutionTask(task) || isInspectionExecutionTask(task)))
        if (cancelled) return
        if (!baseUsers.length) {
          dayEndOverviewByDateRef.current[dayEndDate] = []
          setDayEndOverviewUsers([])
          setDayEndOverviewLoading(false)
          return
        }
        setDayEndOverviewUsers(baseUsers)
        const rows = await Promise.all(baseUsers.map(async (entry) => {
          const r = await listDayEndHandover(token, { date: dayEndDate, user_id: entry.userId })
          const complete = !!(r as any)?.submitted_at
          return { ...entry, complete }
        }))
        if (!cancelled) {
          const overviewUsers = rows.sort(compareDayEndOverviewUsers)
          dayEndOverviewByDateRef.current[dayEndDate] = overviewUsers
          setDayEndOverviewUsers(overviewUsers)
          setDayEndOverviewLoading(false)
        }
      } catch {
        if (!cancelled) {
          setDayEndOverviewUsers([])
          setDayEndOverviewLoading(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [canManagerMode, canSeeDayEndOverview, dayEndDate, dayEndOverviewRevision, mode, staffProgressCollapsed, token])
  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase()
    // Manager search must stay within the currently selected day, even when the
    // user is browsing the week/month containers.
    const base = renderTasks
    const filtered = q
      ? base.filter((t) => taskManagerSearchText(t).includes(q))
      : base
    const list = filtered.slice()
    list.sort((a, b) => {
      const aStatus = String(a.status || '').trim().toLowerCase()
      const bStatus = String(b.status || '').trim().toLowerCase()
      const aDone = isDailyTaskKeyHandoverStage(a) || aStatus === 'done' || aStatus === 'completed'
      const bDone = isDailyTaskKeyHandoverStage(b) || bStatus === 'done' || bStatus === 'completed'
      if (aDone !== bDone) return aDone ? 1 : -1
      const ad = String(a.scheduled_date || (a as any).date || '')
      const bd = String(b.scheduled_date || (b as any).date || '')
      if (ad && bd && ad !== bd) return ad.localeCompare(bd)
      if (canManagerMode && mode === 'manager') {
        const managerGroupDelta = compareManagerTaskGrouping(a, b)
        if (managerGroupDelta) return managerGroupDelta
      }
      const sortDelta = taskSortIndexValue(a) - taskSortIndexValue(b)
      if (sortDelta) return sortDelta
      const aIsExecutionTask = isCleaningExecutionTask(a) || isInspectionExecutionTask(a) || isKeyHandoverExecutionTask(a)
      const bIsExecutionTask = isCleaningExecutionTask(b) || isInspectionExecutionTask(b) || isKeyHandoverExecutionTask(b)
      const aIsOfflineTask = String(a.task_kind || '').toLowerCase() === 'offline'
      const bIsOfflineTask = String(b.task_kind || '').toLowerCase() === 'offline'
      if (!(aIsExecutionTask && bIsExecutionTask) && !(aIsOfflineTask && bIsOfflineTask)) {
        const ur = urgencyRank(b.urgency) - urgencyRank(a.urgency)
        if (ur) return ur
      }
      return String(a.title || '').localeCompare(String(b.title || ''))
    })
    if (canManagerMode && mode === 'manager') {
      const keyOf = (t: WorkTaskItem) => {
        // Immutable records are separate business events and must never be
        // folded into a live cleaning/inspection projection for the same room.
        if (t.work_record_visible === true && t.work_record_read_only === true) return ''
        if (!isCleaningExecutionTask(t) && !isInspectionExecutionTask(t) && !isKeyHandoverExecutionTask(t)) return ''
        return dailyTaskCurrentIdentityKey(t)
      }
      const isDone = (t: WorkTaskItem) => {
        const s = String(t.status || '').trim().toLowerCase()
        return isDailyTaskKeyHandoverStage(t) || s === 'done' || s === 'completed'
      }
      const isCleaningKind = (t: WorkTaskItem) => isCleaningExecutionTask(t)
      const pick = (a: WorkTaskItem, b: WorkTaskItem) => {
        const aDone = isDone(a)
        const bDone = isDone(b)
        if (aDone !== bDone) return aDone ? b : a
        const aClean = isCleaningKind(a)
        const bClean = isCleaningKind(b)
        if (aClean !== bClean) return aClean ? a : b
        const aiRaw = (a as any).sort_index
        const biRaw = (b as any).sort_index
        const ai = aiRaw == null ? Number.POSITIVE_INFINITY : Number(aiRaw)
        const bi = biRaw == null ? Number.POSITIVE_INFINITY : Number(biRaw)
        if (Number.isFinite(ai) && Number.isFinite(bi) && ai !== bi) return ai < bi ? a : b
        return a
      }
      const order: string[] = []
      const chosen = new Map<string, WorkTaskItem>()
      const passthrough: WorkTaskItem[] = []
      for (const t of list) {
        const k = keyOf(t)
        if (!k) {
          passthrough.push(t)
          continue
        }
        if (!chosen.has(k)) order.push(k)
        const prev = chosen.get(k)
        chosen.set(k, prev ? pick(prev, t) : t)
      }
      const deduped = [...passthrough, ...order.map((k) => chosen.get(k)).filter(Boolean)] as WorkTaskItem[]
      return deduped
    }
    return list
  }, [renderTasks, search, canManagerMode, mode])
  const visibleTaskSections = useMemo(
    () => partitionDailyTasks(visibleTasks, selectedDate),
    [selectedDate, visibleTasks],
  )
  const displayTasks = useMemo(() => [
    ...visibleTaskSections.active,
    ...visibleTaskSections.overdue,
    ...visibleTaskSections.handover,
    ...visibleTaskSections.history,
  ], [visibleTaskSections])
  const taskSectionStarts = useMemo(() => {
    const starts = new Map<number, { label: string; count: number; tone: 'normal' | 'danger' | 'neutral' }>()
    let index = 0
    if (visibleTaskSections.active.length) {
      starts.set(index, { label: '活动', count: visibleTaskSections.active.length, tone: 'normal' })
      index += visibleTaskSections.active.length
    }
    if (visibleTaskSections.overdue.length) {
      starts.set(index, { label: '逾期', count: visibleTaskSections.overdue.length, tone: 'danger' })
      index += visibleTaskSections.overdue.length
    }
    if (visibleTaskSections.handover.length) {
      starts.set(index, { label: '已挂钥匙', count: visibleTaskSections.handover.length, tone: 'neutral' })
      index += visibleTaskSections.handover.length
    }
    if (visibleTaskSections.history.length) {
      starts.set(index, { label: '历史', count: visibleTaskSections.history.length, tone: 'neutral' })
      index += visibleTaskSections.history.length
    }
    return starts
  }, [visibleTaskSections])
  const showDayEndCard = period === 'today'
    && (isCleanerSelf || isInspectorSelf ? selfDayEndTasks.length > 0 : false)
    && !!dayEndViewerTarget.userId
  const dayEndInsertIndex = useMemo(() => {
    if (!showDayEndCard) return -1
    const eligibleIndexes = displayTasks
      .map((task, index) => ({ task, index }))
      .filter(({ task }) => {
        const cleaning = isCleaningExecutionTask(task)
        const inspection = isInspectionExecutionTask(task)
        if (!cleaning && !inspection) return isReorderableTask(task)
        if (canManagerMode && !isCleanerSelf && !isInspectorSelf) return cleaning
        if (roleNames.includes('cleaner_inspector')) return cleaning || inspection
        if (roleNames.includes('cleaning_inspector')) return inspection
        if (roleNames.includes('cleaner')) return cleaning
        return false
      })
    if (!eligibleIndexes.length) return -1
    const firstDone = eligibleIndexes.find(({ task }) => isDoneLikeStatus(String(task.status || ''), task))
    if (firstDone) return firstDone.index
    return eligibleIndexes[eligibleIndexes.length - 1].index + 1
  }, [canManagerMode, displayTasks, isCleanerSelf, isInspectorSelf, isReorderableTask, roleNames, showDayEndCard])

function showBanner(title: string, message: string) {
    setBanner({ title, message })
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current)
    bannerTimerRef.current = setTimeout(() => setBanner(null), 4000)
  }

  async function toggleGuestCheckedOut(task: WorkTaskItem, action?: WorkTaskAvailableAction) {
    if (!token || !user?.id) return
    const taskDate = String(task.scheduled_date || (task as any).date || '')
    if (isBeforeToday(taskDate)) return
    const checkedOutAt = String((task as any).checked_out_at || '').trim()
    const nextCheckedOutAt = checkedOutAt ? null : new Date().toISOString()
    try {
      const taskIds = checkoutTaskIdsFromTask(task, action)
      setCheckedOutPendingMap((prev) => ({ ...prev, [task.id]: true }))
      await patchWorkTaskItem(String(task.id), { checked_out_at: nextCheckedOutAt } as any)
      if (taskIds.length) {
        await markGuestCheckedOutByTasks(token, { task_ids: taskIds, action: checkedOutAt ? 'unset' : 'set' })
      } else {
        const orderId = String((task as any)?.order_id_checkout || (task as any)?.order_id || '').trim()
        if (!orderId) throw new Error('缺少订单ID')
        await markGuestCheckedOutByOrder(token, { order_id: orderId, action: checkedOutAt ? 'unset' : 'set' })
      }
      showBanner('已标记', checkedOutAt ? '已取消退房' : '已标记已退房')
    } catch (e: any) {
      await patchWorkTaskItem(String(task.id), { checked_out_at: checkedOutAt || null } as any)
      showBanner('失败', String(e?.message || '提交失败'))
    } finally {
      setCheckedOutPendingMap((prev) => {
        const next = { ...prev }
        delete next[task.id]
        return next
      })
    }
  }

  async function toggleGuestReadyNotification(task: WorkTaskItem, action: WorkTaskAvailableAction) {
    if (activeRole !== 'customer_service' || !token || !user?.id || guestReadyPendingMap[task.id]) return
    const target = guestReadyMutationTarget(task, action)
    if (!target) {
      showBanner('失败', '入住订单已变化，请刷新后重试')
      return
    }
    const mutationAction = action.id === 'revoke_guest_ready_notified'
      ? 'revoke'
      : action.id === 'register_guest_ready_outside_key'
        ? 'register_outside_key'
        : action.id === 'cancel_guest_ready_outside_key'
          ? 'cancel_outside_key'
          : 'mark'
    const operationId = guestReadyOperationId({ sourceType: target.sourceType, sourceId: target.sourceId, action: mutationAction, expectedVersion: target.expectedVersion })
    if (!operationId) {
      showBanner('失败', '入住订单已变化，请刷新后重试')
      return
    }
    setGuestReadyPendingMap((prev) => ({ ...prev, [task.id]: true }))
    try {
      const receipt = await changeGuestReadyNotification(token, {
        source_type: target.sourceType,
        ...(target.sourceType === 'cleaning_tasks' ? { task_id: target.sourceId } : { order_id: target.sourceId }),
        action: mutationAction,
        operation_id: operationId,
        expected_version: target.expectedVersion,
      })
      const patches = (getWorkTasksSnapshot().items || [])
        .filter((item) => workTaskMatchesGuestReadyTarget(item, target.sourceType, target.sourceId, target.expectedVersion))
        .map((item) => ({
          id: item.id,
          patch: {
            guest_ready_notification: receipt.guest_ready_notification,
            guest_ready_outside_key: receipt.guest_ready_outside_key,
            available_actions: mergeGuestReadyNotificationActions(item.available_actions, receipt.available_actions),
          } as Partial<WorkTaskItem>,
        }))
      if (patches.length) await patchWorkTaskItems(patches)
      showBanner('已保存', action.id === 'revoke_guest_ready_notified'
        ? '已撤销“已通知客人”记录'
        : action.id === 'register_guest_ready_outside_key'
          ? '已登记“钥匙外挂”'
          : action.id === 'cancel_guest_ready_outside_key'
            ? '已取消“钥匙外挂”'
            : '已记录“已通知客人”')
    } catch (error: any) {
      showBanner('失败', String(error?.message || '保存失败；当前状态未改变'))
    } finally {
      setGuestReadyPendingMap((prev) => {
        const next = { ...prev }
        delete next[task.id]
        return next
      })
    }
  }

  function handleTaskActionPress(task: WorkTaskItem, action: WorkTaskAvailableAction) {
    if (!action.enabled) return
    if (action.id === 'mark_guest_checkout') return void toggleGuestCheckedOut(task, action)
    if (action.id === 'record_guest_ready_notified'
      || action.id === 'revoke_guest_ready_notified'
      || action.id === 'register_guest_ready_outside_key'
      || action.id === 'cancel_guest_ready_outside_key') return void toggleGuestReadyNotification(task, action)
    const route = navigationForWorkTaskAction(task, action)
    if (route) props.navigation.navigate(route.screen as any, route.params as any)
  }

  const resetQuickCreateFocusSession = useCallback((options?: { clearLayouts?: boolean; resetScroll?: boolean }) => {
    quickCreateFocusSessionRef.current += 1
    quickCreateFocusedFieldRef.current = null
    quickCreateKeyboardTopRef.current = null
    quickCreateViewportWindowYRef.current = null
    quickCreateViewportHeightRef.current = quickCreateViewportLayoutHeightRef.current
    if (quickCreateRevealFrameRef.current !== null) {
      cancelAnimationFrame(quickCreateRevealFrameRef.current)
      quickCreateRevealFrameRef.current = null
    }
    if (options?.clearLayouts) quickCreateFieldLayoutsRef.current = {}
    if (options?.resetScroll) {
      quickCreateScrollOffsetRef.current = 0
      quickCreateScrollRef.current?.scrollTo({ y: 0, animated: false })
    }
  }, [])

  const revealQuickCreateFocusedField = useCallback((field: QuickCreateFocusField, session: number) => {
    if (!quickCreateOpen || quickCreateFocusSessionRef.current !== session || quickCreateFocusedFieldRef.current !== field) return
    const layout = quickCreateFieldLayoutsRef.current[field]
    if (!layout) return
    const target = quickCreateFocusedFieldScrollTarget({
      fieldTop: layout.y,
      fieldHeight: layout.height,
      viewportHeight: quickCreateViewportHeightRef.current,
      currentOffset: quickCreateScrollOffsetRef.current,
    })
    if (target === null) return
    quickCreateScrollOffsetRef.current = target
    quickCreateScrollRef.current?.scrollTo({ y: target, animated: true })
  }, [quickCreateOpen])

  const updateQuickCreateEffectiveViewportHeight = useCallback(() => {
    const layoutHeight = quickCreateViewportLayoutHeightRef.current
    if (!Number.isFinite(layoutHeight) || layoutHeight <= 0) {
      quickCreateViewportHeightRef.current = 0
      return
    }
    const viewportWindowY = quickCreateViewportWindowYRef.current
    const keyboardTop = quickCreateKeyboardTopRef.current
    const keyboardLimitedHeight = viewportWindowY !== null && keyboardTop !== null
      ? Math.max(0, keyboardTop - viewportWindowY)
      : layoutHeight
    quickCreateViewportHeightRef.current = Math.min(layoutHeight, keyboardLimitedHeight)
  }, [])

  const queueQuickCreateFocusedFieldReveal = useCallback((field: QuickCreateFocusField) => {
    quickCreateFocusedFieldRef.current = field
    const session = quickCreateFocusSessionRef.current
    if (quickCreateRevealFrameRef.current !== null) cancelAnimationFrame(quickCreateRevealFrameRef.current)
    quickCreateRevealFrameRef.current = requestAnimationFrame(() => {
      quickCreateRevealFrameRef.current = null
      revealQuickCreateFocusedField(field, session)
    })
  }, [revealQuickCreateFocusedField])

  const measureQuickCreateViewport = useCallback(() => {
    const session = quickCreateFocusSessionRef.current
    const scroll = quickCreateScrollRef.current
    const nativeScroll = scroll?.getNativeScrollRef()
    const finish = () => {
      if (!quickCreateOpen || quickCreateFocusSessionRef.current !== session) return
      updateQuickCreateEffectiveViewportHeight()
      const focused = quickCreateFocusedFieldRef.current
      if (focused) queueQuickCreateFocusedFieldReveal(focused)
    }
    if (!nativeScroll || typeof nativeScroll.measureInWindow !== 'function') {
      finish()
      return
    }
    nativeScroll.measureInWindow((_x, y, _width, height) => {
      if (!quickCreateOpen || quickCreateFocusSessionRef.current !== session) return
      if (Number.isFinite(y)) quickCreateViewportWindowYRef.current = y
      if ((!Number.isFinite(quickCreateViewportLayoutHeightRef.current) || quickCreateViewportLayoutHeightRef.current <= 0)
        && Number.isFinite(height) && height > 0) {
        quickCreateViewportLayoutHeightRef.current = height
      }
      finish()
    })
  }, [quickCreateOpen, queueQuickCreateFocusedFieldReveal, updateQuickCreateEffectiveViewportHeight])

  const handleQuickCreateFieldLayout = useCallback((field: QuickCreateFocusField, event: LayoutChangeEvent) => {
    const y = Number(event.nativeEvent.layout.y)
    const height = Number(event.nativeEvent.layout.height)
    if (!Number.isFinite(y) || !Number.isFinite(height) || height <= 0) return
    quickCreateFieldLayoutsRef.current[field] = { y, height }
    if (quickCreateFocusedFieldRef.current === field) queueQuickCreateFocusedFieldReveal(field)
  }, [queueQuickCreateFocusedFieldReveal])

  const handleQuickCreateViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const height = Number(event.nativeEvent.layout.height)
    if (!Number.isFinite(height) || height <= 0) return
    quickCreateViewportLayoutHeightRef.current = height
    measureQuickCreateViewport()
  }, [measureQuickCreateViewport])

  const handleQuickCreateScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    quickCreateScrollOffsetRef.current = Math.max(0, Number(event.nativeEvent.contentOffset.y) || 0)
  }, [])

  function quickCreateFocusHandlers(field: QuickCreateFocusField) {
    return {
      onFocus: () => queueQuickCreateFocusedFieldReveal(field),
      onBlur: () => {
        if (quickCreateFocusedFieldRef.current === field) quickCreateFocusedFieldRef.current = null
      },
    }
  }

  function handleQuickCreateMultilineSizeChange(field: QuickCreateFocusField) {
    if (quickCreateFocusedFieldRef.current === field) queueQuickCreateFocusedFieldReveal(field)
  }

  useEffect(() => {
    if (!quickCreateOpen) return undefined
    const updateKeyboardFrame = (event: KeyboardEvent) => {
      const screenY = Number(event.endCoordinates?.screenY)
      quickCreateKeyboardTopRef.current = Number.isFinite(screenY) ? screenY : null
      measureQuickCreateViewport()
    }
    const clearKeyboardFrame = () => {
      quickCreateKeyboardTopRef.current = null
      measureQuickCreateViewport()
    }
    const didShow = Keyboard.addListener('keyboardDidShow', updateKeyboardFrame)
    const didHide = Keyboard.addListener('keyboardDidHide', clearKeyboardFrame)
    const willChangeFrame = Platform.OS === 'ios' ? Keyboard.addListener('keyboardWillChangeFrame', updateKeyboardFrame) : null
    const didChangeFrame = Platform.OS === 'ios' ? Keyboard.addListener('keyboardDidChangeFrame', updateKeyboardFrame) : null
    return () => {
      didShow.remove()
      didHide.remove()
      willChangeFrame?.remove()
      didChangeFrame?.remove()
    }
  }, [measureQuickCreateViewport, quickCreateOpen])

  useEffect(() => () => {
    if (quickCreateRevealFrameRef.current !== null) cancelAnimationFrame(quickCreateRevealFrameRef.current)
  }, [])

  function openDayEndScreen(params?: { userId?: string; userName?: string; taskRoomCodes?: string[]; targetRoles?: DayEndTargetRole[]; focus?: 'key' | 'dirty' | 'consumable' | 'reject'; overviewMode?: boolean; overviewUsers?: DayEndOverviewUser[] }) {
    props.navigation.navigate('DayEndBackupKeys', {
      date: dayEndDate,
      ...(params?.focus ? { focus: params.focus } : {}),
      ...(params?.taskRoomCodes?.length ? { taskRoomCodes: params.taskRoomCodes } : {}),
      ...(params?.targetRoles?.length ? { targetRoles: params.targetRoles } : {}),
      ...(params?.userId ? { userId: params.userId } : {}),
      ...(params?.userName ? { userName: params.userName } : {}),
      ...(params?.overviewMode ? { overviewMode: true } : {}),
      ...(params?.overviewUsers?.length ? { overviewUsers: params.overviewUsers } : {}),
    })
  }

  function openQuickCreate(mode0: QuickCreateMode = 'checkin') {
    if (quickCreateBusy || quickCreateSubmitInFlightRef.current) return
    resetQuickCreateFocusSession({ clearLayouts: true, resetScroll: true })
    setQuickCreateMode(mode0)
    setQuickCreateDate(selectedDate)
    setQuickCreateTime(mode0 === 'checkout' ? '10am' : '3pm')
    setQuickCreateProperty('')
    setQuickCreateOldCode('')
    setQuickCreateNewCode('')
    setQuickCreateNights('')
    setQuickCreateGuestNote('')
    setQuickCreateLinkedCheckoutTaskId(null)
    setQuickCreateCheckinLinkDecision(null)
    setQuickCreateReplayConflict(false)
    setQuickCreateRequestId(createManualCleaningRequestId())
    setQuickCreateCheckoutCandidates([])
    setQuickCreateCandidateLoadState('idle')
    setQuickCreateCandidateError(null)
    setQuickCreateCandidateLoadedScope(null)
    setQuickCreateOfflineTitle('')
    setQuickCreateOfflineContent('')
    setQuickCreateOfflineTaskType('other')
    setQuickCreateAssigneeId(null)
    setQuickCreateAssigneeOpen(false)
    setQuickCreateOpen(true)
  }

  function closeQuickCreate() {
    resetQuickCreateFocusSession({ clearLayouts: true, resetScroll: true })
    Keyboard.dismiss()
    setQuickCreateAssigneeOpen(false)
    setQuickCreateOpen(false)
    setQuickCreateReplayConflict(false)
  }

  function resolveQuickCreateProperty(value: string) {
    const raw = String(value || '').trim()
    if (!raw) return null
    const upper = raw.toUpperCase()
    return quickCreatePropertyOptions.find((item) => String(item.code || '').trim().toUpperCase() === upper || String(item.id || '').trim().toUpperCase() === upper) || null
  }

  async function loadExistingTurnoverLink(params: Omit<ExistingTurnoverLinkDraft, 'candidates' | 'choice' | 'state' | 'error'>) {
    if (!token) return
    const requestId = ++existingTurnoverLinkRequestRef.current
    setExistingTurnoverLink({ ...params, candidates: [], choice: null, state: 'loading', error: null })
    try {
      const rows = params.sourceSide === 'checkout'
        ? await listManualCheckoutLinkCandidates(token, { property_id: params.propertyId, task_date: params.taskDate })
        : await listManualCheckinLinkCandidates(token, { property_id: params.propertyId, task_date: params.taskDate })
      const candidates = normalizeManualTurnoverLinkCandidates(rows)
      setExistingTurnoverLink((previous) => previous
        && requestId === existingTurnoverLinkRequestRef.current
        && previous.sourceTaskId === params.sourceTaskId
        && previous.sourceSide === params.sourceSide
        && previous.propertyId === params.propertyId
        && previous.taskDate === params.taskDate
        ? { ...previous, candidates, choice: candidates.length === 1 ? candidates[0].id : null, state: 'ready', error: null }
        : previous)
    } catch (error: any) {
      setExistingTurnoverLink((previous) => previous
        && requestId === existingTurnoverLinkRequestRef.current
        && previous.sourceTaskId === params.sourceTaskId
        && previous.sourceSide === params.sourceSide
        && previous.propertyId === params.propertyId
        && previous.taskDate === params.taskDate
        ? { ...previous, candidates: [], choice: null, state: 'error', error: String(error?.message || '关联候选读取失败') }
        : previous)
    }
  }

  async function submitExistingTurnoverLink() {
    if (!token || !existingTurnoverLink || existingTurnoverLink.state !== 'ready' || !existingTurnoverLink.choice || existingTurnoverLink.choice === 'independent') return
    const snapshot = existingTurnoverLink
    const selectedTaskId = String(snapshot.choice)
    const checkoutTaskId = snapshot.sourceSide === 'checkout' ? snapshot.sourceTaskId : selectedTaskId
    const checkinTaskId = snapshot.sourceSide === 'checkin' ? snapshot.sourceTaskId : selectedTaskId
    try {
      setExistingTurnoverLinkBusy(true)
      await linkManualCleaningTurnover(token, { checkout_task_id: checkoutTaskId, checkin_task_id: checkinTaskId })
      setExistingTurnoverLink(null)
      showBanner('已关联', '退房与入住已关联为同日周转。')
      await refreshTasksData({ silent: true, preserveError: true })
    } catch (error: any) {
      if (Number(error?.status || 0) === 409) await loadExistingTurnoverLink(snapshot)
      Alert.alert(t('common_error'), String(error?.message || '关联失败，请刷新后重试'))
    } finally {
      setExistingTurnoverLinkBusy(false)
    }
  }

  async function submitQuickCreate() {
    if (!token || !user?.id || quickCreateSubmitInFlightRef.current || quickCreateReplayConflict) return
    Keyboard.dismiss()
    quickCreateSubmitInFlightRef.current = true
    setQuickCreateBusy(true)
    const property = String(quickCreateProperty || '').trim()
    const date = String(quickCreateDate || '').trim()
    try {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        Alert.alert(t('common_error'), '日期格式应为 YYYY-MM-DD')
        return
      }
      if (quickCreateMode === 'offline') {
        const title = String(quickCreateOfflineTitle || '').trim()
        if (!title) {
          Alert.alert(t('common_error'), '请填写线下任务标题')
          return
        }
        const propertyOption = property ? resolveQuickCreateProperty(property) : null
        if (quickCreateOfflineTaskType === 'property' && !propertyOption) {
          Alert.alert(t('common_error'), '房源任务需要从房号提示中选择房号')
          return
        }
        if (property && !propertyOption) {
          Alert.alert(t('common_error'), '请从房号提示中选择房号')
          return
        }
        await createCleaningOfflineTask(token, {
          date,
          task_type: quickCreateOfflineTaskType,
          title,
          content: String(quickCreateOfflineContent || '').trim(),
          kind: 'manual',
          status: 'todo',
          property_id: propertyOption?.id || null,
          assignee_id: quickCreateAssigneeId,
        })
      } else {
        if (!property) {
          Alert.alert(t('common_error'), '请填写房号')
          return
        }
        const propertyOption = resolveQuickCreateProperty(property)
        if (!propertyOption) {
          Alert.alert(t('common_error'), '请从房号提示中选择房号')
          return
        }
        if (quickCreateMode === 'checkin') {
          if (!quickCreateCandidateScopeReady) {
            Alert.alert(t('common_error'), quickCreateCandidateLoadState === 'error'
              ? '退房关联候选加载失败，请先重试'
              : '正在核对可关联的退房任务，请稍候')
            return
          }
          if (!quickCreateCheckinLinkDecision) {
            Alert.alert(t('common_error'), '请选择关联的退房任务，或明确选择独立入住')
            return
          }
          if (quickCreateCheckinLinkDecision === 'link'
            && (!quickCreateLinkedCheckoutTaskId
              || !quickCreateVisibleCheckoutCandidates.some((candidate) => candidate.id === quickCreateLinkedCheckoutTaskId))) {
            Alert.alert(t('common_error'), '已选退房任务已失效，请刷新候选后重试')
            return
          }
        }
        if (quickCreateMode === 'checkout') {
          if (!quickCreateCheckoutCandidateScopeReady) {
            Alert.alert(t('common_error'), quickCreateCheckoutCandidateLoadState === 'error'
              ? '入住关联候选加载失败，请先重试'
              : '正在核对可关联的入住任务，请稍候')
            return
          }
          if (!quickCreateCheckoutLinkDecision) {
            Alert.alert(t('common_error'), '请选择关联的入住任务，或明确选择独立退房')
            return
          }
          if (quickCreateCheckoutLinkDecision === 'link'
            && (!quickCreateLinkedCheckinTaskId
              || !quickCreateVisibleCheckinCandidates.some((candidate) => candidate.id === quickCreateLinkedCheckinTaskId))) {
            Alert.alert(t('common_error'), '已选入住任务已失效，请刷新候选后重试')
            return
          }
        }
        const time = String(quickCreateTime || '').trim() || (quickCreateMode === 'checkout' ? '10am' : '3pm')
        const nightsRaw = Number(String(quickCreateNights || '').trim())
        const nights = Number.isFinite(nightsRaw) && nightsRaw >= 0 ? Math.trunc(nightsRaw) : null
        await createManualCleaningTask(token, {
          request_id: quickCreateRequestId,
          create_mode: quickCreateMode,
          task_date: date,
          property_id: propertyOption.id,
          status: 'pending',
          keys_required: 1,
          ...(quickCreateMode === 'checkout'
            ? { old_code: String(quickCreateOldCode || '').trim() || null }
            : { new_code: String(quickCreateNewCode || '').trim() || null }),
          checkout_time: quickCreateMode === 'checkout' ? time : null,
          checkin_time: quickCreateMode === 'checkin' ? time : null,
          nights_override: quickCreateMode === 'checkin' ? nights : null,
          guest_special_request: String(quickCreateGuestNote || '').trim() || null,
          ...(quickCreateMode === 'checkin'
            ? {
              linked_checkout_task_id: quickCreateCheckinLinkDecision === 'link' ? quickCreateLinkedCheckoutTaskId : null,
              checkin_link_decision: quickCreateCheckinLinkDecision,
            }
            : {
              linked_checkin_task_id: quickCreateCheckoutLinkDecision === 'link' ? quickCreateLinkedCheckinTaskId : null,
              checkout_link_decision: quickCreateCheckoutLinkDecision,
            }),
        })
      }
      resetQuickCreateFocusSession({ clearLayouts: true, resetScroll: true })
      setQuickCreateOpen(false)
      showBanner('已新增', quickCreateMode === 'offline' ? '线下任务已新增。' : '清洁任务已按你确认的关系新增。')
      try {
        await refreshTasksData({ silent: true, preserveError: true })
      } catch {
        // Creation already succeeded. The list refresh reports its own error
        // state and must not turn a successful create into “新增失败”.
      }
    } catch (e: any) {
      const errorCode = String(e?.code || '')
      if (quickCreateMode === 'checkin'
        && ['manual_checkin_checkout_link_conflict', 'manual_checkin_checkout_link_decision_required'].includes(errorCode)) {
        setQuickCreateRequestId(createManualCleaningRequestId())
        setQuickCreateCandidateLoadState('loading')
        setQuickCreateCandidateLoadedScope(null)
        setQuickCreateCheckinLinkDecision(null)
        setQuickCreateLinkedCheckoutTaskId(null)
        setQuickCreateCheckoutCandidates([])
        setQuickCreateCandidateRefreshNonce((value) => value + 1)
      }
      if (quickCreateMode === 'checkout'
        && ['manual_checkout_checkin_link_conflict', 'manual_checkout_checkin_link_decision_required'].includes(errorCode)) {
        setQuickCreateRequestId(createManualCleaningRequestId())
        setQuickCreateCheckoutCandidateLoadState('loading')
        setQuickCreateCheckoutCandidateLoadedScope(null)
        setQuickCreateCheckoutLinkDecision(null)
        setQuickCreateLinkedCheckinTaskId(null)
        setQuickCreateCheckinCandidates([])
        setQuickCreateCheckoutCandidateRefreshNonce((value) => value + 1)
      }
      if (['manual_cleaning_create_replay_conflict', 'manual_cleaning_create_replay_inactive'].includes(errorCode)) {
        // The original request may already have committed and only its response
        // was lost. Keep the exact request id and freeze resubmission; replacing
        // it here would turn a safe replay conflict into a duplicate create.
        setQuickCreateReplayConflict(true)
        try {
          await refreshTasksData({ silent: true, preserveError: true })
        } catch {}
      }
      Alert.alert(t('common_error'), String(e?.message || '新增失败'))
    } finally {
      quickCreateSubmitInFlightRef.current = false
      setQuickCreateBusy(false)
    }
  }

  useEffect(() => {
    if (!quickCreateOpen || !token) return
    let cancelled = false
    ;(async () => {
      const [propertyRows, userRows] = await Promise.all([
        listCleaningAppPropertyCodes(token).catch(() => []),
        listUsers(token).catch(() => []),
      ])
      if (cancelled) return
      setQuickCreatePropertyOptions(propertyRows)
      const users = (Array.isArray(userRows) ? userRows : [])
        .map((item) => ({
          id: String(item?.id || '').trim(),
          username: item?.username == null ? null : String(item.username),
          display_name: item?.display_name == null ? null : String(item.display_name),
        }))
        .filter((item) => !!item.id)
        .sort((a, b) => quickCreateUserName(a).localeCompare(quickCreateUserName(b), 'en'))
      setQuickCreateUsers(users)
    })()
    return () => {
      cancelled = true
    }
  }, [quickCreateOpen, token])

  function isTaskOwnedByCurrentUser(task: WorkTaskItem) {
    const uid = String((user as any)?.id || '').trim()
    if (!uid) return false
    const kind = String(task.task_kind || '').trim().toLowerCase()
    const assigneeId = String(task.assignee_id || '').trim()
    const cleanerId = String((task as any)?.cleaner_id || '').trim()
    const inspectorId = String((task as any)?.inspector_id || '').trim()
    if (isKeyHandoverExecutionTask(task)) return assigneeId === uid
    if (kind === 'inspection') return assigneeId === uid || inspectorId === uid
    if (kind === 'cleaning') return assigneeId === uid || cleanerId === uid
    return assigneeId === uid
  }

  useEffect(() => {
    if (!allowDerivedTaskNotices) return
    if (!taskNoticeArmed) return
    const isInspector = roleNames.includes('cleaning_inspector') || roleNames.includes('cleaner_inspector')
    if (!isInspector) return
    if (period !== 'today') return
    let cancelled = false
    ;(async () => {
      await initNoticesStore().catch(() => null)
      const existing = new Set(getNoticesSnapshot().items.map(n => n.id))
      const toInspect = renderTasks.filter(t => isInspectionExecutionTask(t) && isTaskOwnedByCurrentUser(t) && String(t.status || '').toLowerCase() === 'to_inspect')
      const fresh = toInspect.filter(t => !notifiedInspectionsRef.current[t.id] && !existing.has(`insp:to_inspect:${t.id}`))
      if (!fresh.length || cancelled) return
      for (const t of fresh) notifiedInspectionsRef.current[t.id] = true
      const first = fresh[0]
      const code = String(first.property?.code || first.title || '').trim()
      const msg = fresh.length > 1 ? `${code} 等 ${fresh.length} 个待检查` : `${code} 待检查`
      showBanner('房源清洁完毕', msg)
      for (const t of fresh) {
        const code2 = String(t.property?.code || t.title || '').trim()
        const addr2 = String(t.property?.address || '').trim()
        const body = [code2 ? `房源：${code2}` : '', addr2 ? `地址：${addr2}` : '', '状态：待检查'].filter(Boolean).join('\n')
        await prependNotice({
          id: `insp:to_inspect:${t.id}`,
          type: 'update',
          title: code2 ? `房源清洁完毕：${code2}` : '房源清洁完毕',
          summary: '待检查',
          content: body || '状态：待检查',
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [allowDerivedTaskNotices, taskNoticeArmed, period, renderTasks, user?.role])

  useEffect(() => {
    if (!allowDerivedTaskNotices) return
    if (!taskNoticeArmed) return
    const role = String(user?.role || '')
    const isInspector = role === 'cleaning_inspector' || role === 'cleaner_inspector'
    if (!isInspector) return
    if (period !== 'today') return
    const keysUploaded = renderTasks.filter(
      t =>
        isInspectionExecutionTask(t) &&
        isTaskOwnedByCurrentUser(t) &&
        String(t.status || '').toLowerCase() === 'in_progress' &&
        !!String((t as any).key_photo_url || '').trim(),
    )
    let cancelled = false
    ;(async () => {
      await initNoticesStore().catch(() => null)
      const existing = new Set(getNoticesSnapshot().items.map(n => n.id))
      const fresh = keysUploaded.filter(t => !notifiedInspectionsRef.current[`key:${t.id}`] && !existing.has(`insp:key_uploaded:${t.id}`))
      if (!fresh.length || cancelled) return
      for (const t of fresh) notifiedInspectionsRef.current[`key:${t.id}`] = true
      const first = fresh[0]
      const code = String(first.property?.code || first.title || '').trim()
      const msg = fresh.length > 1 ? `${code} 等 ${fresh.length} 个已上传钥匙` : `${code} 已上传钥匙`
      showBanner('钥匙已上传', msg)
      for (const t of fresh) {
        const code2 = String(t.property?.code || t.title || '').trim()
        const addr2 = String(t.property?.address || '').trim()
        const photo = String((t as any).key_photo_url || '').trim()
        const body = [code2 ? `房源：${code2}` : '', addr2 ? `地址：${addr2}` : '', '事件：钥匙已上传', photo ? `照片：${photo}` : ''].filter(Boolean).join('\n')
        await prependNotice({
          id: `insp:key_uploaded:${t.id}`,
          type: 'key',
          title: code2 ? `钥匙已上传：${code2}` : '钥匙已上传',
          summary: '钥匙照片已更新',
          content: body || '事件：钥匙已上传',
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [allowDerivedTaskNotices, taskNoticeArmed, period, renderTasks, user?.role])

  useEffect(() => {
    if (!allowDerivedTaskNotices) return
    if (!taskNoticeArmed) return
    const role = String(user?.role || '')
    if (role !== 'cleaner' && role !== 'cleaner_inspector') return
    if (period !== 'today') return
    const checkedOut = renderTasks.filter(
      t => {
        if (!isCleaningExecutionTask(t)) return false
        if (!isTaskOwnedByCurrentUser(t)) return false
        const raw = String((t as any).checked_out_at || '').trim()
        if (!raw) return false
        const ms = Date.parse(raw)
        if (!Number.isFinite(ms)) return false
        return Date.now() - ms < 6 * 60 * 60 * 1000
      },
    )
    let cancelled = false
    ;(async () => {
      await initNoticesStore().catch(() => null)
      const existing = new Set(getNoticesSnapshot().items.map(n => n.id))
      const fresh = checkedOut.filter(t => !notifiedInspectionsRef.current[`co:${t.id}`] && !existing.has(`clean:checked_out:${t.id}`))
      if (!fresh.length || cancelled) return
      for (const t of fresh) notifiedInspectionsRef.current[`co:${t.id}`] = true
      const first = fresh[0]
      const code = String(first.property?.code || first.title || '').trim()
      const msg = fresh.length > 1 ? `${code} 等 ${fresh.length} 个已退房` : `${code} 已退房`
      showBanner('客人已退房', msg)
      for (const t of fresh) {
        const code2 = String(t.property?.code || t.title || '').trim()
        const addr2 = String(t.property?.address || '').trim()
        const at = String((t as any).checked_out_at || '').trim()
        const body = [code2 ? `房源：${code2}` : '', addr2 ? `地址：${addr2}` : '', at ? `退房时间：${at}` : '', '事件：客人已退房'].filter(Boolean).join('\n')
        await prependNotice({
          id: `clean:checked_out:${t.id}`,
          type: 'update',
          title: code2 ? `客人已退房：${code2}` : '客人已退房',
          summary: '已标记退房',
          content: body || '事件：客人已退房',
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [allowDerivedTaskNotices, taskNoticeArmed, period, renderTasks, roleNames.join('|')])

  useEffect(() => {
    if (!allowDerivedTaskNotices) return
    if (!taskNoticeArmed) return
    if (!(canManagerMode && mode === 'manager')) return
    if (period !== 'today') return
    const hung = renderTasks.filter(t => isInspectionExecutionTask(t) && isDailyTaskKeyHandoverStage(t))
    let cancelled = false
    ;(async () => {
      await initNoticesStore().catch(() => null)
      const existing = new Set(getNoticesSnapshot().items.map(n => n.id))
      const fresh = hung.filter(t => !notifiedInspectionsRef.current[`hung:${t.id}`] && !existing.has(`insp:keys_hung:${t.id}`))
      if (!fresh.length || cancelled) return
      for (const t of fresh) notifiedInspectionsRef.current[`hung:${t.id}`] = true
      const first = fresh[0]
      const code = String(first.property?.code || first.title || '').trim()
      const title = code ? `${code} · 房间已挂钥匙` : '房间已挂钥匙'
      const msg = fresh.length > 1 ? `${code} 等 ${fresh.length} 个房间已挂钥匙` : '挂钥匙视频已上传，房间钥匙已挂好'
      showBanner(title, msg)
      for (const t of fresh) {
        const code2 = String(t.property?.code || t.title || '').trim()
        const addr2 = String(t.property?.address || '').trim()
        const body = [code2 ? `房源：${code2}` : '', addr2 ? `地址：${addr2}` : '', '状态：已挂钥匙'].filter(Boolean).join('\n')
        await prependNotice({
          id: `insp:keys_hung:${t.id}`,
          type: 'key',
          title: code2 ? `${code2} · 房间已挂钥匙` : '房间已挂钥匙',
          summary: '挂钥匙视频已上传，房间钥匙已挂好',
          content: body || '状态：已挂钥匙',
          data: { kind: 'keys_hung', property_code: code2 || undefined, task_id: t.id },
        })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [allowDerivedTaskNotices, taskNoticeArmed, period, renderTasks, canManagerMode, mode])

  async function onSaveOrder() {
    if (!token || !user?.id) return
    if (savingOrderRef.current) return
    savingOrderRef.current = true
    try {
      setSavingOrder(true)
      const reorderable = renderTasks.filter(isReorderableTask)
      const n = reorderable.length
      if (!n) {
        setReorderMode(false)
        return
      }
      if (orderList.length !== n) throw new Error(`请按顺序点选全部任务（已选 ${orderList.length}/${n}）`)
      const mapById = new Map<string, WorkTaskItem>()
      for (const t of reorderable) mapById.set(t.id, t)
      const marks: { task: WorkTaskItem; mark: number }[] = []
      for (let i = 0; i < orderList.length; i++) {
        const id = String(orderList[i] || '').trim()
        const task = mapById.get(id)
        if (!task) throw new Error('排序选择包含无效任务')
        marks.push({ task, mark: i + 1 })
      }
      const reorderItems: { kind: 'work' | 'cleaner' | 'inspector' | 'executor'; ids: string[]; sort_index: number }[] = []
      const localPatches: { id: string; patch: Partial<WorkTaskItem> }[] = []
      for (const { task, mark } of marks) {
        if (!isReorderableTask(task)) continue
        if (isPasswordOnlyInspectionTask(task)) {
          const ids = executionTaskIdsForRole(task)
          if (ids.length) reorderItems.push({ kind: 'executor', ids, sort_index: mark })
          localPatches.push({ id: String(task.id), patch: { sort_index: mark, sort_index_inspector: mark } as Partial<WorkTaskItem> })
          continue
        }
        const cleaning = isCleaningExecutionTask(task)
        const inspection = isInspectionExecutionTask(task)
        if (!cleaning && !inspection) {
          reorderItems.push({ kind: 'work', ids: [String(task.id)], sort_index: mark })
          localPatches.push({ id: String(task.id), patch: { sort_index: mark } as Partial<WorkTaskItem> })
          continue
        }
        if (cleaning) {
          const ids = executionTaskIdsForRole(task, 'cleaning')
          if (ids.length) reorderItems.push({ kind: 'cleaner', ids, sort_index: mark })
          localPatches.push({ id: String(task.id), patch: { sort_index: mark, sort_index_cleaner: mark } as Partial<WorkTaskItem> })
        }
        if (inspection) {
          const ids = executionTaskIdsForRole(task, 'inspection')
          if (ids.length) reorderItems.push({ kind: 'inspector', ids, sort_index: mark })
          localPatches.push({ id: String(task.id), patch: { sort_index: mark, sort_index_inspector: mark } as Partial<WorkTaskItem> })
        }
      }
      await reorderMixedWorkTasks(token, { date: selectedDate, items: reorderItems })
      await patchWorkTaskItems(localPatches)
      setReorderMode(false)
      showBanner('已保存', '顺序已保存')
      void requestWorkTasksRefresh({
        token,
        userId: user.id,
        date_from: range.date_from,
        date_to: range.date_to,
        view: canManagerMode && mode === 'manager' ? view : 'mine',
        projectionKey: currentTaskProjectionKey,
        isCurrent: () => taskScreenMountedRef.current
          && currentTaskDisplayScopeRef.current === currentTaskDisplayScope,
        mode: 'force',
        reason: 'mixed_reorder_saved',
      }).catch(() => null)
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '保存失败'))
    } finally {
      savingOrderRef.current = false
      setSavingOrder(false)
    }
  }

  const sectionTitle = useMemo(() => {
    if (period === 'today') return t('tasks_section_today')
    if (locale === 'en') {
      const d = parseYmd(selectedDate)
      return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} Tasks`
    }
    const d = parseYmd(selectedDate)
    return `${d.getMonth() + 1}月${d.getDate()}日 任务`
  }, [locale, period, selectedDate, t])
  const warehouseKeyRow = warehouseKey?.key || null
  const warehouseKeyEvents = warehouseKey?.events || []
  const warehouseKeyCandidates = useMemo(() => {
    return (warehouseKey?.candidates || [])
      .filter((item) => String(item.id || '').trim() && String(item.id || '').trim() !== currentUserId)
      .slice(0, 20)
  }, [currentUserId, warehouseKey])
  const warehouseHolderName = String(warehouseKeyRow?.holder_name || '').trim()
  const warehouseHolderId = String(warehouseKeyRow?.holder_user_id || '').trim()
  const warehouseHolderPhone = String((warehouseKeyRow as any)?.holder_phone_au || '').trim()
  const warehouseIsHeldByMe = !!currentUserId && !!warehouseHolderId && warehouseHolderId === currentUserId
  const warehouseStatus = warehouseKeyStatusText(String(warehouseKeyRow?.status || 'available'))
  const warehouseLatest = warehouseKeyEvents[0] || null
  const warehouseLatestText = formatWarehouseKeyLatestEvent(warehouseLatest)
  const quickCreatePropertyMatches = useMemo(() => {
    const q = String(quickCreateProperty || '').trim().toLowerCase()
    if (!q) return []
    const rows = quickCreatePropertyOptions.filter((item) => {
      return String(item.code || '').toLowerCase().includes(q) || String(item.id || '').toLowerCase().includes(q)
    })
    return rows.slice(0, 20)
  }, [quickCreateProperty, quickCreatePropertyOptions])
  const quickCreateAssignee = useMemo(
    () => quickCreateUsers.find((item) => item.id === quickCreateAssigneeId) || null,
    [quickCreateAssigneeId, quickCreateUsers],
  )

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.hello}>
          {t('tasks_greeting')} <Text style={styles.helloName}>{greetingName}</Text>
        </Text>
        <View style={styles.avatar}>
          {avatarUrl ? (
            <Image source={{ uri: avatarUrl }} style={styles.avatarImg} />
          ) : (
            <View style={styles.avatarFallback}>
              <Text style={styles.avatarFallbackText}>{headerInitials}</Text>
            </View>
          )}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void refreshTasksData()
              if (showWarehouseKeyCard) void loadWarehouseKey()
            }}
            tintColor="#2563EB"
            colors={['#2563EB']}
          />
        }
      >
        {banner ? (
          <Pressable onPress={() => setBanner(null)} style={({ pressed }) => [styles.banner, pressed ? styles.segmentPressed : null]}>
            <View style={styles.bannerTextWrap}>
              <Text style={styles.bannerTitle} numberOfLines={1}>
                {banner.title}
              </Text>
              <Text style={styles.bannerMsg} numberOfLines={2}>
                {banner.message}
              </Text>
            </View>
            <Ionicons name="close" size={moderateScale(16)} color="#6B7280" />
          </Pressable>
        ) : null}
        <View style={styles.segmentWrap}>
          <View style={[styles.segment, prefersWrappedSegments ? styles.segmentWrapResponsive : null]}>
            <Pressable
              onPress={() => {
                setPeriod('today')
                setSelectedDate(taskBusinessDateKey())
              }}
              style={({ pressed }) => [styles.segmentItem, prefersWrappedSegments ? styles.segmentItemResponsive : null, period === 'today' ? styles.segmentItemActive : null, pressed ? styles.segmentPressed : null]}
            >
              <Text style={[styles.segmentText, period === 'today' ? styles.segmentTextActive : null]}>{t('tasks_period_today')}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setPeriod('week')
                setSelectedDate(taskBusinessDateKey())
              }}
              style={({ pressed }) => [styles.segmentItem, prefersWrappedSegments ? styles.segmentItemResponsive : null, period === 'week' ? styles.segmentItemActive : null, pressed ? styles.segmentPressed : null]}
            >
              <Text style={[styles.segmentText, period === 'week' ? styles.segmentTextActive : null]}>{t('tasks_period_week')}</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setPeriod('month')
                setSelectedDate(taskBusinessDateKey())
              }}
              style={({ pressed }) => [styles.segmentItem, prefersWrappedSegments ? styles.segmentItemResponsive : null, period === 'month' ? styles.segmentItemActive : null, pressed ? styles.segmentPressed : null]}
            >
              <Text style={[styles.segmentText, period === 'month' ? styles.segmentTextActive : null]}>{t('tasks_period_month')}</Text>
            </Pressable>
          </View>
        </View>

        {period === 'month' ? (
          <View style={styles.monthWrap}>
            <View style={styles.monthNavRow}>
              <Pressable onPress={gotoPrevMonth} style={({ pressed }) => [styles.monthNavBtn, pressed ? styles.segmentPressed : null]}>
                <Ionicons name="chevron-back" size={moderateScale(18)} color="#111827" />
                <Text style={styles.monthNavBtnText}>上个月</Text>
              </Pressable>
              <Text style={styles.monthTitle}>{monthTitle}</Text>
              <Pressable onPress={gotoNextMonth} style={({ pressed }) => [styles.monthNavBtn, pressed ? styles.segmentPressed : null]}>
                <Text style={styles.monthNavBtnText}>下个月</Text>
                <Ionicons name="chevron-forward" size={moderateScale(18)} color="#111827" />
              </Pressable>
            </View>
            <View style={styles.monthHeader}>
              {monthGrid.header.map(h => (
                <Text key={h} style={styles.monthHeaderText}>
                  {h}
                </Text>
              ))}
            </View>
            <View style={styles.monthGrid}>
              {monthGrid.cells.map(c => (
                <Pressable key={c.key} onPress={() => setSelectedDate(c.key)} style={({ pressed }) => [styles.monthCell, pressed ? styles.segmentPressed : null]}>
                  <View style={[styles.monthCellInner, !c.inMonth ? styles.monthCellOut : null, c.isSelected ? styles.monthCellSelected : null]}>
                    <Text style={[styles.monthDay, !c.inMonth ? styles.monthDayOut : null, c.isSelected ? styles.monthDaySelected : null]}>{c.day}</Text>
                    <View
                      style={[
                        styles.monthDot,
                        c.isSelected ? styles.monthDotSelected : null,
                        !c.isSelected && c.hasTask ? (c.inMonth ? styles.monthDotOn : styles.monthDotOut) : styles.monthDotHidden,
                      ]}
                    />
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          period === 'week' ? (
            <ScrollView
              ref={weekPagerRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={onWeekPagerMomentumEnd}
              contentOffset={{ x: weekPagerWidth * weekPagerCenterIndex, y: 0 }}
              style={styles.weekPager}
            >
              {weekPagerPages.map((p) => (
                <View key={p.key} style={[styles.weekPage, { width: weekPagerWidth }]}>
                  {p.days.map((d) => (
                    <Pressable
                      key={d.key}
                      onPress={() => setSelectedDate(d.key)}
                      style={({ pressed }) => [styles.weekCard, styles.weekCardFlex, pressed ? styles.segmentPressed : null]}
                    >
                      <View style={[styles.weekCardInner, d.isSelected ? styles.dateCardSelected : null]}>
                        <Text style={[styles.dateDow, d.isSelected ? styles.dateDowSelected : null]}>{d.dow}</Text>
                        <Text style={[styles.dateDay, d.isSelected ? styles.dateDaySelected : null]}>{d.day}</Text>
                        <View style={[styles.dateDot, d.isSelected ? styles.dateDotSelected : d.hasTask ? styles.dateDotOn : styles.dateDotHidden]} />
                      </View>
                    </Pressable>
                  ))}
                </View>
              ))}
            </ScrollView>
          ) : (
            <ScrollView ref={weekRowRef} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.weekRow}>
              {weekDays.map(d => (
                <Pressable key={d.key} onPress={() => setSelectedDate(d.key)} style={({ pressed }) => [styles.weekCard, pressed ? styles.segmentPressed : null]}>
                  <View style={[styles.weekCardInner, d.isSelected ? styles.dateCardSelected : null]}>
                    <Text style={[styles.dateDow, d.isSelected ? styles.dateDowSelected : null]}>{d.dow}</Text>
                    <Text style={[styles.dateDay, d.isSelected ? styles.dateDaySelected : null]}>{d.day}</Text>
                    <View style={[styles.dateDot, d.isSelected ? styles.dateDotSelected : d.hasTask ? styles.dateDotOn : styles.dateDotHidden]} />
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          )
        )}

        {canSwitchMode ? (
          <View style={[styles.segmentWrap, { marginTop: 10 }]}>
            <View style={[styles.segment, prefersWrappedSegments ? styles.segmentWrapResponsive : null]}>
              <Pressable
                onPress={() => {
                  setMode('cleaning')
                  setView('mine')
                }}
                style={({ pressed }) => [styles.segmentItem, prefersWrappedSegments ? styles.segmentItemResponsive : null, mode === 'cleaning' ? styles.segmentItemActive : null, pressed ? styles.segmentPressed : null]}
              >
                <Text style={[styles.segmentText, mode === 'cleaning' ? styles.segmentTextActive : null]}>清洁</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMode('manager')
                  setView('all')
                }}
                style={({ pressed }) => [styles.segmentItem, prefersWrappedSegments ? styles.segmentItemResponsive : null, mode === 'manager' ? styles.segmentItemActive : null, pressed ? styles.segmentPressed : null]}
              >
                <Text style={[styles.segmentText, mode === 'manager' ? styles.segmentTextActive : null]}>管理</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {canSeeDayEndOverview && canManagerMode && mode === 'manager' ? (
          <View style={styles.staffProgressCard}>
            <Pressable
              accessibilityLabel="staff-progress-toggle"
              onPress={() => setStaffProgressCollapsed((prev) => !prev)}
              style={({ pressed }) => [styles.staffProgressHeader, pressed ? styles.segmentPressed : null]}
            >
              <View style={styles.staffProgressHeaderMain}>
                <Text style={styles.staffProgressTitle}>{staffProgressTitle}</Text>
                <Text style={styles.staffProgressHint}>查看清洁与检查进度</Text>
              </View>
              <Ionicons
                name={staffProgressCollapsed ? 'chevron-down' : 'chevron-up'}
                size={moderateScale(18)}
                color="#6B7280"
              />
            </Pressable>
            {!staffProgressCollapsed ? (
              <>
                <View style={styles.staffProgressList}>
                  {dayEndOverviewLoading && !dayEndOverviewUsers.length ? (
                    <Text style={styles.staffProgressEmpty}>正在加载 {dayEndDate} 的人员工作情况...</Text>
                  ) : null}
                  {!dayEndOverviewLoading && !dayEndOverviewDisplayUsers.length ? (
                    <Text style={styles.staffProgressEmpty}>{dayEndDate} 暂无清洁或检查任务。</Text>
                  ) : null}
                  {dayEndOverviewDisplayUsers.map((entry) => {
                    const cleaningLine = entry.displayRole === 'cleaning' ? formatDayEndRoleStats('清洁', entry.stats?.cleaning) : ''
                    const inspectionLine = entry.displayRole === 'inspection' ? formatDayEndRoleStats('检查', entry.stats?.inspection) : ''
                    return (
                      <Pressable
                        key={`${entry.displayRole}:${entry.userId}`}
                        onPress={() => openDayEndScreen({ userId: entry.userId, userName: entry.userName, taskRoomCodes: entry.roomCodes, targetRoles: [entry.displayRole] })}
                        style={({ pressed }) => [styles.staffProgressItem, pressed ? styles.segmentPressed : null]}
                      >
                        <View style={styles.staffProgressMain}>
                          <View style={styles.staffProgressNameRow}>
                            <Text style={styles.staffProgressName}>{entry.userName || entry.userId}</Text>
                            <Text style={styles.staffProgressMeta}>
                              {entry.displayRole === 'inspection' ? '检查人员' : '清洁人员'}
                            </Text>
                          </View>
                          {cleaningLine ? <Text style={styles.staffProgressLine}>{cleaningLine}</Text> : null}
                          {inspectionLine ? <Text style={styles.staffProgressLine}>{inspectionLine}</Text> : null}
                        </View>
                        <View style={[styles.staffProgressStatusPill, entry.complete == null ? styles.staffProgressStatusGray : (entry.complete ? styles.staffProgressStatusGreen : styles.staffProgressStatusAmber)]}>
                          <Text style={[styles.staffProgressStatusText, entry.complete == null ? styles.staffProgressStatusTextGray : (entry.complete ? styles.staffProgressStatusTextGreen : styles.staffProgressStatusTextAmber)]}>
                            {entry.complete == null ? '待同步' : (entry.complete ? '已交接' : '未交接')}
                          </Text>
                        </View>
                      </Pressable>
                    )
                  })}
                </View>
              </>
            ) : null}
          </View>
        ) : null}

        {canManagerMode && mode === 'manager' ? (
          <View style={styles.searchWrap}>
            <Ionicons name="search-outline" size={moderateScale(16)} color="#9CA3AF" />
            <TextInput
              value={search}
              onChangeText={setSearch}
              style={styles.searchInput}
              placeholder={period === 'today' ? '搜索今日任务（房号/地址/清洁/检查）' : period === 'week' ? '搜索本周当前日期任务（房号/地址/清洁/检查）' : '搜索本月当前日期任务（房号/地址/清洁/检查）'}
              placeholderTextColor="#9CA3AF"
            />
            {search.trim() ? (
              <Pressable onPress={() => setSearch('')} style={({ pressed }) => [styles.searchClear, pressed ? styles.segmentPressed : null]}>
                <Ionicons name="close-circle" size={moderateScale(18)} color="#9CA3AF" />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{sectionTitle}</Text>
          <View style={styles.sectionRight}>
            {status === 'signedIn' && !!token && !!user?.id && roleNames.includes('maintenance_staff') && mode !== 'manager' ? (
              <WorkerDeepCleanIntakeCard key={String(user.id)} token={token} ownerId={String(user.id)}
                onSubmitted={() => { void refreshTasksData({ silent: true, preserveError: true, mode: 'force', reason: 'worker_intake_submitted' }).catch(() => undefined) }} />
            ) : null}
            {canManagerMode && mode === 'manager' ? (
              <Pressable
                testID="quick-create-open"
                disabled={quickCreateBusy}
                onPress={() => openQuickCreate('checkin')}
                style={({ pressed }) => [styles.addTaskBtn, pressed ? styles.segmentPressed : null, quickCreateBusy ? styles.actionBtnDisabled : null]}
              >
                <Ionicons name="add" size={moderateScale(15)} color="#FFFFFF" />
                <Text style={styles.addTaskBtnText}>新增</Text>
              </Pressable>
            ) : null}
            {canManagerMode && mode === 'manager' ? (
              <View style={styles.viewSegment}>
                <Pressable onPress={() => setView('all')} style={({ pressed }) => [styles.viewSegmentItem, view === 'all' ? styles.viewSegmentItemActive : null, pressed ? styles.segmentPressed : null]}>
                  <Text style={[styles.viewSegmentText, view === 'all' ? styles.viewSegmentTextActive : null]}>{t('common_all')}</Text>
                </Pressable>
                <Pressable onPress={() => setView('mine')} style={({ pressed }) => [styles.viewSegmentItem, view === 'mine' ? styles.viewSegmentItemActive : null, pressed ? styles.segmentPressed : null]}>
                  <Text style={[styles.viewSegmentText, view === 'mine' ? styles.viewSegmentTextActive : null]}>{t('common_mine')}</Text>
                </Pressable>
              </View>
            ) : null}
            {canReorder ? (
              <Pressable
                onPress={() => {
                  if (reorderMode) onSaveOrder()
                  else {
                    setOrderList([])
                    setOrderMarks({})
                    setReorderMode(true)
                  }
                }}
                disabled={savingOrder}
                style={({ pressed }) => [styles.reorderBtn, pressed ? styles.segmentPressed : null, savingOrder ? styles.reorderBtnDisabled : null]}
              >
                <Text style={styles.reorderBtnText}>{reorderMode ? '保存顺序' : '排序'}</Text>
              </Pressable>
            ) : null}
            {showOwnWorkCount ? (
              <Text style={styles.sectionCount} testID="tasks-own-work-count">
                {locale === 'en' ? `My tasks: ${ownWorkCount}` : `我的任务 ${ownWorkCount} 项`}
              </Text>
            ) : <>
              <Text style={styles.sectionCount}>{`入住＋退房 ${dailyGroupStats.turnover} · 线下 ${dailyGroupStats.offline}`}</Text>
              <Text style={styles.sectionCount}>
                {`在办 ${dailyStatusStats.active} · 完成 ${dailyStatusStats.completed}${dailyStatusStats.overdue ? ` · 逾期 ${dailyStatusStats.overdue}` : ''}${dailyStatusStats.changed ? ` · 变更 ${dailyStatusStats.changed}` : ''}`}
              </Text>
              {search.trim() ? <Text style={styles.sectionCount}>{`搜索 ${visibleTasks.length} ${t('tasks_tasks_suffix')}`}</Text> : null}
            </>}
          </View>
        </View>

        {showWarehouseKeyCard ? (
          <View style={styles.warehouseKeyCard}>
            <Pressable
              onPress={() => setWarehouseKeyExpanded((prev) => !prev)}
              style={({ pressed }) => [styles.warehouseKeyHeader, pressed ? styles.segmentPressed : null]}
            >
              <View style={styles.warehouseKeyHeaderMain}>
                <View style={styles.warehouseKeyIcon}>
                  <Ionicons name="key-outline" size={moderateScale(16)} color="#047857" />
                </View>
                <Text style={styles.taskTitle} numberOfLines={1}>MSQ 仓库钥匙</Text>
              </View>
              {warehouseKeyExpanded ? (
                <View style={[styles.statusPill, warehouseIsHeldByMe ? styles.statusBlue : String(warehouseKeyRow?.status || '') === 'available' ? styles.statusGreen : styles.statusAmber]}>
                  <Text style={[styles.statusText, warehouseIsHeldByMe ? styles.statusTextBlue : String(warehouseKeyRow?.status || '') === 'available' ? styles.statusTextGreen : styles.statusTextAmber]}>
                    {warehouseKeyLoading && !warehouseKeyRow ? '加载中' : warehouseStatus}
                  </Text>
                </View>
              ) : (
                <View style={[styles.statusPill, styles.statusGreen]}>
                  <Text style={[styles.statusText, styles.statusTextGreen]}>已收起</Text>
                </View>
              )}
              <Ionicons name={warehouseKeyExpanded ? 'chevron-up' : 'chevron-down'} size={moderateScale(16)} color="#047857" />
            </Pressable>
            {warehouseKeyExpanded ? (
              <>
                <Text style={styles.summary} numberOfLines={2}>
                  {warehouseHolderName
                    ? `当前持有人：${warehouseHolderName}${warehouseIsHeldByMe ? '（我）' : ''}`
                    : '当前没有记录持有人。'}
                </Text>
                {warehouseHolderName ? (
                  <View style={styles.warehousePhoneRow}>
                    <Ionicons name="call-outline" size={moderateScale(14)} color="#047857" />
                    <Text style={styles.warehousePhoneText} numberOfLines={1}>
                      {warehouseHolderPhone || '手机号未填写'}
                    </Text>
                    {warehouseHolderPhone ? (
                      <Pressable
                        onPress={callWarehouseKeyHolder}
                        style={({ pressed }) => [styles.warehouseCallBtn, pressed ? styles.segmentPressed : null]}
                      >
                        <Text style={styles.warehouseCallText}>打电话</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
                {warehouseLatest ? (
                  <Text style={styles.warehouseKeyMeta} numberOfLines={2}>
                    {warehouseLatestText}
                  </Text>
                ) : null}
                <View style={styles.actionsRow}>
                  <Pressable
                    disabled={warehouseKeyBusy || warehouseIsHeldByMe}
                    onPress={() => submitWarehouseKeyEvent('borrow')}
                    style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null, warehouseKeyBusy || warehouseIsHeldByMe ? styles.actionBtnDisabled : null]}
                  >
                    <Text style={[styles.actionText, warehouseKeyBusy || warehouseIsHeldByMe ? { color: '#6B7280' } : null]}>{warehouseIsHeldByMe ? '已由我持有' : '借钥匙'}</Text>
                  </Pressable>
                  <Pressable
                    disabled={warehouseKeyBusy || String(warehouseKeyRow?.status || '') === 'available'}
                    onPress={() => submitWarehouseKeyEvent('return')}
                    style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null, warehouseKeyBusy || String(warehouseKeyRow?.status || '') === 'available' ? styles.actionBtnDisabled : null]}
                  >
                    <Text style={[styles.actionText, warehouseKeyBusy || String(warehouseKeyRow?.status || '') === 'available' ? { color: '#6B7280' } : null]}>还钥匙</Text>
                  </Pressable>
                  <Pressable
                    disabled={warehouseKeyBusy || !warehouseKeyCandidates.length}
                    onPress={() => setWarehouseTransferOpen(true)}
                    style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null, warehouseKeyBusy || !warehouseKeyCandidates.length ? styles.actionBtnDisabled : null]}
                  >
                    <Text style={[styles.actionText, warehouseKeyBusy || !warehouseKeyCandidates.length ? { color: '#6B7280' } : null]}>转交同事</Text>
                  </Pressable>
                </View>
                <Pressable
                  disabled={warehouseKeyLoading}
                  onPress={loadWarehouseKey}
                  style={({ pressed }) => [styles.warehouseRefresh, pressed ? styles.segmentPressed : null]}
                >
                  <Ionicons name="refresh-outline" size={moderateScale(14)} color="#047857" />
                  <Text style={styles.warehouseRefreshText}>{warehouseKeyLoading ? '刷新中' : '刷新状态'}</Text>
                </Pressable>
              </>
            ) : (
              <Text style={styles.summary} numberOfLines={2}>
                如需查看或操作 MSQ 仓库钥匙，请点击展开。
              </Text>
            )}
          </View>
        ) : null}

        <Modal visible={warehouseTransferOpen} transparent animationType="fade" onRequestClose={() => setWarehouseTransferOpen(false)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.transferModal}>
              <View style={styles.transferHeader}>
                <Text style={styles.transferTitle}>转交 MSQ 仓库钥匙</Text>
                <Pressable onPress={() => setWarehouseTransferOpen(false)} style={({ pressed }) => [styles.transferClose, pressed ? styles.segmentPressed : null]}>
                  <Ionicons name="close" size={moderateScale(18)} color="#111827" />
                </Pressable>
              </View>
              <TextInput
                value={warehouseNote}
                onChangeText={setWarehouseNote}
                style={styles.transferNote}
                placeholder="备注（可选）"
                placeholderTextColor="#9CA3AF"
              />
              <ScrollView style={styles.transferList} contentContainerStyle={{ gap: 8 }}>
                {warehouseKeyCandidates.length ? warehouseKeyCandidates.map((item) => (
                  <Pressable
                    key={item.id}
                    disabled={warehouseKeyBusy}
                    onPress={() => submitWarehouseKeyEvent('handover', item.id)}
                    style={({ pressed }) => [styles.transferOption, pressed ? styles.segmentPressed : null]}
                  >
                    <View style={styles.transferAvatar}>
                      <Text style={styles.transferAvatarText}>{initialsOf(item.name)}</Text>
                    </View>
                    <View style={styles.transferOptionBody}>
                      <Text style={styles.transferOptionName} numberOfLines={1}>{item.name || item.id}</Text>
                      <Text style={styles.transferOptionRole} numberOfLines={1}>{item.role || '今日相关人员'}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={moderateScale(16)} color="#9CA3AF" />
                  </Pressable>
                )) : (
                  <Text style={styles.emptyText}>今天没有可转交的 Southbank 相关人员。</Text>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>

        <Modal visible={quickCreateOpen} transparent animationType="fade" onRequestClose={calendarOpen ? () => setCalendarOpen(false) : closeQuickCreate}>
          <KeyboardAvoidingView
            testID="quick-create-keyboard-avoider"
            style={styles.modalBackdrop}
            behavior={quickCreateKeyboardBehavior()}
          >
            <Pressable testID="quick-create-dismiss-keyboard-backdrop" accessible={false} style={StyleSheet.absoluteFill} onPress={Keyboard.dismiss} />
            <View testID="quick-create-modal-card" style={styles.createTaskModal}>
              {calendarOpen ? (
                <QuickCreateCalendar
                  value={quickCreateDate}
                  onCancel={() => setCalendarOpen(false)}
                  onConfirm={day => {
                    if (!quickCreateInteractionLocked) setQuickCreateDate(day)
                    setCalendarOpen(false)
                  }}
                />
              ) : (
              <>
              <View style={styles.transferHeader}>
                <Text style={styles.transferTitle}>新增任务</Text>
                <View style={styles.createHeaderActions}>
                  <Pressable
                    testID="quick-create-dismiss-keyboard"
                    accessibilityRole="button"
                    accessibilityLabel="收起键盘"
                    onPress={Keyboard.dismiss}
                    style={({ pressed }) => [styles.createKeyboardDismiss, pressed ? styles.segmentPressed : null]}
                  >
                    <Text style={styles.createKeyboardDismissText}>收起键盘</Text>
                  </Pressable>
                  <Pressable accessibilityLabel="关闭新增任务" onPress={closeQuickCreate} disabled={quickCreateBusy} style={({ pressed }) => [styles.transferClose, pressed ? styles.segmentPressed : null]}>
                    <Ionicons name="close" size={moderateScale(18)} color="#111827" />
                  </Pressable>
                </View>
              </View>
              <View style={styles.createModeRow}>
                {[
                  { key: 'checkin', label: '待同步入住' },
                  { key: 'checkout', label: '待同步退房' },
                  { key: 'offline', label: '线下任务' },
                ].map((item) => (
                  <Pressable
                    key={item.key}
                    disabled={quickCreateInteractionLocked}
                    onPress={() => {
                      resetQuickCreateFocusSession({ clearLayouts: true, resetScroll: true })
                      Keyboard.dismiss()
                      const mode0 = item.key as QuickCreateMode
                      setQuickCreateMode(mode0)
                      setQuickCreateTime(mode0 === 'checkout' ? '10am' : '3pm')
                      setQuickCreateLinkedCheckoutTaskId(null)
                      setQuickCreateCheckinLinkDecision(null)
                      setQuickCreateLinkedCheckinTaskId(null)
                      setQuickCreateCheckoutLinkDecision(null)
                    }}
                    style={({ pressed }) => [styles.createModeBtn, quickCreateMode === item.key ? styles.createModeBtnOn : null, pressed ? styles.segmentPressed : null]}
                  >
                    <Text style={[styles.createModeText, quickCreateMode === item.key ? styles.createModeTextOn : null]}>{item.label}</Text>
                  </Pressable>
                ))}
              </View>
              <ScrollView
                ref={quickCreateScrollRef}
                testID="quick-create-scroll"
                style={styles.createTaskBody}
                contentContainerStyle={styles.createTaskBodyContent}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                onScrollBeginDrag={Keyboard.dismiss}
                onLayout={handleQuickCreateViewportLayout}
                onScroll={handleQuickCreateScroll}
                scrollEventThrottle={16}
              >
                <View testID="quick-create-field-date" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('date', event)}>
                  <Text style={styles.createLabel}>日期</Text>
                  <Pressable
                    accessibilityLabel="quick-create-date"
                    accessibilityRole="button"
                    accessibilityValue={{ text: quickCreateDate }}
                    disabled={quickCreateInteractionLocked}
                    onPress={() => {
                      Keyboard.dismiss()
                      setCalendarOpen(true)
                    }}
                    style={[styles.createInput, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
                  >
                    <Text style={styles.monthTitle}>{quickCreateDate}</Text>
                    <Ionicons name="calendar-outline" size={moderateScale(18)} color="#111827" />
                  </Pressable>
                </View>
                {quickCreateMode === 'offline' ? (
                  <View style={styles.createField}>
                    <Text style={styles.createLabel}>任务类型</Text>
                    <View style={styles.createModeRow}>
                      {QUICK_CREATE_OFFLINE_TASK_TYPES.map((item) => (
                        <Pressable
                          key={item.key}
                          disabled={quickCreateInteractionLocked}
                          onPress={() => setQuickCreateOfflineTaskType(item.key)}
                          style={({ pressed }) => [styles.createModeBtn, quickCreateOfflineTaskType === item.key ? styles.createModeBtnOn : null, pressed ? styles.segmentPressed : null]}
                        >
                          <Text style={[styles.createModeText, quickCreateOfflineTaskType === item.key ? styles.createModeTextOn : null]}>{item.label}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}
                <View testID="quick-create-field-property" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('property', event)}>
                  <Text style={styles.createLabel}>
                    {quickCreateMode === 'offline'
                      ? (quickCreateOfflineTaskType === 'property' ? '房号' : '房号（可选）')
                      : '房号'}
                  </Text>
                  <TextInput {...quickCreateFocusHandlers('property')} accessibilityLabel="quick-create-property" value={quickCreateProperty} onChangeText={setQuickCreateProperty} editable={!quickCreateInteractionLocked} style={styles.createInput} placeholder="例如 2607" placeholderTextColor="#9CA3AF" autoCapitalize="characters" returnKeyType="done" submitBehavior="blurAndSubmit" onSubmitEditing={Keyboard.dismiss} />
                  {quickCreatePropertyMatches.length ? (
                    <View style={styles.propertySuggestList}>
                      {quickCreatePropertyMatches.map((item) => (
                        <Pressable
                          key={item.id || item.code}
                          disabled={quickCreateInteractionLocked}
                          onPress={() => setQuickCreateProperty(item.code || item.id)}
                          style={({ pressed }) => [styles.propertySuggestItem, pressed ? styles.segmentPressed : null]}
                        >
                          <Text style={styles.propertySuggestText}>{item.code || item.id}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </View>

                {quickCreateMode === 'offline' ? (
                  <>
                    <View testID="quick-create-field-offline-title" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('offline-title', event)}>
                      <Text style={styles.createLabel}>标题</Text>
                      <TextInput {...quickCreateFocusHandlers('offline-title')} accessibilityLabel="quick-create-offline-title" value={quickCreateOfflineTitle} onChangeText={setQuickCreateOfflineTitle} editable={!quickCreateInteractionLocked} style={styles.createInput} placeholder="例如 临时送物 / 联系客人" placeholderTextColor="#9CA3AF" returnKeyType="done" submitBehavior="blurAndSubmit" onSubmitEditing={Keyboard.dismiss} />
                    </View>
                    <View testID="quick-create-field-offline-content" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('offline-content', event)}>
                      <Text style={styles.createLabel}>内容</Text>
                      <TextInput {...quickCreateFocusHandlers('offline-content')} accessibilityLabel="quick-create-offline-content" value={quickCreateOfflineContent} onChangeText={setQuickCreateOfflineContent} editable={!quickCreateInteractionLocked} style={[styles.createInput, styles.createTextArea]} placeholder="补充说明" placeholderTextColor="#9CA3AF" multiline returnKeyType="default" submitBehavior="newline" onContentSizeChange={() => handleQuickCreateMultilineSizeChange('offline-content')} />
                    </View>
                    <View style={styles.createField}>
                      <Text style={styles.createLabel}>执行人</Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="quick-create-assignee"
                        disabled={quickCreateInteractionLocked}
                        onPress={() => setQuickCreateAssigneeOpen((prev) => !prev)}
                        style={({ pressed }) => [styles.createInput, styles.createSelect, pressed ? styles.segmentPressed : null]}
                      >
                        <Text style={[styles.createSelectText, !quickCreateAssignee ? styles.createSelectPlaceholder : null]} numberOfLines={1}>
                          {quickCreateAssignee ? quickCreateUserName(quickCreateAssignee) : '未分配'}
                        </Text>
                        <Ionicons name={quickCreateAssigneeOpen ? 'chevron-up' : 'chevron-down'} size={moderateScale(16)} color="#6B7280" />
                      </Pressable>
                      {quickCreateAssigneeOpen ? (
                        <View testID="quick-create-assignee-options" style={styles.createAssigneeList}>
                          <ScrollView
                            style={styles.createAssigneeScroll}
                            contentContainerStyle={styles.createAssigneeScrollContent}
                            nestedScrollEnabled
                            showsVerticalScrollIndicator
                            keyboardShouldPersistTaps="handled"
                          >
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="quick-create-assignee-none"
                            disabled={quickCreateInteractionLocked}
                            onPress={() => {
                              setQuickCreateAssigneeId(null)
                              setQuickCreateAssigneeOpen(false)
                            }}
                            style={({ pressed }) => [styles.createAssigneeItem, !quickCreateAssignee ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                          >
                            <Text style={styles.createAssigneeName}>未分配</Text>
                            {!quickCreateAssignee ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                          </Pressable>
                          {quickCreateUsers.map((item) => {
                            const selected = item.id === quickCreateAssigneeId
                            return (
                              <Pressable
                                key={item.id}
                                accessibilityRole="button"
                                accessibilityLabel={`quick-create-assignee-${item.id}`}
                                disabled={quickCreateInteractionLocked}
                                onPress={() => {
                                  setQuickCreateAssigneeId(item.id)
                                  setQuickCreateAssigneeOpen(false)
                                }}
                                style={({ pressed }) => [styles.createAssigneeItem, selected ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                              >
                                <Text style={styles.createAssigneeName} numberOfLines={1}>{quickCreateUserName(item)}</Text>
                                {selected ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                              </Pressable>
                            )
                          })}
                          {!quickCreateUsers.length ? <Text style={styles.createAssigneeEmpty}>暂无可选执行人</Text> : null}
                          </ScrollView>
                        </View>
                      ) : null}
                    </View>
                  </>
                ) : (
                  <>
                    <View testID="quick-create-field-time" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('time', event)}>
                      <Text style={styles.createLabel}>{quickCreateMode === 'checkout' ? '退房时间' : '入住时间'}</Text>
                      <TextInput {...quickCreateFocusHandlers('time')} accessibilityLabel="quick-create-time" value={quickCreateTime} onChangeText={setQuickCreateTime} editable={!quickCreateInteractionLocked} style={styles.createInput} placeholder={quickCreateMode === 'checkout' ? '10am' : '3pm'} placeholderTextColor="#9CA3AF" returnKeyType="done" submitBehavior="blurAndSubmit" onSubmitEditing={Keyboard.dismiss} />
                    </View>
                    <View testID="quick-create-field-lock-code" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('lock-code', event)}>
                      <Text style={styles.createLabel}>{quickCreateMode === 'checkout' ? '旧密码' : '新密码'}</Text>
                      <TextInput {...quickCreateFocusHandlers('lock-code')} accessibilityLabel="quick-create-lock-code" value={quickCreateMode === 'checkout' ? quickCreateOldCode : quickCreateNewCode} onChangeText={quickCreateMode === 'checkout' ? setQuickCreateOldCode : setQuickCreateNewCode} editable={!quickCreateInteractionLocked} style={styles.createInput} placeholder={quickCreateMode === 'checkout' ? '旧密码' : '新密码'} placeholderTextColor="#9CA3AF" returnKeyType="done" submitBehavior="blurAndSubmit" onSubmitEditing={Keyboard.dismiss} />
                    </View>
                    {quickCreateMode === 'checkin' ? (
                      <>
                        <View style={styles.createField}>
                          <Text style={styles.createLabel}>关联退房任务</Text>
                          {!quickCreateCandidateScope ? (
                            <Text testID="quick-create-link-idle" style={styles.createHint}>选择有效房号和日期后，系统会核对可关联的退房任务。</Text>
                          ) : null}
                          {quickCreateCandidateLoadState === 'loading' ? (
                            <Text testID="quick-create-link-loading" style={styles.createHint}>正在核对可关联的退房任务…</Text>
                          ) : null}
                          {quickCreateCandidateLoadState === 'error' ? (
                            <View testID="quick-create-link-error" style={styles.createAssigneeList}>
                              <Text style={styles.createHint}>{quickCreateCandidateError || '退房关联候选加载失败，请重试。'}</Text>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="重试加载退房关联候选"
                                disabled={quickCreateInteractionLocked}
                                onPress={() => setQuickCreateCandidateRefreshNonce((value) => value + 1)}
                                style={({ pressed }) => [styles.createAssigneeItem, pressed ? styles.segmentPressed : null]}
                              >
                                <Text style={styles.createAssigneeName}>重新加载</Text>
                              </Pressable>
                            </View>
                          ) : null}
                          {quickCreateCandidateScopeReady ? <View style={styles.createAssigneeList}>
                            <Pressable
                              disabled={quickCreateInteractionLocked}
                              accessibilityRole="button"
                              accessibilityLabel="创建独立入住任务"
                              onPress={() => {
                                setQuickCreateCheckinLinkDecision('independent')
                                setQuickCreateLinkedCheckoutTaskId(null)
                              }}
                              style={({ pressed }) => [styles.createAssigneeItem, quickCreateCheckinLinkDecision === 'independent' ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                            >
                              <Text style={styles.createAssigneeName}>独立入住任务</Text>
                              {quickCreateCheckinLinkDecision === 'independent' ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                            </Pressable>
                            {quickCreateVisibleCheckoutCandidates.map((candidate) => (
                              <Pressable
                                key={candidate.id}
                                disabled={quickCreateInteractionLocked}
                                accessibilityRole="button"
                                accessibilityLabel={`关联退房任务-${candidate.id}`}
                                onPress={() => {
                                  setQuickCreateCheckinLinkDecision('link')
                                  setQuickCreateLinkedCheckoutTaskId(candidate.id)
                                }}
                                style={({ pressed }) => [styles.createAssigneeItem, quickCreateCheckinLinkDecision === 'link' && quickCreateLinkedCheckoutTaskId === candidate.id ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                              >
                                <Text style={styles.createAssigneeName}>{quickCreateCheckoutCandidateLabel(candidate)}</Text>
                                {quickCreateCheckinLinkDecision === 'link' && quickCreateLinkedCheckoutTaskId === candidate.id ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                              </Pressable>
                            ))}
                          </View> : null}
                          {quickCreateCandidateScopeReady && quickCreateVisibleCheckoutCandidates.length > 1 && !quickCreateCheckinLinkDecision ? (
                            <Text testID="quick-create-link-decision-required" style={styles.createHint}>找到多个退房任务，请选择一个关联，或明确选择独立入住。</Text>
                          ) : null}
                          {quickCreateCandidateScopeReady && quickCreateVisibleCheckoutCandidates.length === 1 ? (
                            <Text style={styles.createHint}>已自动选择唯一可关联的退房任务；也可以改为独立入住。</Text>
                          ) : null}
                          {quickCreateCandidateScopeReady && quickCreateVisibleCheckoutCandidates.length === 0 ? (
                            <Text testID="quick-create-link-empty" style={styles.createHint}>没有可关联的退房任务，已明确创建独立入住。</Text>
                          ) : null}
                          <Text style={styles.createHint}>关联只影响任务对应关系，不会读取或继承退房密码。</Text>
                        </View>
                        <View testID="quick-create-field-nights" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('nights', event)}>
                          <Text style={styles.createLabel}>入住天数（可选）</Text>
                          <TextInput {...quickCreateFocusHandlers('nights')} accessibilityLabel="quick-create-nights" value={quickCreateNights} onChangeText={setQuickCreateNights} editable={!quickCreateInteractionLocked} style={styles.createInput} keyboardType="number-pad" placeholder="例如 3" placeholderTextColor="#9CA3AF" />
                        </View>
                      </>
                    ) : null}
                    {quickCreateMode === 'checkout' ? (
                      <View style={styles.createField}>
                        <Text style={styles.createLabel}>关联入住任务</Text>
                        {!quickCreateCheckoutCandidateScope ? (
                          <Text testID="quick-create-checkout-link-idle" style={styles.createHint}>选择有效房号和日期后，系统会核对可关联的入住任务。</Text>
                        ) : null}
                        {quickCreateCheckoutCandidateLoadState === 'loading' ? (
                          <Text testID="quick-create-checkout-link-loading" style={styles.createHint}>正在核对可关联的入住任务…</Text>
                        ) : null}
                        {quickCreateCheckoutCandidateLoadState === 'error' ? (
                          <View testID="quick-create-checkout-link-error" style={styles.createAssigneeList}>
                            <Text style={styles.createHint}>{quickCreateCheckoutCandidateError || '入住关联候选加载失败，请重试。'}</Text>
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="重试加载入住关联候选"
                              disabled={quickCreateInteractionLocked}
                              onPress={() => setQuickCreateCheckoutCandidateRefreshNonce((value) => value + 1)}
                              style={({ pressed }) => [styles.createAssigneeItem, pressed ? styles.segmentPressed : null]}
                            >
                              <Text style={styles.createAssigneeName}>重新加载</Text>
                            </Pressable>
                          </View>
                        ) : null}
                        {quickCreateCheckoutCandidateScopeReady ? <View style={styles.createAssigneeList}>
                          <Pressable
                            disabled={quickCreateInteractionLocked}
                            accessibilityRole="button"
                            accessibilityLabel="创建独立退房任务"
                            onPress={() => {
                              setQuickCreateCheckoutLinkDecision('independent')
                              setQuickCreateLinkedCheckinTaskId(null)
                            }}
                            style={({ pressed }) => [styles.createAssigneeItem, quickCreateCheckoutLinkDecision === 'independent' ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                          >
                            <Text style={styles.createAssigneeName}>独立退房任务</Text>
                            {quickCreateCheckoutLinkDecision === 'independent' ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                          </Pressable>
                          {quickCreateVisibleCheckinCandidates.map((candidate) => (
                            <Pressable
                              key={candidate.id}
                              disabled={quickCreateInteractionLocked}
                              accessibilityRole="button"
                              accessibilityLabel={`关联入住任务-${candidate.id}`}
                              onPress={() => {
                                setQuickCreateCheckoutLinkDecision('link')
                                setQuickCreateLinkedCheckinTaskId(candidate.id)
                              }}
                              style={({ pressed }) => [styles.createAssigneeItem, quickCreateCheckoutLinkDecision === 'link' && quickCreateLinkedCheckinTaskId === candidate.id ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                            >
                              <Text style={styles.createAssigneeName}>{quickCreateCheckinCandidateLabel(candidate)}</Text>
                              {quickCreateCheckoutLinkDecision === 'link' && quickCreateLinkedCheckinTaskId === candidate.id ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                            </Pressable>
                          ))}
                        </View> : null}
                        {quickCreateCheckoutCandidateScopeReady && quickCreateVisibleCheckinCandidates.length > 1 && !quickCreateCheckoutLinkDecision ? (
                          <Text testID="quick-create-checkout-link-decision-required" style={styles.createHint}>找到多个入住任务，请选择一个关联，或明确选择独立退房。</Text>
                        ) : null}
                        {quickCreateCheckoutCandidateScopeReady && quickCreateVisibleCheckinCandidates.length === 1 ? (
                          <Text style={styles.createHint}>已自动选择唯一可关联的入住任务；也可以改为独立退房。</Text>
                        ) : null}
                        {quickCreateCheckoutCandidateScopeReady && quickCreateVisibleCheckinCandidates.length === 0 ? (
                          <Text testID="quick-create-checkout-link-empty" style={styles.createHint}>没有可关联的入住任务，已明确创建独立退房。</Text>
                        ) : null}
                        <Text style={styles.createHint}>仅挂钥匙、已占用、取消或边界不可靠的入住不会列入候选。</Text>
                      </View>
                    ) : null}
                    <View testID="quick-create-field-guest-note" style={styles.createField} onLayout={(event) => handleQuickCreateFieldLayout('guest-note', event)}>
                      <Text style={styles.createLabel}>客人需求</Text>
                      <TextInput {...quickCreateFocusHandlers('guest-note')} accessibilityLabel="quick-create-guest-note" value={quickCreateGuestNote} onChangeText={setQuickCreateGuestNote} editable={!quickCreateInteractionLocked} style={[styles.createInput, styles.createTextArea]} placeholder="需要同步给现场的信息" placeholderTextColor="#9CA3AF" multiline returnKeyType="default" submitBehavior="newline" onContentSizeChange={() => handleQuickCreateMultilineSizeChange('guest-note')} />
                    </View>
                    <Text style={styles.createHint}>系统只按你明确选择的任务建立关系，不会仅凭同房同日自动合并。</Text>
                  </>
                )}
              </ScrollView>
              <Pressable
                testID="quick-create-submit"
                disabled={quickCreateInteractionLocked
                  || (quickCreateMode === 'checkin' && (!quickCreateCandidateScopeReady || !quickCreateCheckinLinkDecision))
                  || (quickCreateMode === 'checkout' && (!quickCreateCheckoutCandidateScopeReady || !quickCreateCheckoutLinkDecision))}
                onPress={() => { void submitQuickCreate() }}
                style={({ pressed }) => [styles.createSubmitBtn, pressed ? styles.segmentPressed : null, quickCreateInteractionLocked
                  || (quickCreateMode === 'checkin' && (!quickCreateCandidateScopeReady || !quickCreateCheckinLinkDecision))
                  || (quickCreateMode === 'checkout' && (!quickCreateCheckoutCandidateScopeReady || !quickCreateCheckoutLinkDecision)) ? styles.actionBtnDisabled : null]}
              >
                <Text style={[styles.actionText, quickCreateInteractionLocked
                  || (quickCreateMode === 'checkin' && (!quickCreateCandidateScopeReady || !quickCreateCheckinLinkDecision))
                  || (quickCreateMode === 'checkout' && (!quickCreateCheckoutCandidateScopeReady || !quickCreateCheckoutLinkDecision)) ? { color: '#6B7280' } : null]}>{quickCreateBusy ? '新增中' : '确认新增'}</Text>
              </Pressable>
              {quickCreateReplayConflict ? (
                <Text testID="quick-create-replay-conflict" style={styles.createHint}>
                  原请求可能已经成功，已停止再次新增并刷新任务列表。请先关闭窗口核对原任务；不要直接换请求重复创建。
                </Text>
              ) : null}
              </>
              )}
            </View>
          </KeyboardAvoidingView>
        </Modal>

        <Modal visible={!!existingTurnoverLink} transparent animationType="fade" onRequestClose={() => !existingTurnoverLinkBusy && setExistingTurnoverLink(null)}>
          <View style={styles.modalBackdrop} accessibilityViewIsModal>
            <View style={styles.createTaskModal}>
              <View style={styles.transferHeader}>
                <Text style={styles.transferTitle}>关联同日周转</Text>
                <Pressable accessibilityLabel="关闭同日周转关联" onPress={() => setExistingTurnoverLink(null)} disabled={existingTurnoverLinkBusy} style={({ pressed }) => [styles.transferClose, pressed ? styles.segmentPressed : null]}>
                  <Ionicons name="close" size={moderateScale(18)} color="#111827" />
                </Pressable>
              </View>
              <View style={styles.existingTurnoverLinkBody}>
                <Text style={styles.createHint}>{`${existingTurnoverLink?.propertyCode || '-'} · ${existingTurnoverLink?.taskDate || '-'}`}</Text>
                {existingTurnoverLink?.state === 'loading' ? <Text style={styles.createHint}>正在读取可靠候选…</Text> : null}
                {existingTurnoverLink?.state === 'error' ? (
                  <View style={styles.createAssigneeList}>
                    <Text style={styles.createHint}>{existingTurnoverLink.error || '候选读取失败'}</Text>
                    <Pressable
                      disabled={existingTurnoverLinkBusy}
                      onPress={() => { void loadExistingTurnoverLink(existingTurnoverLink) }}
                      style={({ pressed }) => [styles.createAssigneeItem, pressed ? styles.segmentPressed : null]}
                    >
                      <Text style={styles.createAssigneeName}>重新加载</Text>
                    </Pressable>
                  </View>
                ) : null}
                {existingTurnoverLink?.state === 'ready' && existingTurnoverLink.candidates.length ? (
                  <View style={styles.createAssigneeList}>
                    {existingTurnoverLink.candidates.map((candidate) => (
                      <Pressable
                        key={candidate.id}
                        disabled={existingTurnoverLinkBusy}
                        onPress={() => setExistingTurnoverLink((previous) => previous ? { ...previous, choice: candidate.id } : null)}
                        style={({ pressed }) => [styles.createAssigneeItem, existingTurnoverLink.choice === candidate.id ? styles.createAssigneeItemOn : null, pressed ? styles.segmentPressed : null]}
                      >
                        <Text style={styles.createAssigneeName}>{existingTurnoverLink.sourceSide === 'checkout' ? quickCreateCheckinCandidateLabel(candidate) : quickCreateCheckoutCandidateLabel(candidate)}</Text>
                        {existingTurnoverLink.choice === candidate.id ? <Ionicons name="checkmark" size={moderateScale(16)} color="#2563EB" /> : null}
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {existingTurnoverLink?.state === 'ready' && !existingTurnoverLink.candidates.length ? (
                  <Text style={styles.createHint}>没有可安全关联的任务；取消、仅挂钥匙、已占用或边界不可靠的任务不会列出。</Text>
                ) : null}
                {existingTurnoverLink?.state === 'ready' && existingTurnoverLink.candidates.length > 1 && !existingTurnoverLink.choice ? (
                  <Text style={styles.createHint}>找到多个候选，请明确选择要关联的任务。</Text>
                ) : null}
              </View>
              <Pressable
                disabled={existingTurnoverLinkBusy || existingTurnoverLink?.state !== 'ready' || !existingTurnoverLink?.choice}
                onPress={() => { void submitExistingTurnoverLink() }}
                style={({ pressed }) => [styles.createSubmitBtn, pressed ? styles.segmentPressed : null, existingTurnoverLinkBusy || existingTurnoverLink?.state !== 'ready' || !existingTurnoverLink?.choice ? styles.actionBtnDisabled : null]}
              >
                <Text style={[styles.actionText, existingTurnoverLinkBusy || existingTurnoverLink?.state !== 'ready' || !existingTurnoverLink?.choice ? { color: '#6B7280' } : null]}>{existingTurnoverLinkBusy ? '关联中…' : '确认关联'}</Text>
              </Pressable>
            </View>
          </View>
        </Modal>

        <Modal
          visible={taskLoadDiagnosticsText !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setTaskLoadDiagnosticsText(null)}
        >
          <View style={styles.modalBackdrop} accessibilityViewIsModal>
            <View style={styles.taskDiagnosticsModal}>
              <Text style={styles.taskDiagnosticsTitle}>任务加载诊断</Text>
              <Text style={styles.taskDiagnosticsPrivacy}>仅保存在当前 App 内存，可复制给技术人员；不含账号、房源或任务内容。</Text>
              <ScrollView style={styles.taskDiagnosticsScroll} contentContainerStyle={styles.taskDiagnosticsScrollContent}>
                <Text testID="task-load-diagnostics-text" selectable style={styles.taskDiagnosticsText}>{taskLoadDiagnosticsText || ''}</Text>
              </ScrollView>
              <View style={styles.taskDiagnosticsActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="复制任务加载诊断"
                  onPress={() => { void copyTaskLoadDiagnostics() }}
                  style={({ pressed }) => [styles.taskDiagnosticsButton, pressed ? styles.segmentPressed : null]}
                >
                  <Text style={styles.taskDiagnosticsButtonText}>{taskLoadDiagnosticsCopied ? '已复制' : '复制诊断'}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="关闭任务加载诊断"
                  onPress={() => setTaskLoadDiagnosticsText(null)}
                  style={({ pressed }) => [styles.taskDiagnosticsButton, styles.taskDiagnosticsCloseButton, pressed ? styles.segmentPressed : null]}
                >
                  <Text style={[styles.taskDiagnosticsButtonText, styles.taskDiagnosticsCloseButtonText]}>关闭</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {taskCacheHint && snapshotMatchesCurrentScope ? (
          <View style={styles.cacheHintCard}>
            <View style={styles.cacheHintHeader}>
              <Text style={styles.cacheHintTitle}>{isShowingCachedTasks ? '本地缓存' : '正在同步'}</Text>
              <Text style={styles.cacheHintMeta}>{taskCacheHint.lastSyncedAt ? `上次同步 ${formatSyncTimestamp(taskCacheHint.lastSyncedAt)}` : '等待首次同步'}</Text>
            </View>
            <Text style={styles.cacheHintText}>{taskCacheHint.message}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="查看任务加载诊断" onPress={openTaskLoadDiagnostics} style={styles.taskDiagnosticsLink}>
              <Text style={styles.taskDiagnosticsLinkText}>查看加载诊断</Text>
            </Pressable>
          </View>
        ) : null}

        {loadError ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>{loadError}</Text>
            <Pressable onPress={() => { void refreshTasksData() }} style={({ pressed }) => [styles.emptyRetryBtn, pressed ? styles.segmentPressed : null]}>
              <Text style={styles.emptyRetryText}>重试</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="查看任务加载诊断" onPress={openTaskLoadDiagnostics} style={styles.taskDiagnosticsLink}>
              <Text style={styles.taskDiagnosticsLinkText}>查看加载诊断</Text>
            </Pressable>
          </View>
        ) : !currentTaskBucketReady ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>{t('common_loading')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="查看任务加载诊断" onPress={openTaskLoadDiagnostics} style={styles.taskDiagnosticsLink}>
              <Text style={styles.taskDiagnosticsLinkText}>查看加载诊断</Text>
            </Pressable>
          </View>
        ) : displayTasks.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>{t('tasks_no_tasks')}</Text>
          </View>
        ) : (
          <View style={{ marginTop: 10, gap: 12 }}>
            {displayTasks.map((task, taskIndex) => {
              const shouldRenderDayEndBefore = showDayEndCard && dayEndInsertIndex === taskIndex
              const taskSection = taskSectionStarts.get(taskIndex)
              const meta = getTaskStatusMeta(task, roleNames, user?.id, {
                managerView: canManagerMode && mode === 'manager',
              })
              const metaStyles = statusPillStylePair(meta.tone)
              const kind = taskKindLabel(task.task_kind)
              const addr = task.property?.address || ''
              const code = task.property?.code || ''
              const unitType = task.property?.unit_type || ''
              const region = task.property?.region || ''
              const checkoutTime = checkoutTimeForDisplay(task)
              const checkinTime = checkinTimeForDisplay(task)
              const guideUrl = normalizeHttpUrl(task.property?.access_guide_link)
              const wifiSsid = String(task.property?.wifi_ssid || '').trim()
              const wifiPassword = String(task.property?.wifi_password || '').trim()
              const hasWifiInfo = !!(wifiSsid || wifiPassword)
              const turnoverDisplay = turnoverDisplayOf(task)
              const canViewLockCodes = canViewReadOnlyWorkRecordLockCodes(task)
              const oldCode = canViewLockCodes ? oldCodeForDisplay(task) : ''
              const newCode = canViewLockCodes ? newCodeForDisplay(task) : ''
              const guestSpecialRequest = guestRequestForDisplay(task)
              const guestLuggage = (task as any).guest_luggage || null
              const isOfflineTask = String(task.task_kind || '').toLowerCase() === 'offline'
              const urgency = isOfflineTask ? null : urgencyMeta(task.urgency)
              const detailPreview = !isOfflineTask && task.source_type !== 'cleaning_tasks' ? stripPhotoLines(task.summary) : ''
              const showSummary = !!detailPreview
              const isCleaningSource = task.source_type === 'cleaning_tasks'
              const isCleaningTask = isCleaningSource && String(task.task_kind || '').toLowerCase() === 'cleaning'
              const isInspectionTask = isCleaningSource && String(task.task_kind || '').toLowerCase() === 'inspection'
              const isKeyHandoverTask = isKeyHandoverExecutionTask(task)
              const keyPhotoState = selectKeyPhotoEffectiveState({
                key_photo_url: String((task as any)?.key_photo_url || '').trim(),
                has_local_pending: !!keyQueueByTaskId[String((task as any)?.source_id || '').trim()],
              })
              const taskType = String((task as any).task_type || '').trim().toLowerCase()
              const isCheckinSiteExecution = isCheckinSiteExecutionTask(task as any)
              const isStayoverTask = isStayoverTaskType(taskType)
              const isCheckoutTask = taskType === 'checkout_clean' || !!checkoutTime
              const isPasswordOnlyInspection = isPasswordOnlyInspectionTask(task as any)
              const inspectionScopeTag = isPasswordOnlyInspection
                ? '仅改密码'
                : isCheckinSiteExecution
                  ? inspectionScopeLabel((task as any).inspection_scope)
                  : null
              const inspectionMode = effectiveInspectionMode(task as any)
              const inspectionPlanLabel = inspectionModeLabel(inspectionMode, String((task as any).inspection_due_date || '').trim() || null)
              const inspectionOriginalCheckoutDate = String((task as any).inspection_original_checkout_date || '').slice(0, 10)
              const deferredInspectionMerged = (task as any).deferred_inspection_merged === true
              const deferredInspectionEffectiveDate = String((task as any).deferred_inspection_effective_date || '').slice(0, 10)
              const deferredInspectionMergeDateText = deferredInspectionMerged
                && inspectionOriginalCheckoutDate
                && deferredInspectionEffectiveDate
                ? `原退房 ${inspectionOriginalCheckoutDate} → 本次检查 ${deferredInspectionEffectiveDate}`
                : ''
              const inspectionAssignmentConflict = (task as any).inspection_assignment_conflict || null
              const inspectionConflictPlannedName = String(
                inspectionAssignmentConflict?.planned_inspector_name
                || inspectionAssignmentConflict?.planned_inspector_id
                || '未分配',
              ).trim()
              const inspectionConflictCheckinInspectorName = String(
                inspectionAssignmentConflict?.checkin_inspector_name
                || inspectionAssignmentConflict?.checkin_inspector_id
                || '',
              ).trim()
              const inspectionConflictCheckinAssigneeName = String(
                inspectionAssignmentConflict?.checkin_assignee_name
                || inspectionAssignmentConflict?.checkin_assignee_id
                || '',
              ).trim()
              const inspectionConflictParticipants = [
                `计划检查：${inspectionConflictPlannedName}`,
                ...(inspectionConflictCheckinInspectorName ? [`入住检查：${inspectionConflictCheckinInspectorName}`] : []),
                ...(inspectionConflictCheckinAssigneeName ? [`入住执行：${inspectionConflictCheckinAssigneeName}`] : []),
                ...(!inspectionConflictCheckinInspectorName && !inspectionConflictCheckinAssigneeName ? ['入住检查/执行：未分配'] : []),
              ].join('；')
              const stayoverTagStyles = taskTagStylePair('normal')
              const kindTagStyles = taskTagStylePair(getTaskKindTone(task.task_kind))
              const inspectionPlanTagStyles = taskTagStylePair(getInspectionModeTone(inspectionMode))
              const inspectionScopeTagStyles = taskTagStylePair(getInspectionScopeTone(isPasswordOnlyInspection))
              const checkoutTagStyles = taskTagStylePair('danger')
              const checkinTagStyles = taskTagStylePair('pending')
              const lateCheckoutTagStyles = taskTagStylePair('danger')
              const earlyCheckinTagStyles = taskTagStylePair('info')
              const guestReadyNotification = guestReadyNotificationForActiveRole(task.guest_ready_notification, activeRole)
              const guestReadyNotificationTagStyles = taskTagStylePair(
                guestReadyNotification?.status === 'notified' ? 'success' : 'pending',
              )
              const isSelfCompleteEligible = isCleaningTask && isSelfCompleteMode(task as any) && (isCheckoutTask || isStayoverTask)
              const isDirectCompleteEligible = isCleaningTask && (isSelfCompleteEligible || isStayoverTask)
              const isPendingInspectionDecision = isCleaningTask && !isStayoverTask && inspectionMode === 'pending_decision'
              const showInspectionPlanTag = (
                isCleaningTask
                || (isInspectionTask && inspectionMode === 'self_complete')
              ) && !isStayoverTask && !isPasswordOnlyInspection
              const checkedOutAt = String((task as any).checked_out_at || '').trim()
              const isCheckedOut = !!checkedOutAt
              const isHistoricalTask = isBeforeToday(String(task.scheduled_date || (task as any).date || ''))
              const isManager = canManagerMode && mode === 'manager'
              const isInspectorUser = roleNames.includes('cleaning_inspector') || roleNames.includes('cleaner_inspector')
              const taskPrimaryActions = task.work_record_read_only === true
                ? availableActionsForTask(task, { roleNames, activeRole })
                  .filter(isGuestReadyNotificationStatusAction)
                  .slice(0, 1)
                : primaryActionsForTask(task, { roleNames, activeRole, limit: 2 })
              const renderPrimaryAction = (action: WorkTaskAvailableAction) => {
                const checkedOutVisual = action.id === 'mark_guest_checkout' && !!checkedOutAt
                const localDisabled =
                  (action.id === 'upload_key_photo' && keyPhotoState !== 'missing')
                  || (action.id === 'mark_guest_checkout' && (!token || isHistoricalTask || !!checkedOutPendingMap[task.id]))
                  || ((action.id === 'record_guest_ready_notified' || action.id === 'revoke_guest_ready_notified') && (!token || !!guestReadyPendingMap[task.id]))
                const disabled = !action.enabled || localDisabled
                const label = action.id === 'upload_key_photo'
                  ? (keyPhotoState === 'recorded' ? '钥匙已记录' : keyPhotoState === 'pending_sync' ? '钥匙待同步' : action.label)
                  : action.id === 'mark_guest_checkout' && checkedOutPendingMap[task.id]
                    ? '提交中...'
                    : (action.id === 'record_guest_ready_notified' || action.id === 'revoke_guest_ready_notified') && guestReadyPendingMap[task.id]
                      ? '保存中...'
                    : action.label
                return (
                  <Pressable
                    key={`${action.id}:${action.target || ''}:${action.label}`}
                    testID={`task-action-${task.id}-${action.id}`}
                    onPress={() => {
                      if (disabled) return
                      handleTaskActionPress(task, action)
                    }}
                    disabled={disabled}
                    style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null, checkedOutVisual || disabled ? styles.actionBtnDisabled : null]}
                  >
                    <Text style={[styles.actionText, checkedOutVisual || disabled ? { color: '#6B7280' } : null]}>{label}</Text>
                  </Pressable>
                )
              }
              const personnel = taskPersonnelPresentation(task as any)
              const executorName = personnel.executorName
              const cleanerExecName = personnel.cleanerName || '-'
              const inspectorExecName = isDirectCompleteEligible || isPendingInspectionDecision ? '无' : (personnel.inspectorName || '-')
              const cleanerOrderRaw = (task as any).sort_index_cleaner
              const inspectorOrderRaw = (task as any).sort_index_inspector
              const cleanerOrder = cleanerOrderRaw == null ? null : Number(cleanerOrderRaw)
              const inspectorOrder = inspectorOrderRaw == null ? null : Number(inspectorOrderRaw)
              const cleanerOrderN = Number.isFinite(cleanerOrder) ? cleanerOrder : null
              const inspectorOrderN = Number.isFinite(inspectorOrder) ? inspectorOrder : null
              const sortIndexRaw = (task as any).sort_index
              const sortIndex0 = sortIndexRaw == null ? null : Number(sortIndexRaw)
              const sortIndex = Number.isFinite(sortIndex0 as any) ? (sortIndex0 as number) : null
              const selectedIdx = orderList.indexOf(task.id)
              const selectedMark = selectedIdx >= 0 ? String(selectedIdx + 1) : ''
              const restockItems = Array.isArray((task as any).restock_items) ? ((task as any).restock_items as any[]) : []
              const stayedNightsRaw = (task as any).stayed_nights
              const remainingNightsRaw = (task as any).remaining_nights
              const stayedNights0 = stayedNightsRaw == null ? null : Number(stayedNightsRaw)
              const remainingNights0 = remainingNightsRaw == null ? null : Number(remainingNightsRaw)
              const stayedNights = Number.isFinite(stayedNights0 as any) ? (stayedNights0 as number) : null
              const remainingNights = Number.isFinite(remainingNights0 as any) ? (remainingNights0 as number) : null
              const restockSummary = (() => {
                if (!isInspectionTask) return null
                const parts = restockItems
                  .map((it) => {
                    const label = String(it?.label || it?.item_id || '').trim()
                    if (!label) return null
                    const qty = it?.qty == null ? null : Number(it.qty)
                    return Number.isFinite(qty as any) && qty ? `${label}×${qty}` : label
                  })
                  .filter(Boolean) as string[]
                if (!parts.length) return null
                const head = parts.slice(0, 3).join('、')
                if (parts.length <= 3) return head
                return `${head} 等${parts.length}项`
              })()
              const checkinTimeNote = checkinTimeNoteLabel(task as any)
              const hasCheckout = !!checkoutTime
              const hasCheckin = !!checkinTime
              const turnoverRelationSourceIds = allRelatedSourceIdsFromTask(task)
              const explicitLinkSourceSide = taskType === 'checkout_clean' && hasCheckout && !hasCheckin
                ? 'checkout' as const
                : taskType === 'checkin_clean' && hasCheckin && !hasCheckout
                  ? 'checkin' as const
                  : null
              const taskPropertyId = String(task.property_id || task.property?.id || '').trim()
              const taskBusinessDate = String(task.scheduled_date || (task as any).date || '').slice(0, 10)
              const canOfferExistingTurnoverLink = isManager
                && !!explicitLinkSourceSide
                && turnoverRelationSourceIds.length === 1
                && !!taskPropertyId
                && /^\d{4}-\d{2}-\d{2}$/.test(taskBusinessDate)
              const isLateCheckout = hasCheckout && isLateCheckoutDisplay(task, checkoutTime)
              const isEarlyCheckin = hasCheckin && isEarlyCheckinDisplay(task, checkinTime)
              const isLateCheckin = hasCheckin && isLateCheckinDisplay(task, checkinTime)
              const titleSuffix = cleaningTaskTitleSuffix(task as any)
              const taskCollapsed = collapsedTaskIds[String(task.id)] ?? true
              const addressCopied = copiedFeedbackKey === `address:${task.id}`
              const wifiCopied = copiedFeedbackKey === `wifi:${task.id}`
              const offlineTitleRaw = String(task.title || '').trim()
              const offlineTitleSuffix = isOfflineTask && offlineTitleRaw && (!code || (!offlineTitleRaw.includes(code) && offlineTitleRaw !== code))
                ? offlineTitleRaw
                : ''
              const repairOrDeepCleaningIssue = propertyRepairOrDeepCleaningIssue(task, detailPreview)
              const followupTitle = isPropertyFollowupTask(task) ? propertyFollowupTaskTitle(task) : ''
              const workRecordDate = String(task.work_record_date || '').trim().slice(0, 10)
              const originalScheduledDate = String(task.original_scheduled_date || (task.work_record_visible ? '' : task.scheduled_date) || '').trim().slice(0, 10)
              const workRecordContext = task.work_record_visible === true
                ? [
                    '工作记录',
                    workRecordDate && workRecordDate !== originalScheduledDate ? `记录日 ${workRecordDate}` : null,
                    originalScheduledDate ? `原计划 ${originalScheduledDate}` : null,
                  ].filter(Boolean).join(' · ')
                : ''
              const keyHandoverPendingNotice = getKeyHandoverPendingNotice(task, {
                activeRole,
                managerView: canManagerMode && mode === 'manager',
              })
              const phaseHistoryLines = dailyTaskPhaseHistoryLines(task)
              const isExternalRepair = task.source_type === 'external_maintenance_orders'
              const title2 = isExternalRepair ? String(task.title || '').trim() || '外部维修' : isOfflineTask
                ? [code || '', offlineTitleSuffix].filter(Boolean).join(' ').trim() || offlineTitleRaw || '-'
                : isPropertyFollowupTask(task) && followupTitle
                  ? [code || '', followupTitle || task.title || '任务'].filter(Boolean).join(' · ').trim()
                : `${code || task.title || '-'}${titleSuffix ? ` ${titleSuffix}` : ''}`.trim()
              const keyRequirementTags = resolveKeyRequirementTags(task, { hasCheckout, hasCheckin, isCheckedOut })
              const checkoutSets = keyRequirementTags.checkoutSets
              const checkinSets = keyRequirementTags.checkinSets
              const showCheckout = isCleaningSource && keyRequirementTags.showCheckout
              const showCheckin = isCleaningSource && keyRequirementTags.showCheckin
              const offlineDetail = (() => {
                if (!isOfflineTask) return null
                const s1 = stripPhotoLines(task.summary)
                if (s1) return s1
                const t1 = String(task.title || '').trim()
                if (t1 && (!code || t1 !== code) && t1 !== title2) return t1
                if (!t1) return null
                if (code && t1 === code) return null
                if (t1 === title2) return null
                return t1
              })()
              const standaloneTaskDetail = isOfflineTask
                ? offlineDetail
                : (!isCleaningSource ? propertyFollowupTaskDetail(task, detailPreview) : '')
              const showStandaloneTaskLayout = !isCleaningSource && (isOfflineTask || isPropertyFollowupTask(task) || !!standaloneTaskDetail)
              const standaloneAssigneeName = String((task as any).assignee_name || (task as any).cleaner_name || (task as any).inspector_name || '').trim()
                || (String(task.assignee_id || '').trim() ? String(task.assignee_id || '').trim() : '未分配')
              return (
                <React.Fragment key={task.id}>
                  {shouldRenderDayEndBefore ? (
                    <Pressable
                      onPress={() => openDayEndScreen({
                        taskRoomCodes: dayEndTaskRoomCodes,
                        targetRoles: dayEndViewerRoles,
                        ...((isCleanerSelf || isInspectorSelf) ? {} : { userId: dayEndViewerTarget.userId, userName: dayEndViewerTarget.userName || undefined }),
                      })}
                      style={({ pressed }) => [styles.taskCard, styles.dayEndTaskCard, pressed ? styles.segmentPressed : null]}
                    >
                      <View style={styles.taskTitleRow}>
                        <View style={styles.orderPill}>
                          <Text style={styles.orderPillText}>{dayEndComplete ? '完' : '交'}</Text>
                        </View>
                        <Text style={styles.taskTitle} numberOfLines={1}>日终交接</Text>
                        <View style={[styles.statusPill, dayEndComplete ? styles.statusGreen : styles.statusAmber]}>
                          <Text style={[styles.statusText, dayEndComplete ? styles.statusTextGreen : styles.statusTextAmber]}>
                            {dayEndComplete ? '已提交' : '待交接'}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.summary} numberOfLines={2}>
                        {isCleanerSelf || isInspectorSelf
                          ? (dayEndComplete
                            ? '今天的日终交接已提交，可进入查看详情。'
                            : (dayEndViewerInspectorOnly
                              ? '请拍剩余消耗品并完成 Reject 床品登记。'
                              : (dayEndViewerHasCleaning && dayEndViewerHasInspection
                                ? '请完成备用钥匙、脏床品、剩余消耗品与 Reject 床品登记。'
                                : '请根据今天实际任务完成日终交接。')))
                          : (dayEndViewerTarget.userName
                            ? `查看 ${dayEndViewerTarget.userName} 今日的${dayEndTargetContentLabel(dayEndViewerRoles)}交接记录。`
                            : `查看今日的${dayEndTargetContentLabel(dayEndViewerRoles)}交接记录。`)}
                      </Text>
                      <View style={styles.actionsRow}>
                        <Pressable
                          onPress={() => openDayEndScreen({
                            focus: dayEndViewerInspectorOnly ? 'consumable' : 'key',
                            taskRoomCodes: dayEndTaskRoomCodes,
                            targetRoles: dayEndViewerRoles,
                            ...((isCleanerSelf || isInspectorSelf) ? {} : { userId: dayEndViewerTarget.userId, userName: dayEndViewerTarget.userName || undefined }),
                          })}
                          style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null]}
                        >
                          <Text style={styles.actionText}>{dayEndViewerInspectorOnly ? '上传剩余消耗品' : '上传备用钥匙'}</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => openDayEndScreen({
                            focus: dayEndViewerInspectorOnly ? 'reject' : 'dirty',
                            taskRoomCodes: dayEndTaskRoomCodes,
                            targetRoles: dayEndViewerRoles,
                            ...((isCleanerSelf || isInspectorSelf) ? {} : { userId: dayEndViewerTarget.userId, userName: dayEndViewerTarget.userName || undefined }),
                          })}
                          style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null]}
                        >
                          <Text style={styles.actionText}>{dayEndViewerInspectorOnly ? '登记 Reject床品' : '上传脏床品照片'}</Text>
                        </Pressable>
                      </View>
                    </Pressable>
                  ) : null}
                  {taskSection ? (
                    <View style={styles.taskSectionHeader}>
                      <View
                        style={[
                          styles.taskSectionDot,
                          taskSection.tone === 'danger'
                            ? styles.taskSectionDotDanger
                            : taskSection.tone === 'neutral'
                              ? styles.taskSectionDotNeutral
                              : null,
                        ]}
                      />
                      <Text
                        style={[
                          styles.taskSectionLabel,
                          taskSection.tone === 'danger'
                            ? styles.taskSectionLabelDanger
                            : taskSection.tone === 'neutral'
                              ? styles.taskSectionLabelNeutral
                              : null,
                        ]}
                      >
                        {`${taskSection.label} ${taskSection.count}`}
                      </Text>
                    </View>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`task-card-${task.id}`}
                    onPress={() => {
                    if (reorderMode && isReorderableTask(task)) {
                      setOrderList((prev) => {
                        const exists = prev.includes(task.id)
                        const next = exists ? prev.filter((x) => x !== task.id) : [...prev, task.id]
                        setOrderMarks(Object.fromEntries(next.map((id, idx) => [id, String(idx + 1)])))
                        return next
                      })
                      return
                    }
                    const route = navigationForWorkTaskRolePage({
                      task,
                      fallbackTaskId: task.id,
                      roleNames,
                      isTaskManager: view === 'all' && canTaskManagerView,
                      isTaskInspector: roleNames.includes('cleaning_inspector') || roleNames.includes('cleaner_inspector'),
                    })
                    if (route) props.navigation.navigate(route.screen as any, route.params as any)
                  }}
                    style={({ pressed }) => [styles.taskCard, pressed ? styles.segmentPressed : null]}
                  >
                  <View style={styles.taskHeroRow}>
                    <View style={styles.taskHeroMain}>
                      <View style={styles.taskTitleRow}>
                        <View style={styles.taskTitleMain}>
                          {!isManager && (isReorderableTask(task) || sortIndex != null) ? (
                            <View style={[styles.orderPill, reorderMode && isReorderableTask(task) ? styles.orderPillActive : null]}>
                              <Text style={[styles.orderPillText, reorderMode && isReorderableTask(task) ? styles.orderPillTextActive : null]}>
                                {reorderMode && isReorderableTask(task) ? (selectedMark || '·') : sortIndex == null ? '·' : String(sortIndex)}
                              </Text>
                            </View>
                          ) : null}
                          <Text style={[styles.taskTitle, prefersCompactTaskHeader ? styles.taskTitleCompact : null]} numberOfLines={prefersCompactTaskHeader ? 3 : 2}>
                            {title2}
                          </Text>
                        </View>
                      </View>
                    </View>
                    <View style={[styles.taskHeroAside, prefersCompactTaskHeader ? styles.taskHeroAsideCompact : null]}>
                      <View style={[styles.statusPill, metaStyles.pill]}>
                        <Text style={[styles.statusText, metaStyles.text]}>{meta.text}</Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`task-collapse-${task.id}`}
                        accessibilityHint={taskCollapsed ? '展开任务详情' : '收起任务详情'}
                        onPress={() => toggleTaskCollapsed(String(task.id))}
                        hitSlop={8}
                        style={({ pressed }) => [styles.collapseBtn, pressed ? styles.segmentPressed : null]}
                      >
                        <Text style={styles.collapseBtnText}>{taskCollapsed ? '展开' : '收起'}</Text>
                        <Ionicons name={taskCollapsed ? 'chevron-down' : 'chevron-up'} size={moderateScale(16)} color="#6B7280" />
                      </Pressable>
                    </View>
                  </View>

                  <View style={styles.taskSubRow}>
                    {isExternalRepair ? (
                      <View style={kindTagStyles.container}>
                        <Text style={kindTagStyles.text}>外部维修</Text>
                      </View>
                    ) : isStayoverTask ? (
                      <View style={stayoverTagStyles.container}>
                        <Text style={stayoverTagStyles.text}>入住中清洁</Text>
                      </View>
                    ) : (
                      <>
                        {taskCollapsed && repairOrDeepCleaningIssue ? (
                          <View style={styles.followupIssueInline} testID={`followup-issue-inline-${task.id}`}>
                            <View style={kindTagStyles.container}>
                              <Text style={kindTagStyles.text}>{kind}</Text>
                            </View>
                            <Text style={[styles.primaryDetailText, styles.followupIssueTextLayout, !repairOrDeepCleaningIssue.title && styles.followupIssueMissing]} numberOfLines={2}>
                              {repairOrDeepCleaningIssue.title || '未填写具体事项'}
                            </Text>
                          </View>
                        ) : (
                            <View style={kindTagStyles.container}>
                              <Text style={kindTagStyles.text}>{isKeyHandoverTask || isCheckinSiteExecution ? '检查/挂钥匙' : kind}</Text>
                            </View>
                        )}
                        {showCheckout ? (
                          <View style={checkoutTagStyles.container}>
                            <Text style={checkoutTagStyles.text}>{`请确认已退${Math.max(2, Math.trunc(Number(checkoutSets || 0)))}套钥匙`}</Text>
                          </View>
                        ) : null}
                        {showCheckin ? (
                          <View style={checkinTagStyles.container}>
                            <Text style={checkinTagStyles.text}>{`需挂${checkinSets}套钥匙`}</Text>
                          </View>
                        ) : null}
                        {isLateCheckout ? (
                          <View style={lateCheckoutTagStyles.container}>
                            <Text style={lateCheckoutTagStyles.text}>晚退房</Text>
                          </View>
                        ) : null}
                        {isEarlyCheckin ? (
                          <View style={earlyCheckinTagStyles.container}>
                            <Text style={earlyCheckinTagStyles.text}>早入住</Text>
                          </View>
                        ) : null}
                        {isLateCheckin ? (
                          <View style={earlyCheckinTagStyles.container}>
                            <Text style={earlyCheckinTagStyles.text}>晚入住</Text>
                          </View>
                        ) : null}
                        {showInspectionPlanTag ? (
                          <View style={inspectionPlanTagStyles.container}>
                            <Text style={inspectionPlanTagStyles.text}>{inspectionPlanLabel}</Text>
                          </View>
                        ) : null}
                        {deferredInspectionMerged ? (
                          <View style={taskTagStylePair('info').container}>
                            <Text style={taskTagStylePair('info').text}>是延期检查</Text>
                          </View>
                        ) : null}
                        {inspectionOriginalCheckoutDate && !deferredInspectionMerged ? (
                          <View style={taskTagStylePair('neutral').container}>
                            <Text style={taskTagStylePair('neutral').text}>{`原退房 ${inspectionOriginalCheckoutDate}`}</Text>
                          </View>
                        ) : null}
                        {inspectionAssignmentConflict ? (
                          <View style={taskTagStylePair('danger').container}>
                            <Text style={taskTagStylePair('danger').text}>检查安排冲突</Text>
                          </View>
                        ) : null}
                        {inspectionScopeTag ? (
                          <View style={inspectionScopeTagStyles.container}>
                            <Text style={inspectionScopeTagStyles.text}>{inspectionScopeTag}</Text>
                          </View>
                        ) : null}
                        {!isOfflineTask && urgency ? (
                          <View style={[styles.urgencyPill, urgency.pill]}>
                            <Text style={[styles.urgencyText, urgency.textStyle]}>{urgency.text}</Text>
                          </View>
                        ) : null}
                      </>
                    )}
                    {!isExternalRepair && guestReadyNotification ? (
                      <View style={guestReadyNotificationTagStyles.container}>
                        <Text style={guestReadyNotificationTagStyles.text}>
                          {guestReadyNotification.status === 'notified' ? '已通知客人' : '客人未通知'}
                        </Text>
                      </View>
                    ) : null}
              {!isExternalRepair && guestReadyNotification?.prior_task_notification ? (
                <View style={taskTagStylePair('info').container} testID={`task-prior-guest-ready-${task.id}`}>
                  <Text style={taskTagStylePair('info').text}>
                    {guestReadyNotification.prior_task_notification.status === 'notified' ? '关联前已通知' : '关联前记录已撤销'}
                  </Text>
                </View>
              ) : null}
                  </View>

                  {deferredInspectionMergeDateText ? (
                    <Text style={styles.summary} numberOfLines={2}>{deferredInspectionMergeDateText}</Text>
                  ) : null}

                  {workRecordContext ? (
                    <Text style={styles.summary} numberOfLines={2}>{workRecordContext}</Text>
                  ) : null}

                  {task.inspection_waiting_for_cleaning === true && task.work_record_read_only !== true ? (
                    <View style={taskTagStylePair('pending').container}>
                      <Text style={taskTagStylePair('pending').text}>待清洁提交</Text>
                    </View>
                  ) : null}

                  {keyHandoverPendingNotice ? (
                    <View style={styles.collapsedGuestRequest}>
                      <Ionicons name="information-circle-outline" size={moderateScale(16)} color="#92400E" />
                      <View style={styles.collapsedGuestRequestTextWrap}>
                        <Text style={[styles.collapsedGuestRequestLabel, { color: '#92400E' }]}>挂钥匙已完成</Text>
                        <Text style={styles.collapsedGuestRequestText}>{keyHandoverPendingNotice}</Text>
                      </View>
                    </View>
                  ) : null}

                  {!taskCollapsed && phaseHistoryLines.length ? (
                    <View style={styles.collapsedGuestRequest}>
                      <Ionicons name="git-branch-outline" size={moderateScale(16)} color="#4B5563" />
                      <View style={styles.collapsedGuestRequestTextWrap}>
                        <Text style={styles.collapsedGuestRequestLabel}>阶段记录</Text>
                        {phaseHistoryLines.map((line, phaseIndex) => (
                          <Text key={`${task.id}:phase:${phaseIndex}`} style={styles.collapsedGuestRequestText}>{line}</Text>
                        ))}
                      </View>
                    </View>
                  ) : null}

                  {taskCollapsed && guestSpecialRequest ? (
                    <View style={styles.collapsedGuestRequest}>
                      <Ionicons name="chatbubble-ellipses-outline" size={moderateScale(16)} color="#2563EB" />
                      <View style={styles.collapsedGuestRequestTextWrap}>
                        <Text style={styles.collapsedGuestRequestLabel}>客人需求</Text>
                        <Text style={styles.collapsedGuestRequestText} numberOfLines={2}>
                          {guestSpecialRequest}
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  {inspectionAssignmentConflict ? (
                    <View style={styles.collapsedGuestRequest}>
                      <Ionicons name="alert-circle-outline" size={moderateScale(16)} color="#B91C1C" />
                      <View style={styles.collapsedGuestRequestTextWrap}>
                        <Text style={[styles.collapsedGuestRequestLabel, { color: '#B91C1C' }]}>检查安排需要管理员核对</Text>
                        <Text style={styles.collapsedGuestRequestText}>
                          {`${inspectionConflictParticipants}。不会自动改派或转移检查费。`}
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  {!taskCollapsed && isCleaningSource ? (
                    <>
                      <View style={styles.execCard}>
                        <Text style={styles.execLabel}>执行人员</Text>
                        {personnel.mode === 'execution' ? (
                          <View style={styles.execPeople}>
                            <View style={styles.execPerson}>
                              <View style={styles.execBadgeExecute}>
                                <Text style={styles.execBadgeText}>执</Text>
                              </View>
                              <View style={styles.execPersonText}>
                                <Text style={[styles.execPersonRole, styles.execPersonRoleExecute]}>执行</Text>
                                <Text style={styles.execPersonName} numberOfLines={1}>{executorName || '-'}</Text>
                              </View>
                            </View>
                          </View>
                        ) : (
                          <View style={styles.execPeople}>
                            <View style={styles.execPerson}>
                              <View style={styles.execBadgeClean}>
                                <Text style={styles.execBadgeText}>清</Text>
                              </View>
                              <View style={styles.execPersonText}>
                                <Text style={[styles.execPersonRole, styles.execPersonRoleClean]}>清洁</Text>
                                <Text style={styles.execPersonName} numberOfLines={1}>{cleanerExecName}</Text>
                              </View>
                            </View>
                            <View style={styles.execPerson}>
                              <View style={styles.execBadgeInspect}>
                                <Text style={styles.execBadgeText}>检</Text>
                              </View>
                              <View style={styles.execPersonText}>
                                <Text style={[styles.execPersonRole, styles.execPersonRoleInspect]}>检查</Text>
                                <Text style={styles.execPersonName} numberOfLines={1}>{inspectorExecName}</Text>
                              </View>
                            </View>
                          </View>
                        )}
                        {personnel.mode !== 'execution' && (isManager || isInspectorUser) ? (
                          <View style={styles.execOrderRow}>
                            <Text style={styles.execOrder} numberOfLines={1}>
                              {`清洁顺序：${cleanerOrderN == null ? '-' : String(cleanerOrderN)}`}
                            </Text>
                            <Text style={styles.execOrder} numberOfLines={1}>
                              {`检查顺序：${inspectorOrderN == null ? '-' : String(inspectorOrderN)}`}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      {!isOfflineTask && unitType ? (
                        <View style={styles.detailRowCard}>
                          <View style={[styles.detailIconWrap, styles.detailIconIndigo]}>
                            <Ionicons name="bed-outline" size={moderateScale(18)} color="#6366F1" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>户型</Text>
                            <Text style={styles.unitTypeText}>{unitType}</Text>
                          </View>
                        </View>
                      ) : null}

                      {addr ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={addressCopied ? `address-copied-${task.id}` : `address-copy-${task.id}`}
                          onPress={async () => {
                            try {
                              await Clipboard.setStringAsync(addr)
                              flashCopiedFeedback(`address:${task.id}`)
                              showBanner('已复制', '地址已复制')
                            } catch {
                              showBanner('复制失败', '复制失败')
                            }
                          }}
                          style={({ pressed }) => [styles.detailRowCard, pressed ? styles.segmentPressed : null]}
                        >
                          <View style={[styles.detailIconWrap, styles.detailIconBlue]}>
                            <Ionicons name="location-outline" size={moderateScale(18)} color="#2563EB" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>地址</Text>
                            <Text style={styles.addrText} numberOfLines={2}>
                              {addr}
                            </Text>
                          </View>
                          <View style={[styles.copyAffordance, addressCopied ? styles.copyAffordanceDone : null]}>
                            <Ionicons name={addressCopied ? 'checkmark-circle' : 'copy-outline'} size={moderateScale(18)} color={addressCopied ? '#047857' : '#9CA3AF'} />
                            {addressCopied ? <Text style={styles.copyAffordanceText}>已复制</Text> : null}
                          </View>
                        </Pressable>
                      ) : null}

                      {hasWifiInfo ? (
                        wifiPassword ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={wifiCopied ? `wifi-copied-${task.id}` : `wifi-copy-${task.id}`}
                            onPress={async () => {
                              try {
                                await Clipboard.setStringAsync(wifiPassword)
                                flashCopiedFeedback(`wifi:${task.id}`)
                                showBanner('已复制', 'Wi-Fi 密码已复制')
                              } catch {
                                showBanner('复制失败', '复制失败')
                              }
                            }}
                            style={({ pressed }) => [styles.detailRowCard, styles.detailRowCardAccent, pressed ? styles.segmentPressed : null]}
                          >
                            <View style={[styles.detailIconWrap, styles.detailIconTeal]}>
                              <Ionicons name="wifi-outline" size={moderateScale(18)} color="#0F766E" />
                            </View>
                            <View style={styles.detailRowContent}>
                              <View style={styles.wifiHeaderRow}>
                                <Text style={styles.detailRowLabelTeal}>Wi-Fi</Text>
                                <View style={[styles.copyAffordance, wifiCopied ? styles.copyAffordanceDone : null]}>
                                  <Ionicons name={wifiCopied ? 'checkmark-circle' : 'copy-outline'} size={moderateScale(18)} color={wifiCopied ? '#047857' : '#9CA3AF'} />
                                  {wifiCopied ? <Text style={styles.copyAffordanceText}>已复制</Text> : null}
                                </View>
                              </View>
                              <View
                                testID={`wifi-details-${task.id}`}
                                style={[styles.detailSplitRow, prefersStackedWifiDetails ? styles.wifiDetailsStacked : null]}
                              >
                                <View style={[styles.detailSplitCell, prefersStackedWifiDetails ? styles.wifiDetailCellStacked : null]}>
                                  <Text style={styles.wifiLabel}>名称</Text>
                                  <Text testID={`wifi-name-${task.id}`} style={styles.wifiValue}>{wifiSsid || '-'}</Text>
                                </View>
                                <View style={[styles.detailSplitDivider, styles.detailSplitDividerTeal, prefersStackedWifiDetails ? styles.wifiDividerStacked : null]} />
                                <View style={[styles.detailSplitCell, prefersStackedWifiDetails ? styles.wifiDetailCellStacked : null]}>
                                  <Text style={styles.wifiLabel}>密码</Text>
                                  <Text style={styles.wifiValue} numberOfLines={1}>{wifiPassword || '-'}</Text>
                                </View>
                              </View>
                            </View>
                          </Pressable>
                        ) : (
                          <View style={[styles.detailRowCard, styles.detailRowCardAccent]}>
                            <View style={[styles.detailIconWrap, styles.detailIconTeal]}>
                              <Ionicons name="wifi-outline" size={moderateScale(18)} color="#0F766E" />
                            </View>
                            <View style={styles.detailRowContent}>
                              <Text style={styles.detailRowLabelTeal}>Wi-Fi</Text>
                              <View
                                testID={`wifi-details-${task.id}`}
                                style={[styles.detailSplitRow, prefersStackedWifiDetails ? styles.wifiDetailsStacked : null]}
                              >
                                <View style={[styles.detailSplitCell, prefersStackedWifiDetails ? styles.wifiDetailCellStacked : null]}>
                                  <Text style={styles.wifiLabel}>名称</Text>
                                  <Text testID={`wifi-name-${task.id}`} style={styles.wifiValue}>{wifiSsid || '-'}</Text>
                                </View>
                                <View style={[styles.detailSplitDivider, styles.detailSplitDividerTeal, prefersStackedWifiDetails ? styles.wifiDividerStacked : null]} />
                                <View style={[styles.detailSplitCell, prefersStackedWifiDetails ? styles.wifiDetailCellStacked : null]}>
                                  <Text style={styles.wifiLabel}>密码</Text>
                                  <Text style={styles.wifiValue} numberOfLines={1}>-</Text>
                                </View>
                              </View>
                            </View>
                          </View>
                        )
                      ) : null}

                      <View style={styles.detailRowCard}>
                        <View style={[styles.detailIconWrap, styles.detailIconGreen]}>
                          <Ionicons name="time-outline" size={moderateScale(18)} color="#16A34A" />
                        </View>
                        <View style={styles.detailRowContent}>
                          <Text style={styles.detailRowLabel}>时间</Text>
                          <View style={styles.detailSplitRow}>
                            <View style={styles.detailSplitCell}>
                              <Text style={styles.timeLabel}>退房时间</Text>
                              <Text style={styles.timeValue}>{checkoutTime || '-'}</Text>
                            </View>
                            <View style={styles.detailSplitDivider} />
                            <View style={styles.detailSplitCell}>
                              <Text style={styles.timeLabel}>入住时间</Text>
                              <Text style={styles.timeValue}>{checkinTime || '-'}</Text>
                            </View>
                          </View>
                        </View>
                      </View>

                      {stayedNights != null || remainingNights != null ? (
                        <View style={styles.detailRowCard}>
                          <View style={[styles.detailIconWrap, styles.detailIconBlue]}>
                            <Ionicons name="moon-outline" size={moderateScale(18)} color="#2563EB" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>入住晚数</Text>
                            <View style={styles.detailSplitRow}>
                              <View style={styles.detailSplitCell}>
                                <Text style={styles.timeLabel}>已住晚数</Text>
                                <Text style={styles.timeValue}>{stayedNights == null ? '-' : `${stayedNights}`}</Text>
                              </View>
                              <View style={styles.detailSplitDivider} />
                              <View style={styles.detailSplitCell}>
                                <Text style={styles.timeLabel}>待住晚数</Text>
                                <Text style={styles.timeValue}>{remainingNights == null ? '-' : `${remainingNights}`}</Text>
                              </View>
                            </View>
                          </View>
                        </View>
                      ) : null}

                      <View style={styles.detailRowCard}>
                        <View style={[styles.detailIconWrap, styles.detailIconAmber]}>
                          <Ionicons name="key-outline" size={moderateScale(18)} color="#D97706" />
                        </View>
                        <View style={styles.detailRowContent}>
                          <Text style={styles.detailRowLabel}>门锁密码</Text>
                          <View style={styles.detailSplitRow}>
                            <View style={styles.detailSplitCell}>
                              <Text style={styles.pwLabel}>旧密码</Text>
                              <Text style={styles.pwValue}>{oldCode || '-'}</Text>
                            </View>
                            <View style={styles.detailSplitDivider} />
                            <View style={styles.detailSplitCell}>
                              <Text style={styles.pwLabel}>新密码</Text>
                              <Text style={styles.pwValue}>{newCode || '-'}</Text>
                            </View>
                          </View>
                        </View>
                      </View>

                      {guestSpecialRequest ? (
                        <View style={styles.detailRowCard}>
                          <View style={[styles.detailIconWrap, styles.detailIconBlue]}>
                            <Ionicons name="chatbubble-ellipses-outline" size={moderateScale(18)} color="#2563EB" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>客人需求</Text>
                            <Text style={styles.guestValue} numberOfLines={3}>
                              {guestSpecialRequest}
                            </Text>
                          </View>
                        </View>
                      ) : null}

                      <GuestLuggageCard
                        notice={guestLuggage}
                        token={token}
                        compact
                        showAcknowledge={!isManager && (isCleanerRole(roleNames) || isInspectorUser)}
                        showAcknowledgementSummary={isManager}
                        onChanged={(notice) => patchWorkTaskItem(String(task.id), { guest_luggage: notice } as any)}
                      />

                      {!isOfflineTask ? (
                        guideUrl ? (
                          <Pressable
                            onPress={async () => {
                              try {
                                await Linking.openURL(guideUrl)
                              } catch {
                                showBanner('打开失败', '打开失败')
                              }
                            }}
                            style={({ pressed }) => [styles.detailRowCard, pressed ? styles.segmentPressed : null]}
                          >
                            <View style={[styles.detailIconWrap, styles.detailIconBlue]}>
                              <Ionicons name="open-outline" size={moderateScale(18)} color="#2563EB" />
                            </View>
                            <View style={styles.detailRowContent}>
                              <Text style={styles.detailRowLabel}>入住指南</Text>
                              <Text style={styles.guideText} numberOfLines={1}>
                                查看入住指南
                              </Text>
                            </View>
                            <Ionicons name="chevron-forward" size={moderateScale(18)} color="#9CA3AF" />
                          </Pressable>
                        ) : (
                          <View style={styles.detailRowCard}>
                            <View style={[styles.detailIconWrap, styles.detailIconMuted]}>
                              <Ionicons name="open-outline" size={moderateScale(18)} color="#9CA3AF" />
                            </View>
                            <View style={styles.detailRowContent}>
                              <Text style={styles.detailRowLabel}>入住指南</Text>
                              <Text style={[styles.guideText, { color: '#9CA3AF' }]} numberOfLines={1}>
                                无入住指南，请联系管理员
                              </Text>
                            </View>
                            <Ionicons name="chevron-forward" size={moderateScale(18)} color="#E5E7EB" />
                          </View>
                        )
                      ) : null}
                    </>
                  ) : !taskCollapsed && showStandaloneTaskLayout ? (
                    <>
                      {standaloneTaskDetail ? (
                        <View style={[styles.detailRowCard, styles.detailRowCardPrimary]}>
                          <View style={[styles.detailIconWrap, styles.detailIconIndigo]}>
                            <Ionicons name="document-text-outline" size={moderateScale(18)} color="#4F46E5" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>任务内容</Text>
                            <Text style={styles.primaryDetailText} numberOfLines={repairOrDeepCleaningIssue ? undefined : 4}>
                              {standaloneTaskDetail}
                            </Text>
                          </View>
                        </View>
                      ) : null}

                      {repairOrDeepCleaningIssue?.area ? (
                        <View style={styles.detailRowCard}>
                          <View style={[styles.detailIconWrap, styles.detailIconIndigo]}>
                            <Ionicons name="location-outline" size={moderateScale(18)} color="#4F46E5" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>区域</Text>
                            <Text style={styles.addrText}>{repairOrDeepCleaningIssue.area}</Text>
                          </View>
                        </View>
                      ) : null}

                      <View style={styles.detailRowCard}>
                        <View style={[styles.detailIconWrap, styles.detailIconBlue]}>
                          <Ionicons name="person-outline" size={moderateScale(18)} color="#2563EB" />
                        </View>
                        <View style={styles.detailRowContent}>
                          <Text style={styles.detailRowLabel}>执行人员</Text>
                          <Text style={styles.addrText} numberOfLines={1}>
                            {standaloneAssigneeName}
                          </Text>
                        </View>
                        {sortIndex != null ? (
                          <View style={styles.copyAffordance}>
                            <Text style={styles.copyAffordanceText} numberOfLines={1}>
                              {`执行顺序：${String(sortIndex)}`}
                            </Text>
                          </View>
                        ) : null}
                      </View>

                      {addr ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={addressCopied ? `address-copied-${task.id}` : `address-copy-${task.id}`}
                          onPress={async () => {
                            try {
                              await Clipboard.setStringAsync(addr)
                              flashCopiedFeedback(`address:${task.id}`)
                              showBanner('已复制', '地址已复制')
                            } catch {
                              showBanner('复制失败', '复制失败')
                            }
                          }}
                          style={({ pressed }) => [styles.detailRowCard, pressed ? styles.segmentPressed : null]}
                        >
                          <View style={[styles.detailIconWrap, styles.detailIconMuted]}>
                            <Ionicons name="location-outline" size={moderateScale(18)} color="#6B7280" />
                          </View>
                          <View style={styles.detailRowContent}>
                            <Text style={styles.detailRowLabel}>房源地址</Text>
                            <Text style={styles.addrText} numberOfLines={2}>
                              {addr}
                            </Text>
                          </View>
                          <View style={[styles.copyAffordance, addressCopied ? styles.copyAffordanceDone : null]}>
                            <Ionicons name={addressCopied ? 'checkmark-circle' : 'copy-outline'} size={moderateScale(18)} color={addressCopied ? '#047857' : '#9CA3AF'} />
                            {addressCopied ? <Text style={styles.copyAffordanceText}>已复制</Text> : null}
                          </View>
                        </Pressable>
                      ) : null}
                    </>
                  ) : (
                    <>
                      {!taskCollapsed && !isOfflineTask && addr ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={addressCopied ? `address-copied-${task.id}` : `address-copy-${task.id}`}
                          onPress={async () => {
                            try {
                              await Clipboard.setStringAsync(addr)
                              flashCopiedFeedback(`address:${task.id}`)
                              showBanner('已复制', '地址已复制')
                            } catch {
                              showBanner('复制失败', '复制失败')
                            }
                          }}
                          style={({ pressed }) => [styles.row, pressed ? styles.segmentPressed : null]}
                        >
                          <Ionicons name="location-outline" size={moderateScale(14)} color="#9CA3AF" />
                          <Text style={styles.addr} numberOfLines={2}>
                            {addr}
                          </Text>
                          <View style={[styles.copyAffordance, addressCopied ? styles.copyAffordanceDone : null]}>
                            <Ionicons name={addressCopied ? 'checkmark-circle' : 'copy-outline'} size={moderateScale(14)} color={addressCopied ? '#047857' : '#9CA3AF'} />
                            {addressCopied ? <Text style={styles.copyAffordanceText}>已复制</Text> : null}
                          </View>
                        </Pressable>
                      ) : null}
                    </>
                  )}

                  {checkinTimeNote ? (
                    <View style={styles.row}>
                      <Ionicons name="time-outline" size={moderateScale(14)} color="#9CA3AF" />
                      <Text style={styles.addr} numberOfLines={2}>{checkinTimeNote}</Text>
                    </View>
                  ) : null}

                  {!taskCollapsed && restockSummary ? (
                    <View style={styles.row}>
                      <Ionicons name="cube-outline" size={moderateScale(14)} color="#9CA3AF" />
                      <Text style={styles.addr} numberOfLines={2}>{`待补消耗品：${restockSummary}`}</Text>
                    </View>
                  ) : null}

                  {!taskCollapsed && showSummary && !showStandaloneTaskLayout ? (
                    <Text style={styles.summary} numberOfLines={3}>
                      {detailPreview}
                    </Text>
                  ) : null}

                  {!taskCollapsed && (taskPrimaryActions.length || canOfferExistingTurnoverLink) ? (
                    <View style={styles.actionsRow}>
                      {canOfferExistingTurnoverLink ? (
                        <Pressable
                          testID={`task-action-${task.id}-link-turnover`}
                          onPress={(event) => {
                            event.stopPropagation()
                            void loadExistingTurnoverLink({
                              sourceSide: explicitLinkSourceSide!,
                              sourceTaskId: turnoverRelationSourceIds[0],
                              propertyId: taskPropertyId,
                              propertyCode: code,
                              taskDate: taskBusinessDate,
                            })
                          }}
                          style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null]}
                        >
                          <Text style={styles.actionText}>关联同日周转</Text>
                        </Pressable>
                      ) : null}
                      {taskPrimaryActions.map(renderPrimaryAction)}
                    </View>
                  ) : null}
                  </Pressable>
                  {token && !reorderMode && !taskCollapsed && taskPropertyId && !task.work_record_read_only
                    && String(task.assignee_id || '') === String(user?.id || '')
                    && roleNames.some(role => ['cleaner','cleaning_inspector','cleaner_inspector','maintenance_staff'].includes(role))
                    && !roleNames.includes('customer_service')
                    && ((task.source_type === 'property_maintenance' && task.maintenance_workflow?.available_actions?.includes('executor_complete'))
                      || (task.source_type === 'property_deep_cleaning' && task.deep_cleaning_workflow?.available_actions?.includes('complete'))) ? (
                    <Pressable accessibilityRole="button" style={styles.reorderBtn} onPress={() => {
                      const id = String(task.id)
                      props.navigation.navigate('FeedbackForm',{taskId:id,sourceTaskId:id.startsWith('work_task:') ? id : `work_task:${id}`})
                    }}><Text style={styles.reorderBtnText}>登记其他现场工作</Text></Pressable>
                  ) : null}
                </React.Fragment>
              )
            })}
            {showDayEndCard && dayEndInsertIndex === displayTasks.length ? (
              <Pressable
                onPress={() => openDayEndScreen({
                  taskRoomCodes: dayEndTaskRoomCodes,
                  targetRoles: dayEndViewerRoles,
                  ...((isCleanerSelf || isInspectorSelf) ? {} : { userId: dayEndViewerTarget.userId, userName: dayEndViewerTarget.userName || undefined }),
                })}
                style={({ pressed }) => [styles.taskCard, styles.dayEndTaskCard, pressed ? styles.segmentPressed : null]}
              >
                <View style={styles.taskTitleRow}>
                  <View style={styles.orderPill}>
                    <Text style={styles.orderPillText}>{dayEndComplete ? '完' : '交'}</Text>
                  </View>
                  <Text style={styles.taskTitle} numberOfLines={1}>日终交接</Text>
                  <View style={[styles.statusPill, dayEndComplete ? styles.statusGreen : styles.statusAmber]}>
                    <Text style={[styles.statusText, dayEndComplete ? styles.statusTextGreen : styles.statusTextAmber]}>
                      {dayEndComplete ? '已提交' : '待交接'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.summary} numberOfLines={2}>
                  {isCleanerSelf || isInspectorSelf
                    ? (dayEndComplete
                      ? '今天的日终交接已提交，可进入查看详情。'
                      : (dayEndViewerInspectorOnly
                        ? '请拍剩余消耗品并完成 Reject 床品登记。'
                        : (dayEndViewerHasCleaning && dayEndViewerHasInspection
                          ? '请完成备用钥匙、脏床品、剩余消耗品与 Reject 床品登记。'
                          : '请根据今天实际任务完成日终交接。')))
                    : (dayEndViewerTarget.userName
                      ? `查看 ${dayEndViewerTarget.userName} 今日的${dayEndTargetContentLabel(dayEndViewerRoles)}交接记录。`
                      : `查看今日的${dayEndTargetContentLabel(dayEndViewerRoles)}交接记录。`)}
                </Text>
                <View style={styles.actionsRow}>
                  <Pressable
                    onPress={() => openDayEndScreen({
                      focus: dayEndViewerInspectorOnly ? 'consumable' : 'key',
                      taskRoomCodes: dayEndTaskRoomCodes,
                      targetRoles: dayEndViewerRoles,
                      ...((isCleanerSelf || isInspectorSelf) ? {} : { userId: dayEndViewerTarget.userId, userName: dayEndViewerTarget.userName || undefined }),
                    })}
                    style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null]}
                  >
                    <Text style={styles.actionText}>{dayEndViewerInspectorOnly ? '上传剩余消耗品' : '上传备用钥匙'}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => openDayEndScreen({
                      focus: dayEndViewerInspectorOnly ? 'reject' : 'dirty',
                      taskRoomCodes: dayEndTaskRoomCodes,
                      targetRoles: dayEndViewerRoles,
                      ...((isCleanerSelf || isInspectorSelf) ? {} : { userId: dayEndViewerTarget.userId, userName: dayEndViewerTarget.userName || undefined }),
                    })}
                    style={({ pressed }) => [styles.actionBtn, pressed ? styles.segmentPressed : null]}
                  >
                    <Text style={styles.actionText}>{dayEndViewerInspectorOnly ? '登记 Reject床品' : '上传脏床品照片'}</Text>
                  </Pressable>
                </View>
              </Pressable>
            ) : null}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F6F7FB' },
  header: {
    minHeight: moderateScale(60),
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: hairline(),
    borderBottomColor: '#EEF0F6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
  },
  hello: { flex: 1, minWidth: 0, flexShrink: 1, fontSize: moderateScale(20), fontWeight: '800', color: '#111827' },
  helloName: { fontSize: moderateScale(20), fontWeight: '800', color: '#111827' },
  avatar: {
    width: moderateScale(36),
    height: moderateScale(36),
    borderRadius: moderateScale(18),
    overflow: 'hidden',
    backgroundColor: '#111827',
  },
  avatarImg: { width: '100%', height: '100%', backgroundColor: '#0B0F17' },
  avatarFallback: { flex: 1, backgroundColor: '#0B0F17', alignItems: 'center', justifyContent: 'center' },
  avatarFallbackText: { color: '#FFFFFF', fontWeight: '900', fontSize: 13 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 },
  banner: { marginBottom: 12, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 12, borderWidth: hairline(), borderColor: '#EEF0F6', flexDirection: 'row', alignItems: 'center', gap: 10 },
  bannerTextWrap: { flex: 1, minWidth: 0 },
  bannerTitle: { fontWeight: '900', color: '#111827' },
  bannerMsg: { marginTop: 2, color: '#6B7280', fontWeight: '700' },
  dayEndOverviewCard: { marginTop: 10, backgroundColor: '#F8FBFF', borderRadius: 18, padding: 14, borderWidth: hairline(), borderColor: '#DCEAFE', flexDirection: 'row', alignItems: 'center', gap: 12 },
  dayEndOverviewIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#EAF2FF', alignItems: 'center', justifyContent: 'center' },
  dayEndOverviewBody: { flex: 1, minWidth: 0 },
  dayEndOverviewMeta: { alignSelf: 'flex-start', paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: '#EAF2FF', alignItems: 'center', justifyContent: 'center' },
  dayEndOverviewMetaText: { fontSize: 11, fontWeight: '900', color: '#2563EB' },
  dayEndOverviewTitle: { marginTop: 6, fontWeight: '900', fontSize: 15, color: '#111827' },
  dayEndOverviewMsg: { marginTop: 4, color: '#4B5563', fontWeight: '700', lineHeight: 18 },
  dayEndOverviewArrow: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#EAF2FF', alignItems: 'center', justifyContent: 'center' },
  staffProgressCard: { marginTop: 10, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, borderWidth: hairline(), borderColor: '#E5E7EB', gap: 12 },
  staffProgressHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderRadius: 14 },
  staffProgressHeaderMain: { flex: 1, minWidth: 0 },
  staffProgressTitle: { fontSize: 15, fontWeight: '900', color: '#111827' },
  staffProgressHint: { fontSize: 12, fontWeight: '700', color: '#6B7280' },
  staffProgressList: { gap: 10 },
  staffProgressItem: { borderRadius: 14, borderWidth: hairline(), borderColor: '#E5E7EB', backgroundColor: '#F9FAFB', padding: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  staffProgressMain: { flex: 1, minWidth: 0, gap: 4 },
  staffProgressNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  staffProgressName: { fontSize: 14, fontWeight: '900', color: '#111827' },
  staffProgressMeta: { fontSize: 11, fontWeight: '800', color: '#2563EB', backgroundColor: '#EAF2FF', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  staffProgressLine: { fontSize: 12, lineHeight: 18, fontWeight: '700', color: '#4B5563' },
  staffProgressEmpty: { fontSize: 13, lineHeight: 20, fontWeight: '700', color: '#6B7280' },
  staffProgressStatusPill: { minWidth: 58, height: 28, borderRadius: 14, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  staffProgressStatusText: { fontSize: 11, fontWeight: '900' },
  staffProgressStatusGray: { backgroundColor: '#E5E7EB' },
  staffProgressStatusGreen: { backgroundColor: '#DCFCE7' },
  staffProgressStatusAmber: { backgroundColor: '#FEF3C7' },
  staffProgressStatusTextGray: { color: '#6B7280' },
  staffProgressStatusTextGreen: { color: '#166534' },
  staffProgressStatusTextAmber: { color: '#92400E' },
  dayEndCard: { marginBottom: 12, backgroundColor: '#F8FBFF', borderRadius: 18, padding: 14, borderWidth: hairline(), borderColor: '#DCEAFE', flexDirection: 'row', alignItems: 'center', gap: 12 },
  dayEndTitle: { fontWeight: '900', color: '#111827' },
  dayEndTaskCard: { backgroundColor: '#F8FBFF', borderColor: '#DCEAFE' },
  dayEndMsg: { marginTop: 4, color: '#4B5563', fontWeight: '700' },
  warehouseKeyCard: { marginTop: 10, backgroundColor: '#F0FDF4', borderRadius: 18, padding: 14, borderWidth: hairline(), borderColor: '#BBF7D0' },
  warehouseKeyHeader: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  warehouseKeyHeaderMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  warehouseKeyIcon: { width: 26, height: 26, borderRadius: 13, borderWidth: hairline(), borderColor: '#A7F3D0', backgroundColor: '#D1FAE5', alignItems: 'center', justifyContent: 'center' },
  warehousePhoneRow: { marginTop: 8, minHeight: 34, borderRadius: 12, backgroundColor: '#DCFCE7', paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  warehousePhoneText: { flex: 1, minWidth: 0, color: '#065F46', fontSize: moderateScale(12), fontWeight: '900' },
  warehouseCallBtn: { minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 10, backgroundColor: '#047857', alignItems: 'center', justifyContent: 'center' },
  warehouseCallText: { color: '#FFFFFF', fontSize: moderateScale(11), fontWeight: '900' },
  warehouseKeyMeta: { marginTop: 6, color: '#047857', fontSize: moderateScale(12), fontWeight: '800', lineHeight: moderateScale(17) },
  warehouseRefresh: { alignSelf: 'flex-start', marginTop: 10, minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 12, backgroundColor: '#DCFCE7', flexDirection: 'row', alignItems: 'center', gap: 6 },
  warehouseRefreshText: { color: '#047857', fontSize: moderateScale(12), fontWeight: '900' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(17, 24, 39, 0.42)', justifyContent: 'center', padding: 18 },
  taskDiagnosticsModal: { maxHeight: '82%', backgroundColor: '#FFFFFF', borderRadius: 18, padding: 16, gap: 10 },
  taskDiagnosticsTitle: { color: '#111827', fontSize: moderateScale(18), fontWeight: '900' },
  taskDiagnosticsPrivacy: { color: '#6B7280', fontSize: moderateScale(12), lineHeight: moderateScale(18) },
  taskDiagnosticsScroll: { maxHeight: 420, borderWidth: hairline(), borderColor: '#E5E7EB', borderRadius: 12, backgroundColor: '#F9FAFB' },
  taskDiagnosticsScrollContent: { padding: 12 },
  taskDiagnosticsText: { color: '#1F2937', fontSize: moderateScale(11), lineHeight: moderateScale(17), fontFamily: 'monospace' },
  taskDiagnosticsActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  taskDiagnosticsButton: { minHeight: layoutTokens.button.height, minWidth: 108, borderRadius: 12, backgroundColor: '#111827', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  taskDiagnosticsButtonText: { color: '#FFFFFF', fontSize: moderateScale(13), fontWeight: '900' },
  taskDiagnosticsCloseButton: { backgroundColor: '#F3F4F6', borderWidth: hairline(), borderColor: '#D1D5DB' },
  taskDiagnosticsCloseButtonText: { color: '#374151' },
  taskDiagnosticsLink: { minHeight: layoutTokens.button.height, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  taskDiagnosticsLinkText: { color: '#2563EB', fontSize: moderateScale(12), fontWeight: '800' },
  transferModal: { maxHeight: '78%', backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14 },
  transferHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  transferTitle: { flex: 1, minWidth: 0, fontSize: moderateScale(17), lineHeight: moderateScale(22), fontWeight: '900', color: '#111827' },
  transferClose: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  transferNote: { marginTop: 12, minHeight: 42, borderRadius: 12, backgroundColor: '#F9FAFB', borderWidth: hairline(), borderColor: '#E5E7EB', paddingHorizontal: 12, color: '#111827', fontWeight: '800' },
  transferList: { marginTop: 12 },
  transferOption: { minHeight: 58, borderRadius: 14, backgroundColor: '#F9FAFB', borderWidth: hairline(), borderColor: '#EEF0F6', padding: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  transferAvatar: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#047857', alignItems: 'center', justifyContent: 'center' },
  transferAvatarText: { color: '#FFFFFF', fontWeight: '900', fontSize: 12 },
  transferOptionBody: { flex: 1, minWidth: 0 },
  transferOptionName: { color: '#111827', fontWeight: '900', fontSize: moderateScale(14), lineHeight: moderateScale(18) },
  transferOptionRole: { marginTop: 2, color: '#6B7280', fontWeight: '700', fontSize: moderateScale(12), lineHeight: moderateScale(16) },
  createTaskModal: { width: '100%', maxHeight: '86%', flexShrink: 1, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14 },
  createTaskBody: { marginTop: 12, minHeight: 0, flexGrow: 0, flexShrink: 1 },
  createTaskBodyContent: { gap: 12, paddingBottom: QUICK_CREATE_SCROLL_BOTTOM_SPACE },
  createHeaderActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  createKeyboardDismiss: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  createKeyboardDismissText: { color: '#1D4ED8', fontSize: moderateScale(11), fontWeight: '900' },
  createModeRow: { marginTop: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  createModeBtn: { flexGrow: 1, minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 12, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  createModeBtnOn: { backgroundColor: '#DBEAFE', borderWidth: hairline(), borderColor: '#93C5FD' },
  createModeText: { color: '#6B7280', fontSize: moderateScale(12), fontWeight: '900' },
  createModeTextOn: { color: '#1D4ED8' },
  createField: { gap: 6 },
  createLabel: { color: '#4B5563', fontSize: moderateScale(12), fontWeight: '900' },
  createInput: { minHeight: 42, borderRadius: 12, backgroundColor: '#F9FAFB', borderWidth: hairline(), borderColor: '#E5E7EB', paddingHorizontal: 12, color: '#111827', fontWeight: '800' },
  createSelect: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  createSelectText: { flex: 1, minWidth: 0, color: '#111827', fontWeight: '800' },
  createSelectPlaceholder: { color: '#9CA3AF' },
  createTextArea: { minHeight: 82, paddingTop: 10, textAlignVertical: 'top' },
  createHint: { color: '#9CA3AF', fontSize: moderateScale(12), fontWeight: '700', lineHeight: moderateScale(17) },
  existingTurnoverLinkBody: { paddingVertical: 14, gap: 12 },
  createSubmitBtn: { marginTop: 12, minHeight: layoutTokens.button.height, borderRadius: layoutTokens.button.radius, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0 },
  propertySuggestList: { marginTop: 2, borderRadius: 12, overflow: 'hidden', borderWidth: hairline(), borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  propertySuggestItem: { minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, justifyContent: 'center', borderBottomWidth: hairline(), borderBottomColor: '#F3F4F6' },
  propertySuggestText: { color: '#111827', fontSize: moderateScale(13), fontWeight: '800' },
  createAssigneeList: { height: 190, marginTop: 2, borderRadius: 12, overflow: 'hidden', borderWidth: hairline(), borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  createAssigneeScroll: { flex: 1 },
  createAssigneeScrollContent: { paddingVertical: 2 },
  createAssigneeItem: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderBottomWidth: hairline(), borderBottomColor: '#F3F4F6' },
  createAssigneeItemOn: { backgroundColor: '#EFF6FF' },
  createAssigneeName: { color: '#111827', fontSize: moderateScale(13), fontWeight: '900' },
  createAssigneeEmpty: { padding: 12, color: '#9CA3AF', fontSize: moderateScale(12), fontWeight: '700' },
  searchWrap: { marginTop: 10, height: 44, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: hairline(), borderColor: '#EEF0F6', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchInput: { flex: 1, minWidth: 0, height: 44, color: '#111827', fontWeight: '800' },
  searchClear: { minHeight: 44, width: 44, alignItems: 'center', justifyContent: 'center' },

  segmentWrap: { backgroundColor: '#F2F4F8', borderRadius: 14, padding: 8 },
  segment: { flexDirection: 'row', gap: 8 },
  segmentWrapResponsive: { flexWrap: 'wrap' },
  segmentItem: { flex: 1, minHeight: layoutTokens.button.height, paddingVertical: 0, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  segmentItemResponsive: { flexBasis: 96 },
  segmentItemActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  segmentPressed: { opacity: 0.92 },
  segmentText: { fontSize: moderateScale(14), fontWeight: '700', color: '#9CA3AF' },
  segmentTextActive: { color: '#111827' },

  weekPager: { marginTop: 14 },
  weekPage: { flexDirection: 'row', gap: 10, paddingRight: 2 },
  weekRow: { gap: 10, marginTop: 14, paddingRight: 2 },
  weekCard: { width: moderateScale(72) },
  weekCardFlex: { flex: 1, width: 0 },
  weekCardInner: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    minHeight: moderateScale(96),
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: hairline(),
    borderColor: '#EEF0F6',
  },
  dateCardSelected: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  dateDow: { fontSize: moderateScale(12), fontWeight: '800', color: '#6B7280' },
  dateDowSelected: { color: '#FFFFFF', opacity: 0.95 },
  dateDay: { marginTop: 4, fontSize: moderateScale(18), fontWeight: '900', color: '#111827' },
  dateDaySelected: { color: '#FFFFFF' },
  dateDot: { marginTop: 6, width: 6, height: 6, borderRadius: 3, backgroundColor: '#2563EB' },
  dateDotSelected: { backgroundColor: '#FFFFFF' },
  dateDotOn: { backgroundColor: '#2563EB' },
  dateDotHidden: { opacity: 0 },

  monthWrap: { marginTop: 14 },
  monthNavRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 10 },
  monthNavBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, minHeight: 44, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: hairline(), borderColor: '#EEF0F6' },
  monthNavBtnText: { fontWeight: '900', color: '#111827', fontSize: 12 },
  monthTitle: { fontWeight: '900', color: '#111827' },
  monthHeader: { flexDirection: 'row', paddingHorizontal: 4, marginBottom: 8 },
  monthHeaderText: { width: '14.2857%', textAlign: 'center', color: '#9CA3AF', fontWeight: '900', fontSize: 11 },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  monthCell: { width: '14.2857%', paddingVertical: 6, paddingHorizontal: 4 },
  monthCellInner: {
    minHeight: moderateScale(52),
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: hairline(),
    borderColor: '#EEF0F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthCellOut: { backgroundColor: '#F9FAFB', borderColor: '#EEF0F6' },
  monthCellSelected: { backgroundColor: '#2563EB', borderColor: '#2563EB' },
  monthDay: { fontSize: 13, fontWeight: '900', color: '#111827' },
  monthDaySelected: { color: '#FFFFFF' },
  monthDayOut: { color: '#9CA3AF' },
  monthDot: { marginTop: 4, width: 5, height: 5, borderRadius: 2.5, backgroundColor: '#2563EB' },
  monthDotSelected: { backgroundColor: '#FFFFFF' },
  monthDotOn: { backgroundColor: '#2563EB' },
  monthDotOut: { backgroundColor: '#9CA3AF' },
  monthDotHidden: { opacity: 0 },

  sectionHeader: { marginTop: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  sectionTitle: { flexShrink: 1, minWidth: 0, fontSize: moderateScale(14), fontWeight: '800', color: '#6B7280' },
  sectionCount: { flexShrink: 1, fontSize: moderateScale(12), fontWeight: '700', color: '#9CA3AF' },
  sectionRight: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, flexWrap: 'wrap', justifyContent: 'flex-end' },
  viewSegment: { flexDirection: 'row', gap: 6, backgroundColor: '#F2F4F8', borderRadius: 14, padding: 4 },
  viewSegmentItem: { minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  viewSegmentItemActive: { backgroundColor: '#FFFFFF' },
  viewSegmentText: { fontSize: moderateScale(12), fontWeight: '800', color: '#6B7280' },
  viewSegmentTextActive: { color: '#111827' },
  addTaskBtn: { minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 11, backgroundColor: '#2563EB', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  addTaskBtnText: { fontSize: moderateScale(12), fontWeight: '900', color: '#FFFFFF' },
  reorderBtn: { minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 10, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  reorderBtnDisabled: { backgroundColor: '#E5E7EB' },
  reorderBtnText: { fontSize: moderateScale(12), fontWeight: '900', color: '#111827' },

  cacheHintCard: { marginTop: 10, backgroundColor: '#EFF6FF', borderRadius: 16, padding: 14, borderWidth: hairline(), borderColor: '#DBEAFE', gap: 6 },
  cacheHintHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  cacheHintTitle: { fontSize: moderateScale(12), fontWeight: '900', color: '#2563EB' },
  cacheHintMeta: { fontSize: moderateScale(11), fontWeight: '700', color: '#4B5563' },
  cacheHintText: { color: '#1D4ED8', fontWeight: '800' },
  emptyCard: { marginTop: 10, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18, borderWidth: hairline(), borderColor: '#EEF0F6' },
  emptyText: { color: '#9CA3AF', fontWeight: '800' },
  emptyRetryBtn: { marginTop: 12, minHeight: layoutTokens.button.height, paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0, borderRadius: 12, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  emptyRetryText: { color: '#FFFFFF', fontWeight: '900' },

  taskSectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 2, paddingTop: 4 },
  taskSectionDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#2563EB' },
  taskSectionDotDanger: { backgroundColor: '#EF4444' },
  taskSectionDotNeutral: { backgroundColor: '#9CA3AF' },
  taskSectionLabel: { color: '#1D4ED8', fontSize: moderateScale(13), fontWeight: '900' },
  taskSectionLabelDanger: { color: '#B91C1C' },
  taskSectionLabelNeutral: { color: '#6B7280' },
  taskCard: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 16, borderWidth: hairline(), borderColor: '#E8EDF5', shadowColor: '#0F172A', shadowOpacity: 0.04, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  taskHeroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  taskHeroMain: { flex: 1, minWidth: 0 },
  taskTitleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  taskTitleRowCompact: { flexDirection: 'column', alignItems: 'stretch' },
  taskTitleMain: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, flex: 1, minWidth: 0 },
  taskTitleMainCompact: { width: '100%' },
  taskTitle: { flex: 1, minWidth: 0, flexShrink: 1, fontSize: moderateScale(17), lineHeight: moderateScale(22), fontWeight: '900', color: '#111827' },
  followupIssueInline: { width: '100%', flexDirection: 'row', alignItems: 'center', gap: 8 },
  followupIssueTextLayout: { flex: 1, minWidth: 0, marginTop: 0 },
  followupIssueMissing: { color: '#64748B', fontWeight: '400' },
  taskTitleCompact: { fontSize: moderateScale(16), lineHeight: moderateScale(21) },
  taskHeroMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  taskHeroAside: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, flexShrink: 0, flexWrap: 'nowrap', alignSelf: 'flex-start' },
  taskHeroAsideCompact: { gap: 6 },
  collapseBtn: { minHeight: layoutTokens.button.height, minWidth: 72, paddingHorizontal: 12, paddingVertical: 0, borderRadius: 18, backgroundColor: '#F8FAFC', borderWidth: hairline(), borderColor: '#E5E7EB', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, flexShrink: 0, alignSelf: 'center' },
  collapseBtnText: { color: '#6B7280', fontSize: moderateScale(12), fontWeight: '800' },
  collapsedGuestRequest: { marginTop: 10, borderRadius: 14, backgroundColor: '#EFF6FF', borderWidth: hairline(), borderColor: '#BFDBFE', paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  collapsedGuestRequestTextWrap: { flex: 1, minWidth: 0 },
  collapsedGuestRequestLabel: { color: '#1D4ED8', fontSize: moderateScale(11), fontWeight: '800' },
  collapsedGuestRequestText: { marginTop: 2, color: '#111827', fontSize: moderateScale(13), lineHeight: moderateScale(18), fontWeight: '700' },
  orderPill: { width: 26, height: 26, borderRadius: 13, borderWidth: hairline(), borderColor: '#DBEAFE', backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' },
  orderPillActive: { borderColor: '#2563EB', backgroundColor: '#2563EB' },
  orderPillText: { fontSize: 12, fontWeight: '900', color: '#2563EB' },
  orderPillTextActive: { color: '#FFFFFF' },
  orderInput: { width: 44, height: 30, borderRadius: 10, borderWidth: hairline(), borderColor: '#D1D5DB', paddingHorizontal: 8, fontWeight: '900', color: '#111827', textAlign: 'center' },
  statusPill: { minHeight: 36, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 18, alignItems: 'center', justifyContent: 'center', flexShrink: 0, alignSelf: 'center' },
  statusText: { fontSize: 12, fontWeight: '900', lineHeight: 16, textAlign: 'center' },
  statusBlue: { backgroundColor: TASK_TONE_COLORS.normal.bg },
  statusAmber: { backgroundColor: TASK_TONE_COLORS.pending.bg },
  statusGreen: { backgroundColor: TASK_TONE_COLORS.success.bg },
  statusPurple: { backgroundColor: TASK_TONE_COLORS.special.bg },
  statusGray: { backgroundColor: TASK_TONE_COLORS.neutral.bg },
  statusTextBlue: { color: TASK_TONE_COLORS.normal.text },
  statusTextAmber: { color: TASK_TONE_COLORS.pending.text },
  statusTextGreen: { color: TASK_TONE_COLORS.success.text },
  statusTextPurple: { color: TASK_TONE_COLORS.special.text },
  statusTextGray: { color: TASK_TONE_COLORS.neutral.text },
  taskSubRow: { marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tagNormal: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.normal.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.normal.border, alignItems: 'center', justifyContent: 'center' },
  tagNormalText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.normal.text },
  tagSpecial: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.special.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.special.border, alignItems: 'center', justifyContent: 'center' },
  tagSpecialText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.special.text },
  tagPending: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.pending.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.pending.border, alignItems: 'center', justifyContent: 'center' },
  tagPendingText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.pending.text },
  tagDanger: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.danger.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.danger.border, alignItems: 'center', justifyContent: 'center' },
  tagDangerText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.danger.text },
  tagSuccess: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.success.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.success.border, alignItems: 'center', justifyContent: 'center' },
  tagSuccessText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.success.text },
  tagInfo: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.info.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.info.border, alignItems: 'center', justifyContent: 'center' },
  tagInfoText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.info.text },
  urgencyPill: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, borderWidth: hairline(), alignItems: 'center', justifyContent: 'center' },
  urgencyText: { fontSize: 11, fontWeight: '900' },
  urgencyUrgent: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
  urgencyUrgentText: { color: '#B91C1C' },
  urgencyHigh: { backgroundColor: '#FFF7ED', borderColor: '#FDBA74' },
  urgencyHighText: { color: '#C2410C' },
  urgencyMedium: { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' },
  urgencyMediumText: { color: '#1D4ED8' },
  urgencyLow: { backgroundColor: '#F3F4F6', borderColor: '#D1D5DB' },
  urgencyLowText: { color: '#4B5563' },
  tagGray: { paddingHorizontal: 10, minHeight: 24, paddingVertical: 4, borderRadius: 12, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  tagGrayText: { fontSize: 11, fontWeight: '800', color: '#6B7280' },
  row: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  addr: { flex: 1, minWidth: 0, flexShrink: 1, color: '#6B7280', fontSize: moderateScale(13), fontWeight: '600' },
  linkInline: { flex: 1, minWidth: 0, flexShrink: 1, color: '#2563EB', fontSize: moderateScale(13), fontWeight: '800' },
  execCard: { marginTop: 14, padding: 14, borderRadius: 18, backgroundColor: '#F8FAFC', borderWidth: hairline(), borderColor: '#E5E7EB', gap: 10 },
  execLabel: { color: '#6B7280', fontWeight: '700', fontSize: moderateScale(12) },
  execPeople: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  execPerson: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 128, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: hairline(), borderColor: '#E5E7EB' },
  execBadgeClean: { width: 36, height: 36, borderRadius: 18, flexShrink: 0, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center' },
  execBadgeInspect: { width: 36, height: 36, borderRadius: 18, flexShrink: 0, backgroundColor: '#7C3AED', alignItems: 'center', justifyContent: 'center' },
  execBadgeExecute: { width: 36, height: 36, borderRadius: 18, flexShrink: 0, backgroundColor: '#0F766E', alignItems: 'center', justifyContent: 'center' },
  execBadgeText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  execPersonText: { flex: 1, minWidth: 0 },
  execPersonRole: { fontWeight: '800', fontSize: moderateScale(11), lineHeight: moderateScale(15) },
  execPersonRoleClean: { color: '#2563EB' },
  execPersonRoleInspect: { color: '#7C3AED' },
  execPersonRoleExecute: { color: '#0F766E' },
  execPersonName: { minWidth: 0, flexShrink: 1, color: '#111827', fontWeight: '800', fontSize: moderateScale(13), lineHeight: moderateScale(18) },
  execOrderRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, columnGap: 16, paddingHorizontal: 4 },
  execOrder: { flexGrow: 1, flexBasis: 120, color: '#6B7280', fontWeight: '600', fontSize: moderateScale(11), lineHeight: moderateScale(16) },
  detailRowCard: { marginTop: 14, borderRadius: 16, backgroundColor: '#F8FAFC', borderWidth: hairline(), borderColor: '#E5E7EB', paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 12, minWidth: 0 },
  detailRowCardPrimary: { backgroundColor: '#EEF2FF', borderColor: '#C7D2FE' },
  detailRowCardAccent: { backgroundColor: '#F0FDFA', borderColor: '#99F6E4' },
  detailIconWrap: { width: moderateScale(34), height: moderateScale(34), borderRadius: moderateScale(17), alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  detailIconBlue: { backgroundColor: '#DBEAFE' },
  detailIconIndigo: { backgroundColor: '#EEF2FF' },
  detailIconTeal: { backgroundColor: '#CCFBF1' },
  detailIconGreen: { backgroundColor: '#DCFCE7' },
  detailIconAmber: { backgroundColor: '#FEF3C7' },
  detailIconMuted: { backgroundColor: '#F3F4F6' },
  detailRowContent: { flex: 1, minWidth: 0 },
  detailRowLabel: { color: '#9CA3AF', fontWeight: '700', fontSize: moderateScale(12) },
  detailRowLabelTeal: { color: '#0F766E', fontWeight: '700', fontSize: moderateScale(12) },
  detailSplitRow: { marginTop: 6, flexDirection: 'row', alignItems: 'stretch', gap: 12, minWidth: 0 },
  detailSplitCell: { flex: 1, minWidth: 0 },
  detailSplitDivider: { width: hairline(), alignSelf: 'stretch', backgroundColor: '#E5E7EB' },
  detailSplitDividerTeal: { backgroundColor: '#99F6E4' },
  unitTypeText: { flexShrink: 1, color: '#111827', fontSize: moderateScale(13), fontWeight: '600' },
  addrText: { color: '#111827', fontSize: moderateScale(13), fontWeight: '600', lineHeight: moderateScale(19) },
  copyAffordance: { minHeight: layoutTokens.button.height, paddingHorizontal: 12, paddingVertical: 0, borderRadius: 999, borderWidth: hairline(), borderColor: '#E5E7EB', backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, flexShrink: 0 },
  copyAffordanceDone: { borderColor: '#A7F3D0', backgroundColor: '#ECFDF5' },
  copyAffordanceText: { color: '#047857', fontSize: moderateScale(11), fontWeight: '900' },
  wifiHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, minWidth: 0 },
  wifiDetailsStacked: { flexDirection: 'column', gap: 8 },
  wifiDetailCellStacked: { flexGrow: 0, flexBasis: 'auto', width: '100%' },
  wifiDividerStacked: { width: '100%', height: hairline() },
  wifiLabel: { color: '#0F766E', fontWeight: '700', fontSize: moderateScale(12) },
  wifiValue: { marginTop: 2, minWidth: 0, flexShrink: 1, color: '#111827', fontWeight: '600', fontSize: moderateScale(13), lineHeight: moderateScale(19) },
  timeLabel: { color: '#9CA3AF', fontWeight: '600', fontSize: moderateScale(12) },
  timeValue: { marginTop: 2, color: '#111827', fontWeight: '600', fontSize: moderateScale(13) },
  pwLabel: { color: '#9CA3AF', fontWeight: '600', fontSize: moderateScale(12) },
  pwValue: { marginTop: 2, color: '#111827', fontWeight: '600', fontSize: moderateScale(13) },
  primaryDetailText: { marginTop: 4, color: '#111827', fontWeight: '800', fontSize: moderateScale(14), lineHeight: moderateScale(20) },
  guestValue: { marginTop: 4, color: '#111827', fontWeight: '600', fontSize: moderateScale(13), lineHeight: moderateScale(19) },
  guideText: { flex: 1, minWidth: 0, color: '#2563EB', fontWeight: '600', fontSize: moderateScale(13) },
  pwRow: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  pwText: { flex: 1, color: '#6B7280', fontSize: moderateScale(13), fontWeight: '700' },
  summary: { marginTop: 10, color: '#374151', fontWeight: '700', lineHeight: 18 },
  actionsRow: { marginTop: 12, flexDirection: 'row', gap: 10, flexWrap: 'wrap', alignItems: 'stretch' },
  actionBtn: { flex: 1, flexGrow: 1, flexShrink: 1, minWidth: 128, minHeight: layoutTokens.button.height, borderRadius: layoutTokens.button.radius, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: layoutTokens.button.horizontalPadding, paddingVertical: 0 },
  actionBtnDisabled: { backgroundColor: '#E5E7EB' },
  actionText: { flexShrink: 1, fontWeight: '900', color: '#FFFFFF', fontSize: 12, lineHeight: 16, textAlign: 'center' },
})
