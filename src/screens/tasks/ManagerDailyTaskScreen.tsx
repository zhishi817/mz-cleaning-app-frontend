import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { ResizeMode, Video } from 'expo-av'
import * as ImagePicker from 'expo-image-picker'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { API_BASE_URL } from '../../config/env'
import { effectiveInspectionMode, inspectionModeLabel, isSelfCompleteMode, isStayoverTaskType } from '../../lib/cleaningInspection'
import { checkinTimeDisplayPatch, cleaningSummaryWithCheckinAuthority, hasActualCheckinTask } from '../../lib/cleaningCheckinDisplay'
import {
  changeGuestReadyNotification,
  deleteGuestLuggageNotice,
  getCleaningConsumables,
  getCompletionPhotos,
  getInspectionPhotos,
  getRestockProof,
  getWorkTaskFormPhotos,
  markGuestCheckedOutByOrder,
  markGuestCheckedOutByTasks,
  previewCleaningTaskPasswordAuthority,
  saveGuestLuggageNotice,
  updateCleaningTaskManagerFields,
  uploadMzappMedia,
  type WorkTaskAvailableAction,
} from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useAppRestartBlocker } from '../../lib/appRestartSafety'
import { useI18n } from '../../lib/i18n'
import { canLoadLiveSourceMediaForDailyTask } from '../../lib/dailyTaskExecutionVisibility'
import { prependNotice } from '../../lib/noticesStore'
import { hasAnyRole, permissionCodesOf, roleNamesOf } from '../../lib/roles'
import { hairline, moderateScale } from '../../lib/scale'
import { getEffectiveTaskStatus, guestCheckoutCanDriveTaskStatus, hasAuthoritativeKeyHandoverProjection, hasCompletedKeyHandover, isTaskWorkflowProgressStatus } from '../../lib/taskVisualTheme'
import { applyManagerTaskSaveReceipt, beginManagerTaskSaveOperation, failManagerTaskSaveOperation, findWorkTaskItemByAnyId, getWorkTasksSnapshot, patchWorkTaskItem, patchWorkTaskItems, reconcileActiveWorkTasksAfterLocalPatch, requestWorkTasksRefresh, subscribeWorkTasks, type WorkTaskItem, type WorkTasksView } from '../../lib/workTasksStore'
import { actionDisabledReasonText, availableActionsForTask, guestReadyCachePatchAfterCheckinTimeChange, guestReadyMutationTarget, guestReadyOperationId, isGuestReadyNotificationAction, mergeGuestReadyNotificationActions, navigationForWorkTaskAction, workTaskMatchesGuestReadyTarget } from '../../lib/workTaskActions'
import { buildCleaningMediaVideoSource } from '../../lib/cleaningMedia'
import { CLEANING_SCENE_PHOTO_IDS, CLEANING_SCENE_PHOTO_LABEL } from '../../lib/cleaningScenePhotoTemplate'
import {
  completionPhotoTaskIdsFromTask,
  inspectionPhotoTaskIdsFromTask,
  managerGuestLuggagePhotoDisplayItems,
  mergeManagerCompletionPhotoItems,
  mergeManagerLivingRoomPhotoUrls,
  managerDailyTaskPhotoLoadIssue,
  managerHistoricalMediaRecords,
  managerInspectionPhotoGroups,
  type ManagerDailyTaskPhotoLoadIssue,
  type ManagerDailyTaskPhotoSource,
} from '../../lib/managerDailyTaskPhotos'
import { buildManagerTaskFieldItems, managerTaskSaveOperation, type ManagerTaskSaveOperation } from '../../lib/managerTaskSaveOperation'
import { isLegacyManagerTaskSaveResponse } from '../../lib/managerTaskSaveReceipt'
import { executionTaskIdsForRole, hasCheckoutPasswordField, newCodeForDisplay, oldCodeForDisplay, passwordTaskIdsForFields } from '../../lib/turnoverDisplay'
import type { TasksStackParamList } from '../../navigation/RootNavigator'
import GuestLuggageCard from '../../components/GuestLuggageCard'
import CleaningMediaImage from '../../components/CleaningMediaImage'
import CleaningMediaPreview from '../../components/CleaningMediaPreview'
import WorkRecordReadOnlyInfo from '../../components/WorkRecordReadOnlyInfo'

type Props = NativeStackScreenProps<TasksStackParamList, 'ManagerDailyTask'>

function managerTaskSaveRequestId() {
  return `mobile-manager-save-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function passwordAuthorityLabel(status: unknown) {
  const value = String(status || '').trim().toLowerCase()
  if (value === 'manual_confirmed') return '已人工核对'
  if (value === 'source_linked') return '已关联来源'
  if (value === 'auto_derived') return '系统生成，待现场确认'
  if (value === 'not_applicable') return '不适用'
  return '待核对'
}

const PHOTO_LOAD_FOCUS_REUSE_MS = 30_000

function normalizeBase(base: string) {
  return String(base || '').trim().replace(/\/+$/g, '')
}

function toAbsoluteUrl(rawUrl: any) {
  const s0 = String(rawUrl ?? '').trim()
  if (!s0) return ''
  if (/^https?:\/\//i.test(s0)) return s0
  if (s0.startsWith('//')) return `https:${s0}`
  const base = normalizeBase(API_BASE_URL)
  const stripAuth = base.replace(/\/auth\/?$/g, '')
  const stripApi = stripAuth.replace(/\/api\/?$/g, '')
  const root = stripApi || stripAuth || base
  if (!root) return s0
  if (s0.startsWith('/')) return `${root}${s0}`
  return s0
}

const AREA_LABEL: Record<string, string> = {
  unclean: '清洁问题',
  toilet: '卫生间',
  living: '客厅',
  sofa: '沙发',
  bedroom: '卧室',
  kitchen: '厨房',
  bathroom: '浴室',
  balcony: '阳台',
  shower_drain: '浴室下水口',
  remote_tv: '电视和空调遥控器',
  remote_ac: '电视和空调遥控器（旧记录）',
  remote_controls: '电视和空调遥控器（旧记录）',
  vacuum_used: '吸尘器使用后',
}

function normalizeUrlList(raw: any, fallback?: any) {
  const values = Array.isArray(raw) ? raw : raw ? [raw] : []
  const fallbackValues = Array.isArray(fallback) ? fallback : fallback ? [fallback] : []
  return Array.from(
    new Set(
      [...values, ...fallbackValues]
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )
}

function uniqueTextList(values: any[]) {
  return Array.from(new Set(values.map((item) => String(item || '').trim()).filter(Boolean)))
}

function ymd(d: Date) {
  const pad2 = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function addDays(d: Date, days: number) {
  const nd = new Date(d)
  nd.setDate(nd.getDate() + days)
  return nd
}

function buildDetailFallbackRange(base = new Date()) {
  return {
    date_from: ymd(addDays(base, -7)),
    date_to: ymd(addDays(base, 7)),
  }
}

function isDoneLikeStatusZh(status0: string) {
  const s = String(status0 || '').trim().toLowerCase()
  return s === 'done' || s === 'completed' || s === 'ready' || s === 'keys_hung' || s === 'cleaned' || s === 'restock_pending' || s === 'restocked' || s === 'inspected'
}

function statusLabelZh(status: string, task?: WorkTaskItem | null) {
  if (hasCompletedKeyHandover(task)) return '已挂钥匙'
  const authoritativeHandoverWasInvalidated = hasAuthoritativeKeyHandoverProjection(task) && !hasCompletedKeyHandover(task)
  const effectiveStatus = getEffectiveTaskStatus(task, status)
  const s = authoritativeHandoverWasInvalidated && effectiveStatus === 'keys_hung' ? 'assigned' : effectiveStatus
  const source = String(task?.source_type || '').trim().toLowerCase()
  const kind = String(task?.task_kind || '').trim().toLowerCase()
  if (source === 'cleaning_tasks' && kind === 'inspection') {
    if (s === 'cleaned' || s === 'restock_pending' || s === 'restocked') return '待检查'
    const checkedOutAt = String((task as any)?.checked_out_at || '').trim()
    if (guestCheckoutCanDriveTaskStatus(task) && checkedOutAt && !isTaskWorkflowProgressStatus(s) && !isDoneLikeStatusZh(s) && s !== 'cancelled' && s !== 'canceled') return '已退房'
  }
  if (source === 'cleaning_tasks' && kind === 'cleaning') {
    const taskType = String((task as any)?.task_type || '').trim().toLowerCase()
    const isStayoverTask = isStayoverTaskType(taskType)
    const inspectionStatus0 = String((task as any)?.inspection_status || '').trim().toLowerCase()
    const inspectionStatus = authoritativeHandoverWasInvalidated && inspectionStatus0 === 'keys_hung' ? '' : inspectionStatus0
    const hasInspection = Array.isArray((task as any)?.inspection_task_ids) ? (task as any).inspection_task_ids.length > 0 : false
    const inspectionMode = effectiveInspectionMode(task as any)
    if (isDoneLikeStatusZh(s)) {
      if (isStayoverTask) return '已完成'
      if (inspectionMode === 'same_day' || inspectionMode === 'deferred' || hasInspection || inspectionStatus) {
        if (inspectionStatus === 'keys_hung' || inspectionStatus === 'done' || inspectionStatus === 'completed') return '已挂钥匙'
        return '待检查'
      }
      return authoritativeHandoverWasInvalidated ? '已完成' : '已挂钥匙'
    }
    const checkedOutAt = String((task as any)?.checked_out_at || '').trim()
    if (s === 'in_progress' || s === 'cleaning') return '进行中'
    if (s !== 'cancelled' && s !== 'canceled') {
      if (guestCheckoutCanDriveTaskStatus(task) && checkedOutAt) return '已退房'
      return '已分配'
    }
  }
  if (s === 'done' || s === 'completed') return '已完成'
  if (s === 'to_inspect') return '待检查'
  if (s === 'to_hang_keys') return '待挂钥匙'
  if (s === 'to_complete') return '待完成'
  if (s === 'keys_hung') return '已挂钥匙'
  if (s === 'in_progress') return '进行中'
  if (s === 'assigned') return '已分配'
  if (s === 'cancelled' || s === 'canceled') return '已取消'
  if (s === 'ready') return '已完成'
  if (s === 'cleaned') return '已清洁'
  if (s === 'restocked') return '已补货'
  if (s === 'inspected') return '已检查'
  return '待处理'
}

function hashText(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return String(h)
}

function isBeforeToday(taskDate0: any) {
  const taskDate = String(taskDate0 || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(taskDate)) return false
  return taskDate < ymd(new Date())
}

function checkoutTaskIdsFromTask(task: WorkTaskItem | null) {
  if (!task || task.source_type !== 'cleaning_tasks') return []
  return executionTaskIdsForRole(task, 'cleaning')
}

function cleaningTaskIdsFromTask(task: WorkTaskItem | null) {
  return completionPhotoTaskIdsFromTask(task)
}

function mergeConsumableRows(rows: any[]) {
  const byItem = new Map<string, { item_id: string; photo_url?: string | null; photo_urls?: string[]; item_label?: string | null; status?: string | null; note?: string | null; need_restock?: boolean }>()
  for (const x of rows || []) {
    const itemId = String(x?.item_id || '').trim()
    if (!itemId) continue
    const urls = normalizeUrlList(x?.photo_urls, x?.photo_url)
    const prev = byItem.get(itemId)
    if (prev) {
      const nextUrls = uniqueTextList([...(prev.photo_urls || []), ...urls])
      const nextStatus = String(prev.status || '').trim().toLowerCase() === 'low' || String(x?.status || '').trim().toLowerCase() === 'low' ? 'low' : (prev.status || String(x?.status || '').trim() || null)
      byItem.set(itemId, {
        ...prev,
        photo_url: nextUrls[0] || prev.photo_url || null,
        photo_urls: nextUrls,
        item_label: prev.item_label || (x?.item_label == null ? null : String(x.item_label || '').trim()),
        status: nextStatus,
        note: prev.note || (x?.note == null ? null : String(x.note || '').trim()),
        need_restock: !!prev.need_restock || !!x?.need_restock || String(x?.status || '').trim().toLowerCase() === 'low',
      })
      continue
    }
    byItem.set(itemId, {
      item_id: itemId,
      photo_url: urls[0] || null,
      photo_urls: urls,
      item_label: x?.item_label == null ? null : String(x.item_label || '').trim(),
      status: x?.status == null ? null : String(x.status || '').trim(),
      note: x?.note == null ? null : String(x.note || '').trim(),
      need_restock: !!x?.need_restock || String(x?.status || '').trim().toLowerCase() === 'low',
    })
  }
  return Array.from(byItem.values())
}

function mergeRestockProofRows(rows: any[]) {
  const byItem = new Map<string, { item_id: string; proof_url: string; proof_urls?: string[]; note?: string | null; status?: string | null }>()
  for (const x of rows || []) {
    const itemId = String(x?.item_id || '').trim()
    if (!itemId) continue
    const urls = normalizeUrlList(x?.proof_urls, x?.proof_url)
    if (!urls.length) continue
    const prev = byItem.get(itemId)
    if (prev) {
      const nextUrls = uniqueTextList([...(prev.proof_urls || []), ...urls])
      byItem.set(itemId, {
        ...prev,
        proof_url: nextUrls[0] || prev.proof_url,
        proof_urls: nextUrls,
        note: prev.note || (x?.note == null ? null : String(x.note || '').trim()),
        status: prev.status || (x?.status == null ? null : String(x.status || '').trim()),
      })
      continue
    }
    byItem.set(itemId, {
      item_id: itemId,
      proof_url: urls[0],
      proof_urls: urls,
      note: x?.note == null ? null : String(x.note || '').trim(),
      status: x?.status == null ? null : String(x.status || '').trim(),
    })
  }
  return Array.from(byItem.values())
}

export default function ManagerDailyTaskScreen(props: Props) {
  const { t } = useI18n()
  const { token, user } = useAuth()
  const insets = useSafeAreaInsets()
  const [storeVersion, setStoreVersion] = useState(0)
  const [saving, setSaving] = useState(false)
  const [marking, setMarking] = useState(false)
  const [guestReadyPending, setGuestReadyPending] = useState(false)
  const [resolvingRemote, setResolvingRemote] = useState(false)

  useEffect(() => {
    const unsub = subscribeWorkTasks(() => setStoreVersion((v) => v + 1))
    return () => {
      unsub()
    }
  }, [])

  const task = useMemo(() => findWorkTaskItemByAnyId(props.route.params.taskId), [props.route.params.taskId, storeVersion])
  const roleNames = useMemo(() => roleNamesOf(user), [user])
  const permissionCodes = useMemo(() => permissionCodesOf(user), [user])
  const activeRole = String((user as any)?.role || '').trim().toLowerCase()
  const resolvedRouteTaskKeyRef = useRef('')
  const requestedRouteTaskId = String(props.route.params.taskId || '').trim()
  const requestedRouteTaskKey = JSON.stringify([
    String(user?.id || '').trim(),
    String(token || '').trim(),
    activeRole,
    [...roleNames].sort(),
    [...permissionCodes].sort(),
    requestedRouteTaskId,
  ])
  useEffect(() => {
    if (task && requestedRouteTaskId) resolvedRouteTaskKeyRef.current = requestedRouteTaskKey
  }, [task, requestedRouteTaskId, requestedRouteTaskKey])
  const actualCheckinTask = useMemo(() => hasActualCheckinTask(task), [task])
  const actualCheckoutTask = useMemo(() => hasCheckoutPasswordField(task), [task])
  const canEditManagerFields = hasAnyRole(user, ['customer_service', 'admin', 'offline_manager'])
  const canSeeUnclean = hasAnyRole(user, ['admin', 'offline_manager'])

  const [checkoutTime, setCheckoutTime] = useState('')
  const [checkinTime, setCheckinTime] = useState('')
  const [oldCode, setOldCode] = useState('')
  const [newCode, setNewCode] = useState('')
  const [guestNote, setGuestNote] = useState('')
  const [luggageNote, setLuggageNote] = useState('')
  const [luggagePhotoUrls, setLuggagePhotoUrls] = useState<string[]>([])
  const [luggageLocalPreviewByUrl, setLuggageLocalPreviewByUrl] = useState<Record<string, string>>({})
  const [luggageSaving, setLuggageSaving] = useState(false)
  const [luggageUploading, setLuggageUploading] = useState(false)
  const [keysRequired, setKeysRequired] = useState(1)
  const [keysDirty, setKeysDirty] = useState(false)
  const [keysEditorOpen, setKeysEditorOpen] = useState(false)

  const [photosLoading, setPhotosLoading] = useState(false)
  const [photoLoadIssues, setPhotoLoadIssues] = useState<ManagerDailyTaskPhotoLoadIssue[]>([])
  const [consumableItems, setConsumableItems] = useState<Array<{ item_id: string; photo_url?: string | null; photo_urls?: string[]; item_label?: string | null; status?: string | null; note?: string | null; need_restock?: boolean }>>([])
  const [livingRoomPhotoUrls, setLivingRoomPhotoUrls] = useState<string[]>([])
  const [completionItems, setCompletionItems] = useState<Array<{ area: string; url: string; note?: string | null }>>([])
  const [inspectionItems, setInspectionItems] = useState<Array<{ area: string; url: string; note?: string | null }>>([])
  const [restockProofs, setRestockProofs] = useState<Array<{ item_id: string; proof_url: string; proof_urls?: string[]; note?: string | null; status?: string | null }>>([])
  const [historicalKeyPhotoUrl, setHistoricalKeyPhotoUrl] = useState<string | null>(null)
  const [historicalLockboxVideo, setHistoricalLockboxVideo] = useState<{ url: string; taskId: string } | null>(null)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerUrl, setViewerUrl] = useState<string | null>(null)
  const managerFieldsDirty = !!task && (
    checkoutTime.trim() !== String((task as any)?.start_time || (task as any)?.checkout_time || '').trim()
    || checkinTime.trim() !== String((task as any)?.checkin_time || '').trim()
    || oldCode.trim() !== oldCodeForDisplay(task)
    || newCode.trim() !== newCodeForDisplay(task)
    || guestNote.trim() !== String((task as any)?.guest_special_request || '').trim()
  )
  const managerBusy = saving || marking || resolvingRemote || luggageSaving || luggageUploading
  useAppRestartBlocker(
    'screen:manager-daily-task',
    managerFieldsDirty || keysDirty || keysEditorOpen || managerBusy,
    {
      kind: luggageUploading ? 'uploading' : managerBusy ? 'submitting' : 'unsaved',
      message: luggageUploading ? '客人行李照片正在上传' : managerBusy ? '任务资料正在保存' : '任务资料有尚未保存的修改',
    },
  )
  const syncedTaskIdRef = useRef<string>('')
  const syncedLuggageVersionRef = useRef<string>('')
  const photoLoadInFlightKeyRef = useRef<string>('')
  const photoLoadInFlightPromiseRef = useRef<Promise<void> | null>(null)
  const lastPhotoLoadRef = useRef<{ key: string; at: number } | null>(null)
  const saveInFlightRef = useRef(false)
  const managerSaveOperationRef = useRef<ManagerTaskSaveOperation | null>(null)

  useEffect(() => {
    const currentTaskId = String(task?.id || '').trim()
    if (!currentTaskId) {
      return
    }
    if (syncedTaskIdRef.current === currentTaskId) return
    syncedTaskIdRef.current = currentTaskId
    managerSaveOperationRef.current = null
    setCheckoutTime(String((task as any)?.start_time || (task as any)?.checkout_time || '').trim())
    setCheckinTime(String((task as any)?.end_time || (task as any)?.checkin_time_note || (task as any)?.checkin_time || '').trim())
    setOldCode(oldCodeForDisplay(task))
    setNewCode(newCodeForDisplay(task))
    setGuestNote(String((task as any)?.guest_special_request || '').trim())
    const k = Number((task as any)?.keys_required_checkin ?? (task as any)?.keys_required ?? 1)
    setKeysRequired(Number.isFinite(k) && k >= 2 ? 2 : 1)
    setKeysDirty(false)
    setKeysEditorOpen(false)
  }, [task?.id])

  useEffect(() => {
    const currentTaskId = String(task?.id || '').trim()
    if (!currentTaskId) return
    const luggageVersion = String((task as any)?.guest_luggage?.version || 0)
    const syncVersion = `${currentTaskId}:${luggageVersion}`
    if (syncedLuggageVersionRef.current === syncVersion) return
    syncedLuggageVersionRef.current = syncVersion
    setLuggageNote(String((task as any)?.guest_luggage?.note || '').trim())
    setLuggagePhotoUrls(normalizeUrlList((task as any)?.guest_luggage?.photo_urls).slice(0, 3))
    setLuggageLocalPreviewByUrl({})
  }, [task?.id, (task as any)?.guest_luggage?.version])

  useEffect(() => {
    if (task) return
    if (!token || !user?.id) return
    // This fallback is only for an initially uncached/deep-linked task. Once
    // this route has resolved, a refresh may temporarily publish its new date
    // bucket as empty before the response applies. Treating that transition as
    // a missing task queues a duplicate detail-range force refresh. A completed
    // authoritative refresh that removes the task is also final for this route.
    if (resolvedRouteTaskKeyRef.current === requestedRouteTaskKey) return
    let cancelled = false
    const view: WorkTasksView = 'all'
    const { date_from, date_to } = buildDetailFallbackRange()
    setResolvingRemote(true)
    requestWorkTasksRefresh({ token, userId: String(user.id), date_from, date_to, view, mode: 'force', reason: 'manager_task_fallback' })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) setResolvingRemote(false)
      })
    return () => {
      cancelled = true
    }
  }, [task, token, user?.id, requestedRouteTaskKey])

  const workRecordReadOnly = task?.work_record_read_only === true
  const historicalMediaSourceIds = useMemo(() => workRecordReadOnly
    ? uniqueTextList(Array.isArray((task as any)?.read_only_views?.media_source_ids)
      ? (task as any).read_only_views.media_source_ids
      : [])
    : [], [task, workRecordReadOnly])
  const historicalMediaSourceIdsKey = historicalMediaSourceIds.join('|')
  const canLoadHistoricalManagerMedia = workRecordReadOnly
    && String((task as any)?.read_only_views?.media_scope || '').trim() === 'manager'
    && historicalMediaSourceIds.length > 0
  const canLoadLiveSourceMedia = !workRecordReadOnly && canLoadLiveSourceMediaForDailyTask(task)
  const inspectionTaskIds = useMemo(() => canLoadLiveSourceMedia ? inspectionPhotoTaskIdsFromTask(task) : [], [canLoadLiveSourceMedia, task])
  const cleaningTaskIds = useMemo(() => canLoadLiveSourceMedia ? cleaningTaskIdsFromTask(task) : [], [canLoadLiveSourceMedia, task])
  const inspectionTaskIdsKey = inspectionTaskIds.join('|')
  const cleaningTaskIdsKey = cleaningTaskIds.join('|')

  const loadTaskPhotos = useCallback(async (opts?: { reuseRecent?: boolean }) => {
    if (!token) return
    const loadKey = `${String(user?.id || '')}|${workRecordReadOnly ? `history:${historicalMediaSourceIdsKey}` : `live:${cleaningTaskIdsKey}|${inspectionTaskIdsKey}`}`
    const lastLoad = lastPhotoLoadRef.current
    if (opts?.reuseRecent && lastLoad?.key === loadKey && Date.now() - lastLoad.at < PHOTO_LOAD_FOCUS_REUSE_MS) return
    if (photoLoadInFlightPromiseRef.current && photoLoadInFlightKeyRef.current === loadKey) return photoLoadInFlightPromiseRef.current
    const cleaningIds = cleaningTaskIdsKey ? cleaningTaskIdsKey.split('|').filter(Boolean) : []
    const inspectionIds = inspectionTaskIdsKey ? inspectionTaskIdsKey.split('|').filter(Boolean) : []
    if (workRecordReadOnly && canLoadHistoricalManagerMedia) {
      let run: Promise<void> | undefined = undefined
      run = (async () => {
        setPhotosLoading(true)
        setPhotoLoadIssues([])
        try {
          const response = await getWorkTaskFormPhotos(
            token,
            String(task?.id || ''),
            historicalMediaSourceIds,
            'manager',
            { includeVideos: true },
          )
          const records = managerHistoricalMediaRecords(task, response?.items)
          const urls = (source: string, area?: string) => records
            .filter((record) => record.source === source && (!area || record.area === area))
            .map((record) => String(record.url || '').trim())
            .filter(Boolean)
          setLivingRoomPhotoUrls(urls('consumable', 'living'))
          setConsumableItems(records
            .filter((record) => record.source === 'consumable' && record.area !== 'living')
            .map((record) => ({
              item_id: String(record.item_id || record.area || '').trim(),
              item_label: record.label || null,
              photo_url: record.url,
              photo_urls: [record.url],
            })))
          setCompletionItems(records
            .filter((record) => record.source === 'completion')
            .map((record) => ({ area: String(record.area || '').trim(), url: record.url })))
          setInspectionItems(records
            .filter((record) => record.source === 'inspection')
            .map((record) => ({ area: String(record.area || '').trim(), url: record.url })))
          setRestockProofs(records
            .filter((record) => record.source === 'restock')
            .map((record) => ({
              item_id: String(record.item_id || '').trim(),
              proof_url: record.url,
              proof_urls: [record.url],
            })))
          setHistoricalKeyPhotoUrl(urls('key')[0] || null)
          const lockboxVideoRecord = records.find((record) => record.source === 'lockbox_video')
          setHistoricalLockboxVideo(lockboxVideoRecord
            ? { url: String(lockboxVideoRecord.url || '').trim(), taskId: String(lockboxVideoRecord.task_id || '').trim() }
            : null)
          lastPhotoLoadRef.current = { key: loadKey, at: Date.now() }
        } catch (error) {
          setPhotoLoadIssues([managerDailyTaskPhotoLoadIssue('unknown', historicalMediaSourceIds[0] || '-', error)])
          setConsumableItems([])
          setLivingRoomPhotoUrls([])
          setCompletionItems([])
          setInspectionItems([])
          setRestockProofs([])
          setHistoricalKeyPhotoUrl(null)
          setHistoricalLockboxVideo(null)
          lastPhotoLoadRef.current = null
        } finally {
          if (run && photoLoadInFlightPromiseRef.current === run) {
            photoLoadInFlightPromiseRef.current = null
            photoLoadInFlightKeyRef.current = ''
            setPhotosLoading(false)
          }
        }
      })()
      photoLoadInFlightKeyRef.current = loadKey
      photoLoadInFlightPromiseRef.current = run
      return run
    }
    if (!inspectionIds.length && !cleaningIds.length) {
      setPhotoLoadIssues([])
      setConsumableItems([])
      setLivingRoomPhotoUrls([])
      setCompletionItems([])
      setInspectionItems([])
      setRestockProofs([])
      setHistoricalKeyPhotoUrl(null)
      setHistoricalLockboxVideo(null)
      return
    }

    let run: Promise<void> | undefined = undefined
    run = (async () => {
      setPhotosLoading(true)
      setPhotoLoadIssues([])
      try {
        async function loadMany<T>(source: ManagerDailyTaskPhotoSource, ids: string[], loader: (id: string) => Promise<T>) {
          const settled = await Promise.all(ids.map(async (taskId) => {
            try {
              return { response: await loader(taskId), issue: null }
            } catch (error) {
              return { response: null, issue: managerDailyTaskPhotoLoadIssue(source, taskId, error) }
            }
          }))
          return {
            responses: settled.map((item) => item.response),
            issues: settled.map((item) => item.issue).filter(Boolean) as ManagerDailyTaskPhotoLoadIssue[],
          }
        }

        const [consumablesResult, completionResult, inspectionResult, restockResult] = await Promise.all([
          loadMany('consumables', cleaningIds, (id) => getCleaningConsumables(token, id)),
          loadMany('completion', cleaningIds, (id) => getCompletionPhotos(token, id)),
          loadMany('inspection', inspectionIds, (id) => getInspectionPhotos(token, id)),
          loadMany('restock', cleaningIds, (id) => getRestockProof(token, id)),
        ])
        const issues = [
          ...consumablesResult.issues,
          ...completionResult.issues,
          ...inspectionResult.issues,
          ...restockResult.issues,
        ]
        setPhotoLoadIssues(issues)

        if (!consumablesResult.issues.length) {
          const consumablesResps = consumablesResult.responses
          setLivingRoomPhotoUrls(mergeManagerLivingRoomPhotoUrls(consumablesResps))
          setConsumableItems(mergeConsumableRows(consumablesResps.flatMap((resp) => (Array.isArray((resp as any)?.items) ? (resp as any).items : []))))
        }

        // 合并卡可能关联多个清洁任务；其中一个历史 ID 读取失败时，仍要展示其他任务已成功读取的完成照片。
        setCompletionItems(mergeManagerCompletionPhotoItems(completionResult.responses))

        if (!inspectionResult.issues.length) {
          const items = inspectionResult.responses.flatMap((resp) => (Array.isArray((resp as any)?.items) ? (resp as any).items : []))
          const seenInspection = new Set<string>()
          setInspectionItems(
            items
              .map((x) => ({ area: String(x.area || '').trim(), url: String(x.url || '').trim(), note: x.note ?? null }))
              .filter((x) => {
                if (!x.url) return false
                const key = `${x.area}|${x.url}`
                if (seenInspection.has(key)) return false
                seenInspection.add(key)
                return true
              }),
          )
        }

        if (!restockResult.issues.length) {
          setRestockProofs(mergeRestockProofRows(restockResult.responses.flatMap((resp) => (Array.isArray((resp as any)?.items) ? (resp as any).items : []))))
        }
        if (!issues.length) lastPhotoLoadRef.current = { key: loadKey, at: Date.now() }
        else lastPhotoLoadRef.current = null
      } catch {
        setPhotoLoadIssues([managerDailyTaskPhotoLoadIssue('unknown', cleaningIds[0] || inspectionIds[0] || '-', new Error('照片读取失败，请重试'))])
        lastPhotoLoadRef.current = null
      } finally {
        if (run && photoLoadInFlightPromiseRef.current === run) {
          photoLoadInFlightPromiseRef.current = null
          photoLoadInFlightKeyRef.current = ''
          setPhotosLoading(false)
        }
      }
    })()

    photoLoadInFlightKeyRef.current = loadKey
    photoLoadInFlightPromiseRef.current = run
    return run
  }, [canLoadHistoricalManagerMedia, cleaningTaskIdsKey, historicalMediaSourceIdsKey, inspectionTaskIdsKey, task, token, user?.id, workRecordReadOnly])

  useEffect(() => {
    void loadTaskPhotos()
  }, [loadTaskPhotos])

  useEffect(() => {
    const nav: any = props.navigation as any
    if (!nav || typeof nav.addListener !== 'function') return
    const unsub = nav.addListener('focus', () => void loadTaskPhotos({ reuseRecent: true }))
    return unsub
  }, [loadTaskPhotos, props.navigation])

  async function resolveExactPasswordTaskIds(
    fields: Array<'old_code' | 'new_code'>,
    reason: 'manager_password_preview_target_missing' | 'manager_password_save_target_missing',
  ) {
    const requestedFields = Array.from(new Set(fields))
    const lookupIds = uniqueTextList([
      task?.id,
      ...executionTaskIdsForRole(task, task?.task_kind),
    ])
    const findCurrentTask = () => {
      for (const id of lookupIds) {
        const found = findWorkTaskItemByAnyId(id)
        if (found) return found
      }
      return null
    }
    const exactFrom = (candidate: WorkTaskItem | null | undefined) => {
      const ids = passwordTaskIdsForFields(candidate, requestedFields)
      return ids.length === requestedFields.length ? ids : []
    }
    const cachedIds = exactFrom(findCurrentTask() || task)
    if (cachedIds.length) return cachedIds
    if (!token || !user?.id) throw new Error('无法刷新密码目标，请重新登录后重试')

    const { date_from, date_to } = buildDetailFallbackRange()
    const refreshResult = await requestWorkTasksRefresh({
      token,
      userId: String(user.id),
      date_from,
      date_to,
      view: 'all',
      mode: 'force',
      reason,
    })
    if (refreshResult === false) throw new Error('密码目标刷新失败，请检查网络后重试')
    const refreshedIds = exactFrom(findCurrentTask())
    if (!refreshedIds.length) throw new Error('无法确认密码对应任务，请刷新任务后重试')
    return refreshedIds
  }

  async function onSave(options?: { verifyFields?: Array<'old_code' | 'new_code'> }) {
    if (!token) return Alert.alert(t('common_error'), '请先登录')
    if (!task) return
    if (!canEditManagerFields || workRecordReadOnly) return
    if (saveInFlightRef.current) return
    saveInFlightRef.current = true
    const taskIds = executionTaskIdsForRole(task, task.task_kind)
    try {
      setSaving(true)
      let refreshFailed = false
      let receiptOutcome: Awaited<ReturnType<typeof applyManagerTaskSaveReceipt>> | null = null
      let activeOperationId = ''
      const norm = (v: any) => String(v ?? '').replace(/\s+/g, ' ').trim()
      const toNull = (v: any) => {
        const s = norm(v)
        return s ? s : null
      }
      const prevCheckout = toNull((task as any)?.start_time || (task as any)?.checkout_time)
      const prevCheckin = toNull((task as any)?.end_time || (task as any)?.checkin_time_note || (task as any)?.checkin_time)
      const prevOldCode = toNull(oldCodeForDisplay(task))
      const prevNewCode = toNull(newCodeForDisplay(task))
      const prevGuest = toNull((task as any)?.guest_special_request)
      const prevKeys0 = Number((task as any)?.keys_required_checkin ?? (task as any)?.keys_required ?? 1)
      const prevKeys = Number.isFinite(prevKeys0) && prevKeys0 >= 2 ? 2 : 1

      const nextCheckout = toNull(checkoutTime)
      const nextCheckin = toNull(checkinTime)
      const nextOldCode = toNull(oldCode)
      const nextNewCode = toNull(newCode)
      const nextGuest = toNull(guestNote)
      const nextKeys = keysRequired

      const payload: any = { task_ids: taskIds }
      if (!isHistoricalTask) {
        if (norm(nextCheckout) !== norm(prevCheckout)) payload.checkout_time = nextCheckout
        if (norm(nextCheckin) !== norm(prevCheckin)) payload.checkin_time = nextCheckin
        if (actualCheckoutTask && norm(nextOldCode) !== norm(prevOldCode)) payload.old_code = nextOldCode
        if (actualCheckinTask && norm(nextNewCode) !== norm(prevNewCode)) payload.new_code = nextNewCode
        if (norm(nextGuest) !== norm(prevGuest)) payload.guest_special_request = nextGuest
      }
      const needKeysUpdate = Number.isFinite(nextKeys) && (keysDirty || nextKeys !== prevKeys)
      const nextKeysValue = nextKeys >= 2 ? 2 : 1

      if (needKeysUpdate) payload.keys_required = nextKeysValue
      const changedPasswordFields: Array<'old_code' | 'new_code'> = [
        ...(payload.old_code !== undefined ? ['old_code' as const] : []),
        ...(payload.new_code !== undefined ? ['new_code' as const] : []),
      ]
      const verificationFields = Array.from(new Set([...(options?.verifyFields || []), ...changedPasswordFields]))
        .filter((field) => (field === 'old_code' ? actualCheckoutTask : actualCheckinTask))
      if (verificationFields.length) {
        payload.password_task_ids = await resolveExactPasswordTaskIds(verificationFields, 'manager_password_save_target_missing')
        payload.password_verification = {
          fields: verificationFields,
          client: 'mobile',
        }
      }
      const display = (task as any)?.turnover_display || {}
      const items = buildManagerTaskFieldItems({
        taskIds,
        checkoutTaskId: display.old_code_task_id,
        checkinTaskId: display.new_code_task_id,
        fields: {
          ...(payload.checkout_time !== undefined ? { checkout_time: payload.checkout_time } : {}),
          ...(payload.checkin_time !== undefined ? { checkin_time: payload.checkin_time } : {}),
          ...(payload.guest_special_request !== undefined ? { guest_special_request: payload.guest_special_request } : {}),
        },
      })
      const savePayload: any = { ...payload, ...(items.length ? { items } : {}) }
      delete savePayload.checkout_time
      delete savePayload.checkin_time
      delete savePayload.guest_special_request
      const keysForOtherFields = Object.keys(savePayload).filter((k) => k !== 'task_ids')
      let saveResult: any = null
      if (keysForOtherFields.length) {
        if (!taskIds.length) throw new Error('缺少任务ID')
        const operation = managerTaskSaveOperation(managerSaveOperationRef.current, savePayload, managerTaskSaveRequestId)
        managerSaveOperationRef.current = operation
        activeOperationId = operation.id
        beginManagerTaskSaveOperation(operation.id)
        savePayload.operation_id = operation.id
        if (savePayload.password_verification) savePayload.password_verification.request_id = operation.id
        try {
          saveResult = await updateCleaningTaskManagerFields(token, savePayload)
          receiptOutcome = await applyManagerTaskSaveReceipt({
            ...(saveResult || {}),
            operation_id: saveResult?.operation_id || operation.id,
          })
          if (
            receiptOutcome.supported !== true
            && receiptOutcome.accepted !== false
            && !isLegacyManagerTaskSaveResponse(saveResult)
          ) {
            if (token && user?.id) {
              const { date_from, date_to } = buildDetailFallbackRange()
              void requestWorkTasksRefresh({
                token,
                userId: String(user.id),
                date_from,
                date_to,
                view: 'all',
                mode: 'consistency',
                reason: 'manager_task_receipt_invalid',
              }).catch(() => {})
            }
            throw new Error('保存回执异常，已安排后台权威刷新，请稍后重试')
          }
        } catch (error) {
          failManagerTaskSaveOperation(operation.id)
          throw error
        }
        managerSaveOperationRef.current = null
        // The request belonged to a session that has since been deactivated or
        // replaced. Do not write cache, notices, form state or refreshes into
        // the new authority context even if the old HTTP request succeeded.
        if (receiptOutcome.accepted === false) return
      }
      setCheckoutTime(payload.checkout_time !== undefined ? String(payload.checkout_time || '').trim() : String(prevCheckout || '').trim())
      setCheckinTime(payload.checkin_time !== undefined ? String(payload.checkin_time || '').trim() : String(prevCheckin || '').trim())
      setGuestNote(payload.guest_special_request !== undefined ? String(payload.guest_special_request || '').trim() : String(prevGuest || '').trim())
      setKeysRequired(nextKeysValue)
      setKeysEditorOpen(false)

      const changedLines: string[] = []
      const fmt = (label: string, next: any, prev: any) => `${label}：${norm(next) || '-'}（原：${norm(prev) || '-'}）`
      if (payload.checkout_time !== undefined) changedLines.push(fmt('退房时间', payload.checkout_time, prevCheckout))
      if (payload.checkin_time !== undefined) changedLines.push(fmt('入住时间', payload.checkin_time, prevCheckin))
      if (payload.old_code !== undefined) changedLines.push('旧密码：已更新（值已隐藏）')
      if (payload.new_code !== undefined) changedLines.push('新密码：已更新（值已隐藏）')
      if (options?.verifyFields?.length && payload.old_code === undefined && payload.new_code === undefined) changedLines.push('密码来源：已重新核对')
      if (payload.guest_special_request !== undefined) changedLines.push(fmt('客人需求', payload.guest_special_request, prevGuest))
      if (needKeysUpdate) changedLines.push(fmt('需挂钥匙套数', nextKeysValue, prevKeys))

      if (task?.id && receiptOutcome?.supported !== true && receiptOutcome?.accepted !== false) {
        const patch: any = {}
        if (payload.checkout_time !== undefined) patch.start_time = payload.checkout_time
        if (payload.checkin_time !== undefined) Object.assign(patch, checkinTimeDisplayPatch(task, payload.checkin_time))
        if (payload.checkout_time !== undefined) patch.checkout_time = payload.checkout_time
        if (payload.checkin_time !== undefined) patch.checkin_time = payload.checkin_time
        if (payload.guest_special_request !== undefined) patch.guest_special_request = payload.guest_special_request
        if (payload.old_code !== undefined || payload.new_code !== undefined) {
          const turnoverDisplay = {
            ...(((task as any)?.turnover_display && typeof (task as any).turnover_display === 'object')
              ? (task as any).turnover_display
              : {}),
          }
          const passwordAuthority = {
            ...(((task as any)?.password_authority && typeof (task as any).password_authority === 'object')
              ? (task as any).password_authority
              : {}),
          }
          if (payload.old_code !== undefined) {
            patch.old_code = payload.old_code
            turnoverDisplay.old_code = payload.old_code
            turnoverDisplay.old_code_authority_status = 'manual_confirmed'
            passwordAuthority.old_code_status = 'manual_confirmed'
          }
          if (payload.new_code !== undefined) {
            patch.new_code = payload.new_code
            turnoverDisplay.new_code = payload.new_code
            turnoverDisplay.new_code_authority_status = 'manual_confirmed'
            passwordAuthority.new_code_status = 'manual_confirmed'
          }
          patch.turnover_display = turnoverDisplay
          patch.password_authority = passwordAuthority
        }
        if (needKeysUpdate) {
          if (actualCheckinTask) {
            const checkout0 = Number((task as any)?.keys_required_checkout ?? 1)
            const checkoutK = Number.isFinite(checkout0) && checkout0 >= 2 ? 2 : 1
            patch.keys_required_checkin = nextKeysValue
            patch.keys_required = Math.max(checkoutK, nextKeysValue)
          } else if (actualCheckoutTask) {
            patch.keys_required_checkout = nextKeysValue
            patch.keys_required = nextKeysValue
          }
        }
        const mergedCheckout = payload.checkout_time !== undefined ? payload.checkout_time : prevCheckout
        const mergedCheckin = payload.checkin_time !== undefined ? payload.checkin_time : prevCheckin
        patch.summary = cleaningSummaryWithCheckinAuthority({
          checkoutTime: mergedCheckout,
          checkinTime: mergedCheckin,
          hasCheckinTask: actualCheckinTask,
        })
        if (payload.checkin_time !== undefined) {
          Object.assign(patch, guestReadyCachePatchAfterCheckinTimeChange(task, mergedCheckin))
        }
        if (Object.keys(patch).length) await patchWorkTaskItem(task.id, patch)
      }
      if (saveResult?.manager_field_notices_version === 1 && Array.isArray(saveResult.manager_field_notices)) {
        const propertyCode = String(task?.property?.code || task?.title || '').trim()
        for (const notice of saveResult.manager_field_notices) {
          if (!notice?.eventId || !notice?.taskId || !notice?.body) continue
          void prependNotice({
            id: notice.eventId,
            type: Array.isArray(notice.changes) && notice.changes.includes('keys') ? 'key' : 'update',
            title: propertyCode ? `任务信息更新：${propertyCode}` : '任务信息更新',
            summary: String(notice.body).split('\n')[0],
            content: String(notice.body),
            data: {
              entity: 'cleaning_task',
              entityId: notice.taskId,
              action: 'open_task',
              kind: 'cleaning_task_manager_fields_updated',
              task_ids: [notice.taskId],
              changed_task_id: notice.taskId,
              changed_order_id: notice.orderId,
              task_date: notice.taskDate,
              property_code: propertyCode,
              event_id: notice.eventId,
            },
          }).catch(() => null)
        }
      } else if (changedLines.length) {
        const propertyCode = String(task?.property?.code || task?.title || '').trim() || '任务'
        const propertyAddress = String(task?.property?.address || '').trim()
        const nextFieldsKey = hashText(
          JSON.stringify({
            checkout_time: payload.checkout_time !== undefined ? payload.checkout_time : prevCheckout,
            checkin_time: payload.checkin_time !== undefined ? payload.checkin_time : prevCheckin,
            old_code_changed: payload.old_code !== undefined,
            new_code_changed: payload.new_code !== undefined,
            password_verified: !!options?.verifyFields?.length,
            guest_special_request: payload.guest_special_request !== undefined ? payload.guest_special_request : prevGuest,
            keys_required: needKeysUpdate ? nextKeysValue : prevKeys,
          }),
        )
        const body = [
          propertyCode ? `房源：${propertyCode}` : '',
          propertyAddress ? `地址：${propertyAddress}` : '',
          '任务信息已更新：',
          ...changedLines,
        ]
          .filter(Boolean)
          .join('\n')
        void prependNotice({
          id: `manager_fields:${propertyCode}:${nextFieldsKey}`,
          type: needKeysUpdate ? 'key' : 'update',
          title: `任务信息更新：${propertyCode}`,
          summary: changedLines[0] ? changedLines[0].slice(0, 30) : '信息已更新',
          content: body,
          data: {
            entity: 'cleaning_task',
            entityId: String(taskIds[0] || task?.id || ''),
            action: 'open_task',
            kind: 'cleaning_task_manager_fields_updated',
            task_ids: taskIds,
            property_code: propertyCode,
            fields_key: nextFieldsKey,
            event_id: `manager_fields:${propertyCode}:${nextFieldsKey}`,
          },
        }).catch(() => null)
      }
      if (token && user?.id) {
        const { date_from, date_to } = buildDetailFallbackRange()
        if (receiptOutcome?.supported === true) {
          const refreshed = findWorkTaskItemByAnyId(String(task.id || ''))
          if (refreshed) {
            setOldCode(oldCodeForDisplay(refreshed))
            setNewCode(newCodeForDisplay(refreshed))
          }
          if (!receiptOutcome.persisted || receiptOutcome.projectionRefreshRequired) {
            refreshFailed = !receiptOutcome.persisted
            void requestWorkTasksRefresh({
              token,
              userId: String(user.id),
              date_from,
              date_to,
              view: 'all',
              mode: 'consistency',
              reason: receiptOutcome.persisted ? 'manager_task_projection_reconcile' : 'manager_task_receipt_persist_failed',
            }).catch(() => {})
          }
        } else if (activeOperationId && receiptOutcome?.accepted !== false) {
          // Older backends do not return the authoritative receipt. Keep the
          // confirmed local values, then reconcile in the background without
          // making the save spinner wait for the 15-day task-list request.
          void (async () => {
            try {
              let refreshResult = await reconcileActiveWorkTasksAfterLocalPatch()
              if (!refreshResult) {
                refreshResult = await requestWorkTasksRefresh({ token, userId: String(user.id), date_from, date_to, view: 'all', mode: 'force', reason: 'manager_task_saved_legacy_backend' })
              }
            } catch {}
          })()
        }
      }
      setKeysDirty(false)
      const skippedAll = !saveResult || saveResult?.skipped
      Alert.alert(t('common_ok'), refreshFailed ? '已保存；本地缓存写入失败，已安排后台权威刷新，请稍后重新打开核对' : skippedAll ? '已保存（无变化）' : '已保存')
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '保存失败'))
    } finally {
      saveInFlightRef.current = false
      setSaving(false)
    }
  }

  function changedPasswordFieldsForSave(): Array<'old_code' | 'new_code'> {
    const norm = (value: any) => String(value ?? '').replace(/\s+/g, ' ').trim()
    return [
      ...(actualCheckoutTask && norm(oldCode) !== norm(oldCodeForDisplay(task)) ? ['old_code' as const] : []),
      ...(actualCheckinTask && norm(newCode) !== norm(newCodeForDisplay(task)) ? ['new_code' as const] : []),
    ]
  }

  async function previewPasswordAuthorityAndConfirm(params: {
    fields: Array<'old_code' | 'new_code'>
    title: string
    confirmLabel: string
    onConfirm: () => void
  }) {
    if (!token || !task || saving || workRecordReadOnly) return
    try {
      setSaving(true)
      const taskIds = await resolveExactPasswordTaskIds(params.fields, 'manager_password_preview_target_missing')
      const preview = await previewCleaningTaskPasswordAuthority(token, {
        task_ids: taskIds,
        fields: params.fields,
      })
      const impacts = preview.same_order_checkout_task_ids.length + preview.dependent_checkin_task_ids.length
      const lines = [
        `当前任务：${preview.selected_task_ids.length} 条`,
        `关联更新：${impacts} 条`,
        preview.blocked_source_order_ids?.length ? `有 ${preview.blocked_source_order_ids.length} 个来源存在歧义或缺少边界，将保持待核对。` : '',
        preview.requires_manual_source_confirmation ? '包含手工任务：将仅标记为人工核对，不会猜测订单来源。' : '',
        preview.note || '',
      ].filter(Boolean).join('\n')
      Alert.alert(params.title, lines, [
        { text: '取消', style: 'cancel' },
        { text: params.confirmLabel, onPress: params.onConfirm },
      ])
    } catch (error: any) {
      Alert.alert(t('common_error'), String(error?.message || '核对预览失败'))
    } finally {
      setSaving(false)
    }
  }

  async function onSaveWithPasswordPreview() {
    const changedFields = changedPasswordFieldsForSave()
    if (!changedFields.length) return onSave()
    await previewPasswordAuthorityAndConfirm({
      fields: changedFields,
      title: '确认保存密码修改？',
      confirmLabel: '确认保存',
      onConfirm: () => void onSave(),
    })
  }

  async function onVerifyPasswordAuthority() {
    const fields: Array<'old_code' | 'new_code'> = [
      ...(actualCheckoutTask ? ['old_code' as const] : []),
      ...(actualCheckinTask ? ['new_code' as const] : []),
    ]
    if (!fields.length) return
    await previewPasswordAuthorityAndConfirm({
      fields,
      title: '确认核对密码来源？',
      confirmLabel: '确认核对',
      onConfirm: () => void onSave({ verifyFields: fields }),
    })
  }

  async function addLuggagePhotos(source: 'camera' | 'library') {
    if (!token || !task || luggageUploading) return
    const remaining = 3 - luggagePhotoUrls.length
    if (remaining <= 0) return Alert.alert('已达上限', '每条临时通知最多上传 3 张照片。')
    try {
      const permission = source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!permission.granted) return Alert.alert('需要权限', source === 'camera' ? '请开启相机权限' : '请开启相册权限')
      const picked = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: 'images',
            quality: 0.75,
            allowsEditing: false,
            allowsMultipleSelection: true,
            selectionLimit: remaining,
            orderedSelection: true,
          })
      if (picked.canceled || !picked.assets?.length) return
      setLuggageUploading(true)
      const uploaded: { remoteReference: string; localUri: string }[] = []
      for (const asset of picked.assets.slice(0, remaining)) {
        const uri = String(asset.uri || '').trim()
        if (!uri) continue
        const name = String(asset.fileName || uri.split('/').pop() || `guest-luggage-${Date.now()}.jpg`)
        const mimeType = String(asset.mimeType || 'image/jpeg')
        const result = await uploadMzappMedia(token, { uri, name, mimeType }, { purpose: 'guest_luggage' })
        const remoteReference = String(result.url || '').trim()
        if (remoteReference) uploaded.push({ remoteReference, localUri: uri })
      }
      if (uploaded.length) {
        const references = uploaded.map((item) => item.remoteReference)
        setLuggagePhotoUrls((prev) => uniqueTextList([...prev, ...references]).slice(0, 3))
        setLuggageLocalPreviewByUrl((prev) => {
          const next = { ...prev }
          for (const item of uploaded) next[item.remoteReference] = item.localUri
          return next
        })
      }
    } catch (error: any) {
      Alert.alert('上传失败', String(error?.message || '请稍后重试'))
    } finally {
      setLuggageUploading(false)
    }
  }

  async function saveLuggage() {
    if (!token || !task || luggageSaving) return
    const note = luggageNote.trim()
    if (!note && !luggagePhotoUrls.length) return Alert.alert('请填写通知内容', '当天任务临时通知需要填写说明或上传照片。')
    const taskIds = cleaningTaskIdsFromTask(task)
    if (!taskIds.length) return Alert.alert('保存失败', '缺少清洁任务 ID')
    try {
      setLuggageSaving(true)
      const result = await saveGuestLuggageNotice(token, {
        task_ids: taskIds,
        note: note || null,
        photo_urls: luggagePhotoUrls.slice(0, 3),
      })
      await patchWorkTaskItem(task.id, { guest_luggage: result.guest_luggage } as any)
      setLuggageNote(String(result.guest_luggage.note || ''))
      setLuggagePhotoUrls(result.guest_luggage.photo_urls || [])
      setLuggageLocalPreviewByUrl({})
      Alert.alert('已保存', '已通知相关清洁、检查、admin 和线下经理。')
    } catch (error: any) {
      Alert.alert('保存失败', String(error?.message || '请稍后重试'))
    } finally {
      setLuggageSaving(false)
    }
  }

  async function removeLuggage() {
    const noticeId = String((task as any)?.guest_luggage?.id || '').trim()
    if (!token || !task || !noticeId || luggageSaving) return
    try {
      setLuggageSaving(true)
      await deleteGuestLuggageNotice(token, noticeId)
      await patchWorkTaskItem(task.id, { guest_luggage: null } as any)
      setLuggageNote('')
      setLuggagePhotoUrls([])
      setLuggageLocalPreviewByUrl({})
      Alert.alert('已移除', '当天任务临时通知已移除。')
    } catch (error: any) {
      Alert.alert('移除失败', String(error?.message || '请稍后重试'))
    } finally {
      setLuggageSaving(false)
    }
  }

  if (!task) {
    return (
      <View style={styles.page}>
        <Text style={styles.muted}>{resolvingRemote ? t('common_loading') : t('common_error')}</Text>
      </View>
    )
  }

  const property = task.property
  const status = String(task.status || '')
  const cleaningStatus = String((task as any)?.cleaning_status || '')
  const inspectionStatus = String((task as any)?.inspection_status || '')
  const checkedOutAt = String((task as any)?.checked_out_at || '').trim()
  const keyPhotoUrl = workRecordReadOnly
    ? historicalKeyPhotoUrl
    : String((task as any)?.key_photo_url || '').trim() || null
  const hasKeyPhoto = !!keyPhotoUrl
  const lockboxUrl = workRecordReadOnly
    ? String(historicalLockboxVideo?.url || '').trim()
    : String((task as any)?.lockbox_video_url || '').trim()
  const lockboxVideoSource = workRecordReadOnly && historicalLockboxVideo
    ? buildCleaningMediaVideoSource(token, historicalLockboxVideo.url, {
        accessTaskId: historicalLockboxVideo.taskId,
        accessSourceIds: historicalMediaSourceIds,
        mediaScope: 'manager',
      })
    : { uri: toAbsoluteUrl(lockboxUrl) }
  const historicalMediaAccess = workRecordReadOnly
    ? { accessSourceIds: historicalMediaSourceIds, mediaScope: 'manager' as const }
    : {}
  const taskType = String((task as any)?.task_type || '').trim().toLowerCase()
  const isStayoverTask = isStayoverTaskType(taskType)
  const isCheckoutLike = taskType === 'checkout_clean' || taskType === 'turnover' || !!String((task as any)?.start_time || '').trim()
  const inspectionMode = effectiveInspectionMode(task as any)
  const inspectionPlanText = inspectionModeLabel(inspectionMode, String((task as any)?.inspection_due_date || '').trim() || null)
  const isSelfComplete = isSelfCompleteMode(task as any) && (isCheckoutLike || isStayoverTask)
  const taskDate = String((task as any)?.scheduled_date || (task as any)?.date || '').trim()
  const isHistoricalTask = isBeforeToday(taskDate)
  const isTodayTask = taskDate.slice(0, 10) === ymd(new Date())
  const canEditGeneralInfo = canEditManagerFields && !saving && !isHistoricalTask && !workRecordReadOnly
  const canEditLuggage = hasAnyRole(user, ['customer_service', 'admin', 'offline_manager']) && isTodayTask && !workRecordReadOnly
  const canEditKeysOnly = canEditManagerFields && !saving && !workRecordReadOnly
  const oldCodeAuthorityLabel = passwordAuthorityLabel((task as any)?.password_authority?.old_code_status)
  const newCodeAuthorityLabel = passwordAuthorityLabel((task as any)?.password_authority?.new_code_status)
  const luggagePhotoItems = managerGuestLuggagePhotoDisplayItems(
    luggagePhotoUrls,
    luggageLocalPreviewByUrl,
    (task as any)?.guest_luggage?.id,
  )
  const guestReadyActions = availableActionsForTask(task, { roleNames, activeRole }).filter(isGuestReadyNotificationAction)
  const feedbackAction = availableActionsForTask(task, { roleNames, activeRole }).find((action) => action.id === 'report_issue') || null

  const uncleanPhotos = inspectionItems.filter((x) => x.area === 'unclean')
  const roomPhotosByArea = managerInspectionPhotoGroups(inspectionItems)
  const remoteTvRow = consumableItems.find((x) => x.item_id === 'remote_tv') || null
  const remoteAcRow = consumableItems.find((x) => x.item_id === 'remote_ac') || null
  const remoteTvPhotoUrl = normalizeUrlList(remoteTvRow?.photo_urls, remoteTvRow?.photo_url)[0] || null
  const remoteAcPhotoUrl = normalizeUrlList(remoteAcRow?.photo_urls, remoteAcRow?.photo_url)[0] || null
  const restockItems = Array.isArray((task as any)?.restock_items) ? ((task as any).restock_items as any[]) : []
  const consumableRestockPhotoRecords = consumableItems.filter((x) => {
    const itemId = String(x.item_id || '').trim()
    const photoUrls = normalizeUrlList(x.photo_urls, x.photo_url)
    if (!photoUrls.length) return false
    if (itemId === 'remote_tv' || itemId === 'remote_ac') return false
    if (CLEANING_SCENE_PHOTO_IDS.has(itemId)) return false
    return !!x.need_restock || String(x.status || '').trim().toLowerCase() === 'low' || restockItems.some((item) => String(item?.item_id || '').trim() === itemId)
  })
  const cleanerCompletionPhotoGroups = (() => {
    const groups: Array<{ key: string; label: string; urls: string[] }> = []
    const addGroup = (key: string, label: string, urls0: any) => {
      const urls = normalizeUrlList(urls0)
      if (!urls.length) return
      groups.push({ key, label, urls })
    }
    addGroup('living-room-photo', '客厅照片', livingRoomPhotoUrls)
    for (const area of ['toilet', 'living', 'sofa', 'bedroom', 'kitchen', 'shower_drain', 'remote_tv', 'vacuum_used']) {
      const urls = completionItems
        .filter((x) => x.area === area || (area === 'remote_tv' && (x.area === 'remote_controls' || x.area === 'remote_ac')))
        .map((x) => x.url)
      addGroup(`completion-${area}`, AREA_LABEL[area] || area, urls)
    }
    for (const itemId of Object.keys(CLEANING_SCENE_PHOTO_LABEL)) {
      const row = consumableItems.find((x) => x.item_id === itemId)
      addGroup(`scene-${itemId}`, CLEANING_SCENE_PHOTO_LABEL[itemId] || itemId, normalizeUrlList(row?.photo_urls, row?.photo_url))
    }
    return groups
  })()
  const restockPhotoGroups = (() => {
    const itemIds = uniqueTextList([
      ...restockItems.map((item) => item?.item_id),
      ...consumableRestockPhotoRecords.map((item) => item.item_id),
      ...restockProofs.map((item) => item.item_id),
    ])
    return itemIds.map((itemId, idx) => {
      const restockItem = restockItems.find((item) => String(item?.item_id || '').trim() === itemId) || null
      const cleanerRow = consumableRestockPhotoRecords.find((x) => x.item_id === itemId) || null
      const inspectorProof = restockProofs.find((x) => x.item_id === itemId) || null
      const label = String(restockItem?.label || cleanerRow?.item_label || itemId || `补品 ${idx + 1}`).trim()
      return {
        key: `${itemId || label}-${idx}`,
        itemId,
        label,
        cleanerPhotoUrls: normalizeUrlList(cleanerRow?.photo_urls, cleanerRow?.photo_url || restockItem?.photo_url),
        inspectorPhotoUrls: normalizeUrlList(inspectorProof?.proof_urls, inspectorProof?.proof_url),
      }
    })
  })()
  const hasPhotoLoadIssue = (source: ManagerDailyTaskPhotoSource) => photoLoadIssues.some((issue) => issue.source === source)
  const photoEmptyText = (source: ManagerDailyTaskPhotoSource, fallback = '暂无') => hasPhotoLoadIssue(source) ? '读取失败，未判定为无照片' : fallback

  async function onToggleCheckedOut() {
    if (!token) return Alert.alert(t('common_error'), '请先登录')
    if (!canEditManagerFields) return
    if (!task) return
    const taskId = String(task.id)
    const nextCheckedOutAt = checkedOutAt ? null : new Date().toISOString()
    try {
      setMarking(true)
      const taskIds = checkoutTaskIdsFromTask(task)
      await patchWorkTaskItem(taskId, { checked_out_at: nextCheckedOutAt } as any)
      if (taskIds.length) {
        await markGuestCheckedOutByTasks(token, { task_ids: taskIds, action: checkedOutAt ? 'unset' : 'set' })
      } else {
        const orderId = String((task as any)?.order_id_checkout || (task as any)?.order_id || '').trim()
        if (!orderId) throw new Error('缺少订单ID')
        await markGuestCheckedOutByOrder(token, { order_id: orderId, action: checkedOutAt ? 'unset' : 'set' })
      }
      Alert.alert(t('common_ok'), checkedOutAt ? '已取消退房' : '已标记退房，已通知清洁人员')
    } catch (e: any) {
      await patchWorkTaskItem(taskId, { checked_out_at: checkedOutAt || null } as any)
      Alert.alert(t('common_error'), String(e?.message || '操作失败'))
    } finally {
      setMarking(false)
    }
  }

  async function onToggleGuestReady(action: WorkTaskAvailableAction) {
    if (activeRole !== 'customer_service' || !task || !token || guestReadyPending || !action.enabled) {
      const disabledReason = actionDisabledReasonText(action.disabled_reason || '')
      if (disabledReason) Alert.alert('暂不可操作', disabledReason)
      return
    }
    const target = guestReadyMutationTarget(task, action)
    if (!target) {
      Alert.alert(t('common_error'), '入住订单已变化，请刷新后重试')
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
      Alert.alert(t('common_error'), '入住订单已变化，请刷新后重试')
      return
    }
    setGuestReadyPending(true)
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
      Alert.alert(t('common_ok'), action.id === 'revoke_guest_ready_notified'
        ? '已撤销“已通知客人”记录'
        : action.id === 'register_guest_ready_outside_key'
          ? '已登记“钥匙外挂”'
          : action.id === 'cancel_guest_ready_outside_key'
            ? '已取消“钥匙外挂”'
            : '已记录“已通知客人”')
    } catch (error: any) {
      Alert.alert(t('common_error'), String(error?.message || '保存失败；当前状态未改变'))
    } finally {
      setGuestReadyPending(false)
    }
  }

  return (
    <>
      <ScrollView testID="manager-task-scroll" style={styles.page} contentContainerStyle={[styles.content, { paddingBottom: Math.max(16, insets.bottom) + 10 }]} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <View style={styles.headRow}>
            <Text style={styles.title}>每日清洁</Text>
            <View style={styles.headPillsRow}>
              {isStayoverTask ? (
                <View style={[styles.pill, { backgroundColor: '#ECFDF5', borderWidth: hairline(), borderColor: '#A7F3D0' }]}>
                  <Text style={[styles.pillText, { color: '#047857' }]}>入住中清洁</Text>
                </View>
              ) : null}
              {!isStayoverTask ? (
                <View style={[styles.pill, inspectionMode === 'pending_decision' ? { backgroundColor: '#FEF3C7', borderWidth: hairline(), borderColor: '#F59E0B' } : { backgroundColor: '#EFF6FF', borderWidth: hairline(), borderColor: '#DBEAFE' }]}>
                  <Text style={[styles.pillText, inspectionMode === 'pending_decision' ? { color: '#B45309' } : { color: '#2563EB' }]}>{inspectionPlanText}</Text>
                </View>
              ) : null}
              <View style={styles.pill}>
                <Text style={styles.pillText}>{statusLabelZh(status, task)}</Text>
              </View>
            </View>
          </View>
          <View style={styles.metaRow}>
            <Ionicons name="home-outline" size={moderateScale(14)} color="#2563EB" />
            <Text style={styles.metaText} numberOfLines={2}>
              {property?.code || task.title}
            </Text>
          </View>
        </View>

        <WorkRecordReadOnlyInfo task={task} token={token} showGuestLuggage={false} />

        {photoLoadIssues.length ? (
          <View testID="manager-photo-load-issues" style={styles.photoIssueCard}>
            <Text style={styles.photoIssueTitle}>照片读取失败，不能判定为“没有照片”</Text>
            {photoLoadIssues.map((issue) => (
              <Text key={`${issue.source}-${issue.task_id}-${issue.status}-${issue.code || ''}`} style={styles.photoIssueText}>
                {`${issue.source_label} · 任务 ID ${issue.task_id}：${issue.message}`}
              </Text>
            ))}
            <Pressable
              testID="manager-photo-retry"
              onPress={() => void loadTaskPhotos()}
              disabled={photosLoading}
              style={({ pressed }) => [styles.photoRetryButton, pressed ? styles.pressed : null, photosLoading ? styles.photoRetryButtonDisabled : null]}
            >
              <Text style={styles.photoRetryText}>{photosLoading ? '读取中...' : '重试读取照片'}</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>客服信息</Text>
            {!canEditManagerFields ? <Text style={styles.mutedSmall}>仅客服、admin、线下经理可编辑</Text> : null}
          </View>
          {isHistoricalTask ? <Text style={styles.mutedSmall}>历史任务仅可修改需挂钥匙套数；时间、密码、客需不可修改</Text> : null}
          <View style={styles.row2Compact}>
            <View style={styles.formHalf}>
              <Text style={styles.label}>退房时间</Text>
              <TextInput value={checkoutTime} onChangeText={setCheckoutTime} editable={canEditGeneralInfo} style={[styles.input, !canEditGeneralInfo ? styles.inputDisabled : null]} placeholder="例如 11am" placeholderTextColor="#9CA3AF" />
            </View>
            <View style={styles.formHalf}>
              <Text style={styles.label}>{actualCheckinTask ? '入住时间' : '入住时间备注'}</Text>
              <TextInput testID="manager-checkin-time" value={checkinTime} onChangeText={setCheckinTime} editable={canEditGeneralInfo} style={[styles.input, !canEditGeneralInfo ? styles.inputDisabled : null]} placeholder="例如 2pm" placeholderTextColor="#9CA3AF" />
              {!actualCheckinTask ? <Text style={styles.fieldHint}>仅记录时间，不会创建入住任务</Text> : null}
            </View>
          </View>
          <View style={styles.row2Compact}>
            {actualCheckoutTask ? (
              <View style={styles.formHalf}>
                <Text style={styles.label}>旧密码</Text>
                <TextInput value={oldCode} onChangeText={setOldCode} editable={canEditGeneralInfo} style={[styles.input, !canEditGeneralInfo ? styles.inputDisabled : null]} placeholder="旧密码" placeholderTextColor="#9CA3AF" />
                <Text testID="manager-old-code-authority" style={styles.fieldHint}>{oldCodeAuthorityLabel}</Text>
              </View>
            ) : null}
            {actualCheckinTask ? (
              <View style={styles.formHalf}>
                <Text style={styles.label}>新密码</Text>
                <TextInput value={newCode} onChangeText={setNewCode} editable={canEditGeneralInfo} style={[styles.input, !canEditGeneralInfo ? styles.inputDisabled : null]} placeholder="新密码" placeholderTextColor="#9CA3AF" />
                <Text testID="manager-new-code-authority" style={styles.fieldHint}>{newCodeAuthorityLabel}</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.fieldCompact}>
            <Text style={styles.label}>客人特殊需求</Text>
            <TextInput
              testID="manager-guest-note"
              value={guestNote}
              onChangeText={(v) => setGuestNote(v.slice(0, 1500))}
              editable={canEditGeneralInfo}
              style={[styles.input, styles.textarea, !canEditGeneralInfo ? styles.inputDisabled : null]}
              placeholder="备注（可选）"
              placeholderTextColor="#9CA3AF"
              multiline
            />
          </View>
          {!isStayoverTask ? (
            <View style={styles.fieldCompact}>
              <View testID="manager-keys-row" style={styles.keyRequirementRow}>
                <View style={styles.keyRequirementValueWrap}>
                  <Text style={[styles.label, styles.keyRequirementLabel]}>需挂钥匙套数</Text>
                  <Text testID="manager-keys-current" style={styles.keyRequirementValue}>{`${keysRequired} 套`}</Text>
                </View>
                <Pressable
                  testID="manager-keys-edit"
                  accessibilityRole="button"
                  accessibilityLabel="修改需挂钥匙套数"
                  onPress={() => setKeysEditorOpen(true)}
                  disabled={!canEditKeysOnly || keysEditorOpen}
                  style={({ pressed }) => [styles.keyRequirementEditButton, !canEditKeysOnly || keysEditorOpen ? styles.keyRequirementEditButtonDisabled : null, pressed ? styles.pressed : null]}
                >
                  <Text style={styles.keyRequirementEditText}>修改</Text>
                </Pressable>
              </View>
              {keysEditorOpen ? (
                <View testID="manager-keys-editor" style={styles.keyRequirementEditor}>
                  <Text style={styles.mutedSmall}>选择套数后仍需点击“保存修改”才会提交。</Text>
                  <View style={styles.pillsRow}>
                    {[1, 2].map((value) => (
                      <Pressable
                        key={value}
                        testID={`manager-keys-option-${value}`}
                        accessibilityRole="button"
                        accessibilityLabel={`选择 ${value} 套钥匙`}
                        accessibilityState={{ selected: keysRequired === value }}
                        onPress={() => {
                          setKeysRequired(value)
                          setKeysDirty(true)
                          setKeysEditorOpen(false)
                        }}
                        disabled={!canEditKeysOnly}
                        style={({ pressed }) => [styles.pillBtn, keysRequired === value ? styles.pillBtnOn : null, pressed ? styles.pressed : null]}
                      >
                        <Text style={[styles.pillBtnText, keysRequired === value ? styles.pillBtnTextOn : null]}>{`${value} 套`}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Pressable
                    testID="manager-keys-cancel"
                    accessibilityRole="button"
                    accessibilityLabel="取消修改需挂钥匙套数"
                    onPress={() => setKeysEditorOpen(false)}
                    disabled={!canEditKeysOnly}
                    style={({ pressed }) => [styles.keyRequirementCancelButton, pressed ? styles.pressed : null]}
                  >
                    <Text style={styles.keyRequirementCancelText}>取消</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
          {!workRecordReadOnly ? (
            <View style={styles.luggageActions}>
              <Pressable
                testID="manager-password-authority-verify"
                accessibilityRole="button"
                accessibilityLabel="预览并核对密码来源"
                onPress={() => void onVerifyPasswordAuthority()}
                disabled={!canEditGeneralInfo || saving}
                style={({ pressed }) => [styles.grayBtnFull, !canEditGeneralInfo || saving ? styles.primaryBtnDisabled : null, pressed ? styles.pressed : null]}
              >
                <Text style={styles.grayText}>核对密码来源</Text>
              </Pressable>
              <Pressable
                onPress={() => void onSaveWithPasswordPreview()}
                disabled={!canEditManagerFields || saving}
                style={({ pressed }) => [styles.primaryBtnFull, !canEditManagerFields || saving ? styles.primaryBtnDisabled : null, pressed ? styles.pressed : null]}
              >
                <Text style={styles.primaryText}>{saving ? t('common_loading') : '保存修改'}</Text>
              </Pressable>
            </View>
          ) : null}
          {guestReadyActions.map((action) => (
            <Pressable
              key={action.id}
              testID={`manager-guest-ready-action-${action.id}`}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              onPress={() => void onToggleGuestReady(action)}
              disabled={guestReadyPending || (!action.enabled && !action.disabled_reason)}
              style={({ pressed }) => [
                styles.grayBtnFull,
                guestReadyPending || !action.enabled ? styles.guestReadyBtnDisabled : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text style={styles.grayText}>{guestReadyPending ? '保存中...' : action.label}</Text>
            </Pressable>
          ))}
          {feedbackAction ? (
            <Pressable
              testID="manager-feedback-action"
              onPress={() => {
                const route = navigationForWorkTaskAction(task, feedbackAction)
                if (route) props.navigation.navigate(route.screen as any, route.params as any)
              }}
              style={({ pressed }) => [styles.grayBtnFull, pressed ? styles.pressed : null]}
            >
              <Text style={styles.grayText}>{feedbackAction.label}</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.card}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>当天任务临时通知</Text>
            {!canEditLuggage ? <Text style={styles.mutedSmall}>仅当天任务可编辑</Text> : null}
          </View>
          {!workRecordReadOnly ? (
            <>
              <Text style={styles.luggageWarning}>用于发布仅与当天任务有关的临时事项。保存后会醒目通知相关清洁和检查人员。</Text>
              <TextInput
                value={luggageNote}
                onChangeText={(value) => setLuggageNote(value.slice(0, 1500))}
                editable={canEditLuggage && !luggageSaving}
                style={[styles.input, styles.textarea, !canEditLuggage ? styles.inputDisabled : null]}
                placeholder="通知说明（可选），例如：客人物品放在客厅，请勿移动"
                placeholderTextColor="#9CA3AF"
                multiline
              />
              <View style={styles.luggagePhotos}>
                {luggagePhotoItems.map((photo, index) => (
                  <View key={`${photo.remoteReference}-${index}`} style={styles.luggagePhotoItem}>
                    <CleaningMediaImage
                      token={token}
                      localUri={photo.localUri}
                      remoteReference={photo.remoteReference}
                      guestLuggageId={photo.guestLuggageId}
                      style={styles.luggagePhoto}
                    />
                    {canEditLuggage ? (
                      <Pressable
                        onPress={() => {
                          setLuggagePhotoUrls((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
                          setLuggageLocalPreviewByUrl((prev) => {
                            const next = { ...prev }
                            delete next[photo.remoteReference]
                            return next
                          })
                        }}
                        style={({ pressed }) => [styles.luggageRemovePhoto, pressed ? styles.pressed : null]}
                      >
                        <Ionicons name="close-circle" size={moderateScale(22)} color="#DC2626" />
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
              {canEditLuggage && luggagePhotoUrls.length < 3 ? (
                <View style={styles.row2Compact}>
                  <Pressable
                    onPress={() => addLuggagePhotos('camera')}
                    disabled={luggageUploading || luggageSaving}
                    style={({ pressed }) => [styles.grayBtnFull, styles.luggageAddButton, pressed ? styles.pressed : null]}
                  >
                    <Text style={styles.grayText}>{luggageUploading ? '上传中...' : '拍照'}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => addLuggagePhotos('library')}
                    disabled={luggageUploading || luggageSaving}
                    style={({ pressed }) => [styles.grayBtnFull, styles.luggageAddButton, pressed ? styles.pressed : null]}
                  >
                    <Text style={styles.grayText}>从相册选择</Text>
                  </Pressable>
                </View>
              ) : null}
              <Text style={styles.mutedSmall}>{`已选择 ${luggagePhotoUrls.length}/3 张，照片可选。`}</Text>
              {canEditLuggage ? (
                <View style={styles.luggageActions}>
                  <Pressable
                    onPress={saveLuggage}
                    disabled={luggageSaving || luggageUploading || (!luggageNote.trim() && !luggagePhotoUrls.length)}
                    style={({ pressed }) => [styles.primaryBtnFull, luggageSaving || luggageUploading || (!luggageNote.trim() && !luggagePhotoUrls.length) ? styles.primaryBtnDisabled : null, pressed ? styles.pressed : null]}
                  >
                    <Text style={styles.primaryText}>{luggageSaving ? '保存中...' : '保存并通知'}</Text>
                  </Pressable>
                  {(task as any)?.guest_luggage?.id ? (
                    <Pressable
                      onPress={() => Alert.alert('确认移除？', '移除后执行人员将不再看到此临时通知。', [
                        { text: '取消', style: 'cancel' },
                        { text: '移除', style: 'destructive', onPress: removeLuggage },
                      ])}
                      disabled={luggageSaving}
                      style={({ pressed }) => [styles.grayBtnFull, pressed ? styles.pressed : null]}
                    >
                      <Text style={[styles.grayText, { color: '#DC2626' }]}>移除提醒</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </>
          ) : null}
          <GuestLuggageCard
            notice={(task as any)?.guest_luggage || null}
            token={token}
            showAcknowledgementSummary
            hideHeader={workRecordReadOnly}
            compact
          />
        </View>

        {!isStayoverTask ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>钥匙与挂钥匙视频</Text>
          <Text style={styles.mutedSmall}>这里展示已上传的钥匙照片、挂钥匙视频（如有）。</Text>
          {hasKeyPhoto ? (
            <Pressable
              onPress={() => {
                setViewerUrl(String(keyPhotoUrl))
                setViewerOpen(true)
              }}
              style={({ pressed }) => [styles.mediaThumbWrap, pressed ? styles.pressed : null]}
            >
              <CleaningMediaImage token={token} remoteReference={String(keyPhotoUrl)} {...historicalMediaAccess} style={styles.mediaThumb} resizeMode="contain" />
              <Text style={styles.mediaLabel}>钥匙照片</Text>
            </Pressable>
          ) : null}
          {lockboxUrl && lockboxVideoSource.uri ? (
            <View style={styles.videoWrap}>
              <Video source={lockboxVideoSource} style={styles.video} resizeMode={ResizeMode.CONTAIN} shouldPlay={false} useNativeControls />
              <Text style={styles.mediaLabel}>挂钥匙视频</Text>
            </View>
          ) : null}
          {!hasKeyPhoto && !lockboxUrl ? <Text style={styles.mutedSmall}>暂无钥匙照片或挂钥匙视频</Text> : null}
        </View>
        ) : null}

        {canSeeUnclean && !isStayoverTask ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>清洁问题照片（检查员拍摄）</Text>
            {photosLoading ? <Text style={styles.mutedSmall}>{t('common_loading')}</Text> : null}
            {uncleanPhotos.length ? (
              <View style={styles.grid}>
                {uncleanPhotos.map((x, idx) => (
                  <Pressable
                    key={`${x.url}-${idx}`}
                    onPress={() => {
                      setViewerUrl(x.url)
                      setViewerOpen(true)
                    }}
                    style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                  >
                    <CleaningMediaImage token={token} remoteReference={x.url} {...historicalMediaAccess} style={styles.gridImg} />
                  </Pressable>
                ))}
              </View>
            ) : (
              <Text style={styles.mutedSmall}>{photoEmptyText('inspection')}</Text>
            )}
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>清洁现场照片</Text>
          {photosLoading ? <Text style={styles.mutedSmall}>{t('common_loading')}</Text> : null}
          <View style={styles.mediaStack}>
            <View style={styles.mediaSection}>
              <Text style={styles.columnTitle}>客厅照片</Text>
              {livingRoomPhotoUrls.length ? (
                <View style={styles.grid}>
                  {livingRoomPhotoUrls.map((url, idx) => (
                    <Pressable
                      key={`${url}-${idx}`}
                      onPress={() => {
                        setViewerUrl(url)
                        setViewerOpen(true)
                      }}
                      style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                    >
                      <CleaningMediaImage token={token} remoteReference={url} {...historicalMediaAccess} style={styles.gridImg} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text style={styles.mutedSmall}>{photoEmptyText('consumables')}</Text>
              )}
            </View>
            <View style={styles.mediaSection}>
              <Text style={styles.columnTitle}>遥控器照片</Text>
              {remoteTvPhotoUrl || remoteAcPhotoUrl ? (
                <View style={styles.grid}>
                  {remoteTvPhotoUrl ? (
                    <Pressable
                      onPress={() => {
                        setViewerUrl(remoteTvPhotoUrl)
                        setViewerOpen(true)
                      }}
                      style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                    >
                      <CleaningMediaImage token={token} remoteReference={remoteTvPhotoUrl} {...historicalMediaAccess} style={styles.gridImg} />
                      <Text style={styles.mediaLabel}>电视遥控器</Text>
                    </Pressable>
                  ) : null}
                  {remoteAcPhotoUrl ? (
                    <Pressable
                      onPress={() => {
                        setViewerUrl(remoteAcPhotoUrl)
                        setViewerOpen(true)
                      }}
                      style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                    >
                      <CleaningMediaImage token={token} remoteReference={remoteAcPhotoUrl} {...historicalMediaAccess} style={styles.gridImg} />
                      <Text style={styles.mediaLabel}>空调遥控器</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.mutedSmall}>{photoEmptyText('consumables')}</Text>
              )}
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>清洁完成照片</Text>
          {photosLoading ? <Text style={styles.mutedSmall}>{t('common_loading')}</Text> : null}
          {cleanerCompletionPhotoGroups.length ? (
            <View style={styles.grid}>
              {cleanerCompletionPhotoGroups.flatMap((g) => g.urls.map((url, idx) => (
                <Pressable
                  key={`${g.key}-${url}-${idx}`}
                  onPress={() => {
                    setViewerUrl(url)
                    setViewerOpen(true)
                  }}
                  style={({ pressed }) => [styles.gridItem, styles.completionPhotoItem, pressed ? styles.pressed : null]}
                >
                  <CleaningMediaImage token={token} remoteReference={url} {...historicalMediaAccess} style={styles.gridImg} />
                  <Text style={styles.photoGalleryLabel} numberOfLines={2}>{g.label}</Text>
                </Pressable>
              )))}
            </View>
          ) : (
            <Text style={styles.mutedSmall}>{photoEmptyText('completion')}</Text>
          )}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>检查照片</Text>
          {photosLoading ? <Text style={styles.mutedSmall}>{t('common_loading')}</Text> : null}
          {roomPhotosByArea.map((g) => (
            <View key={`inspection-${g.area}`} style={styles.group}>
              <Text style={styles.groupTitle}>{AREA_LABEL[g.area] || g.area}</Text>
              {g.inspectorItems.length ? (
                <View style={styles.grid}>
                  {g.inspectorItems.map((x, idx) => (
                    <Pressable
                      key={`inspector-${g.area}-${x.url}-${idx}`}
                      onPress={() => {
                        setViewerUrl(x.url)
                        setViewerOpen(true)
                      }}
                      style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                    >
                  <CleaningMediaImage token={token} remoteReference={x.url} {...historicalMediaAccess} style={styles.gridImg} />
                    </Pressable>
                  ))}
                </View>
              ) : (
                <Text style={styles.mutedSmall}>{photoEmptyText('inspection')}</Text>
              )}
            </View>
          ))}
        </View>

        {!isStayoverTask ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>补品照片记录</Text>
          {photosLoading ? <Text style={styles.mutedSmall}>{t('common_loading')}</Text> : null}
          {restockPhotoGroups.length ? (
            restockPhotoGroups.map((group) => {
              return (
                <View key={group.key} style={styles.group}>
                  <Text style={styles.groupTitle}>{group.label}</Text>
                  <View style={styles.mediaStack}>
                    <View style={styles.mediaSection}>
                      <Text style={styles.columnTitle}>清洁拍的</Text>
                      {group.cleanerPhotoUrls.length ? (
                        <View style={styles.grid}>
                          {group.cleanerPhotoUrls.map((photoUrl, photoIdx) => (
                            <Pressable
                              key={`cleaner-proof-${group.itemId}-${photoIdx}`}
                              onPress={() => {
                                setViewerUrl(photoUrl)
                                setViewerOpen(true)
                              }}
                              style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                            >
                              <CleaningMediaImage token={token} remoteReference={photoUrl} {...historicalMediaAccess} style={styles.gridImg} />
                            </Pressable>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.mutedSmall}>{photoEmptyText('consumables')}</Text>
                      )}
                    </View>
                    <View style={styles.mediaSection}>
                      <Text style={styles.columnTitle}>检查补拍</Text>
                      {group.inspectorPhotoUrls.length ? (
                        <View style={styles.grid}>
                          {group.inspectorPhotoUrls.map((photoUrl, photoIdx) => (
                            <Pressable
                              key={`inspector-proof-${group.itemId}-${photoIdx}`}
                              onPress={() => {
                                setViewerUrl(photoUrl)
                                setViewerOpen(true)
                              }}
                              style={({ pressed }) => [styles.gridItem, pressed ? styles.pressed : null]}
                            >
                              <CleaningMediaImage token={token} remoteReference={photoUrl} {...historicalMediaAccess} style={styles.gridImg} />
                            </Pressable>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.mutedSmall}>{photoEmptyText('restock')}</Text>
                      )}
                    </View>
                  </View>
                </View>
              )
            })
          ) : (
            <Text style={styles.mutedSmall}>{photoEmptyText('restock', '暂无补品照片记录')}</Text>
          )}
        </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={viewerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setViewerOpen(false)
          setViewerUrl(null)
        }}
      >
        <Pressable
          style={styles.viewerMask}
          onPress={() => {
            setViewerOpen(false)
            setViewerUrl(null)
          }}
        >
          <View style={styles.viewerTopRow} pointerEvents="none">
            <Text style={styles.viewerCloseText}>点击任意位置关闭</Text>
          </View>
          {viewerUrl ? (
            <CleaningMediaPreview token={token} reference={viewerUrl} {...historicalMediaAccess} style={styles.viewerImg} />
          ) : null}
        </Pressable>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F6F7FB' },
  content: { padding: 16 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 12, borderWidth: hairline(), borderColor: '#EEF0F6', marginBottom: 12 },
  headRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  headPillsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', flexShrink: 1, maxWidth: '72%' },
  title: { flex: 1, minWidth: 0, flexShrink: 1, fontSize: 16, fontWeight: '900', color: '#111827' },
  pill: { minHeight: 28, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: '#EFF6FF', borderWidth: hairline(), borderColor: '#DBEAFE', alignItems: 'center', justifyContent: 'center', maxWidth: '100%' },
  pillText: { color: '#2563EB', fontWeight: '900', fontSize: 12, textAlign: 'center' },
  metaRow: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaText: { flex: 1, minWidth: 0, color: '#111827', fontWeight: '900', flexShrink: 1 },
  addr: { marginTop: 6, color: '#6B7280', fontWeight: '700' },
  kvRow: { marginTop: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  kvLabel: { color: '#6B7280', fontWeight: '800' },
  kvValue: { color: '#111827', fontWeight: '900', flexShrink: 1 },

  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' },
  sectionTitle: { color: '#111827', fontWeight: '900' },
  muted: { color: '#6B7280', fontWeight: '700' },
  mutedSmall: { marginTop: 8, color: '#6B7280', fontWeight: '700', fontSize: 12 },
  photoIssueCard: { marginBottom: 12, padding: 12, borderRadius: 14, backgroundColor: '#FFF7ED', borderWidth: hairline(), borderColor: '#FDBA74' },
  photoIssueTitle: { color: '#9A3412', fontWeight: '900', fontSize: 13 },
  photoIssueText: { marginTop: 6, color: '#9A3412', fontWeight: '700', fontSize: 12, lineHeight: 18 },
  photoRetryButton: { marginTop: 10, minHeight: 44, borderRadius: 12, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 0 },
  photoRetryButtonDisabled: { backgroundColor: '#93C5FD' },
  photoRetryText: { color: '#FFFFFF', fontWeight: '900' },
  field: { marginTop: 10 },
  fieldCompact: { marginTop: 8 },
  label: { color: '#111827', fontWeight: '900', marginBottom: 8 },
  fieldHint: { marginTop: 6, color: '#6B7280', fontWeight: '700', fontSize: 12, lineHeight: 18 },
  input: { height: 44, borderRadius: 12, borderWidth: hairline(), borderColor: '#D1D5DB', paddingHorizontal: 12, fontWeight: '800', color: '#111827' },
  inputDisabled: { backgroundColor: '#F3F4F6', color: '#9CA3AF' },
  textarea: { height: 84, paddingTop: 12, textAlignVertical: 'top' },
  row2: { marginTop: 10, flexDirection: 'row', gap: 10 },
  row2Compact: { marginTop: 8, flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  formHalf: { flex: 1, minWidth: 130 },
  pillsRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  pillBtn: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: '#F3F4F6', borderWidth: hairline(), borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center' },
  pillBtnOn: { backgroundColor: '#EFF6FF', borderColor: '#DBEAFE' },
  pillBtnText: { color: '#6B7280', fontWeight: '900' },
  pillBtnTextOn: { color: '#2563EB' },
  keyRequirementRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  keyRequirementValueWrap: { flex: 1, minWidth: 150 },
  keyRequirementLabel: { marginBottom: 4 },
  keyRequirementValue: { color: '#111827', fontWeight: '900', fontSize: 16 },
  keyRequirementEditButton: { minHeight: 44, minWidth: 76, paddingHorizontal: 16, borderRadius: 12, backgroundColor: '#EFF6FF', borderWidth: hairline(), borderColor: '#BFDBFE', alignItems: 'center', justifyContent: 'center' },
  keyRequirementEditButtonDisabled: { opacity: 0.55 },
  keyRequirementEditText: { color: '#2563EB', fontWeight: '900' },
  keyRequirementEditor: { marginTop: 8, padding: 10, borderRadius: 12, backgroundColor: '#F9FAFB', borderWidth: hairline(), borderColor: '#E5E7EB' },
  keyRequirementCancelButton: { minHeight: 44, marginTop: 8, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  keyRequirementCancelText: { color: '#6B7280', fontWeight: '900' },

  checkoutBtn: { marginTop: 10, minHeight: 44, borderRadius: 12, backgroundColor: '#E0F2FE', borderWidth: hairline(), borderColor: '#BAE6FD', alignItems: 'center', justifyContent: 'center' },
  checkoutBtnDisabled: { backgroundColor: '#BAE6FD' },
  checkoutText: { color: '#0369A1', fontWeight: '900' },

  grayBtnFull: { marginTop: 10, minHeight: 44, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 12, backgroundColor: '#F3F4F6', borderWidth: hairline(), borderColor: '#E5E7EB', alignItems: 'center', justifyContent: 'center' },
  guestReadyBtnDisabled: { opacity: 0.55 },
  grayText: { color: '#111827', fontWeight: '900', textAlign: 'center' },
  primaryBtnFull: { marginTop: 12, minHeight: 44, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 12, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center' },
  primaryBtnDisabled: { backgroundColor: '#93C5FD' },
  primaryText: { color: '#FFFFFF', fontWeight: '900', textAlign: 'center' },
  pressed: { opacity: 0.92 },
  luggageWarning: { marginTop: 8, color: '#B91C1C', fontWeight: '800', fontSize: 12, lineHeight: 18 },
  luggagePhotos: { marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  luggagePhotoItem: { width: 92, height: 92, borderRadius: 12, overflow: 'hidden', borderWidth: hairline(), borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' },
  luggagePhoto: { width: '100%', height: '100%' },
  luggageRemovePhoto: { position: 'absolute', top: 3, right: 3, width: 26, height: 26, borderRadius: 13, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  luggageAddButton: { flex: 1, minWidth: 130, marginTop: 0 },
  luggageActions: { marginTop: 2 },

  mediaThumbWrap: { width: '100%', marginTop: 10, borderRadius: 14, overflow: 'hidden', borderWidth: hairline(), borderColor: '#EEF0F6', backgroundColor: '#0B0F17', paddingBottom: 10 },
  mediaThumb: { width: '100%', height: 220, backgroundColor: '#0B0F17' },
  mediaLabel: { marginTop: 8, color: '#6B7280', fontWeight: '800' },
  videoWrap: { marginTop: 10, borderRadius: 14, overflow: 'hidden', borderWidth: hairline(), borderColor: '#EEF0F6', backgroundColor: '#0B0F17', paddingBottom: 10 },
  video: { width: '100%', height: 220, backgroundColor: '#0B0F17' },

  group: { marginTop: 12, paddingTop: 12, borderTopWidth: hairline(), borderTopColor: '#EEF0F6' },
  groupTitle: { color: '#111827', fontWeight: '900' },
  mediaStack: { marginTop: 10, gap: 12 },
  mediaSection: { minWidth: 0 },
  columnTitle: { color: '#6B7280', fontWeight: '800', fontSize: 12, marginBottom: 8 },
  fullWidthMediaCard: { width: 96, borderRadius: 14, overflow: 'hidden', borderWidth: hairline(), borderColor: '#EEF0F6', backgroundColor: '#F3F4F6' },
  fullWidthImg: { width: 96, height: 96, backgroundColor: '#F3F4F6' },
  grid: { marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  gridItem: { width: 96, borderRadius: 14, overflow: 'hidden', borderWidth: hairline(), borderColor: '#EEF0F6', backgroundColor: '#F3F4F6' },
  gridImg: { width: 96, height: 96, backgroundColor: '#F3F4F6' },
  completionPhotoItem: { backgroundColor: '#FFFFFF' },
  photoGalleryLabel: { paddingHorizontal: 5, paddingVertical: 5, color: '#374151', fontSize: 10, lineHeight: 12, fontWeight: '800' },

  viewerMask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)' },
  viewerTopRow: { position: 'absolute', top: 0, left: 0, right: 0, height: 54, paddingHorizontal: 12, justifyContent: 'center', zIndex: 2 },
  viewerCloseText: { color: '#FFFFFF', fontWeight: '900' },
  viewerImg: { flex: 1 },
})
