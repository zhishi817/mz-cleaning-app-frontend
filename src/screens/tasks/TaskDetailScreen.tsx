import { exactFollowupRouteId } from '../../lib/workTaskDetailPolicy'
import { deepCleaningBeforeDraftKey } from '../../lib/deepCleaningCompletion'
import { buildMediaWatermark, mediaOperatorName } from '../../lib/mediaWatermark'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import * as Clipboard from 'expo-clipboard'
import * as ImagePicker from 'expo-image-picker'
import { ResizeMode, Video } from 'expo-av'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { API_BASE_URL } from '../../config/env'
import { useAuth } from '../../lib/auth'
import { useAppRestartBlocker, useAppRestartScreenFocus } from '../../lib/appRestartSafety'
import { cleaningTaskTitleSuffix, effectiveInspectionMode, inspectionModeLabel, inspectionScopeLabel, isCheckinSiteExecutionTask, isKeyHandoverExecutionTask, isPasswordOnlyInspectionTask, isSelfCompleteMode, isStayoverTaskType, taskPersonnelPresentation } from '../../lib/cleaningInspection'
import { useI18n } from '../../lib/i18n'
import {
  discardKeyUpload,
  enqueueKeyUpload,
  getKeyUploadQueueItem,
  getKeyUploadVisibleError,
  processKeyUploadQueue,
  selectKeyPhotoEffectiveState,
  subscribeKeyUploadQueue,
  type KeyUploadQueueItem,
} from '../../lib/keyUploadQueue'
import { hairline, isCompactWidth, moderateScale } from '../../lib/scale'
import { layoutTokens } from '../../lib/theme'
import { canViewReadOnlyWorkRecordLockCodes, findWorkTaskItemByAnyId, getWorkTasksSnapshot, patchWorkTaskItem, patchWorkTaskItems, reconcileActiveWorkTasksAfterLocalPatch, requestWorkTasksRefresh, type WorkTaskItem, type WorkTasksView, subscribeWorkTasks } from '../../lib/workTasksStore'
import type { TasksStackParamList } from '../../navigation/RootNavigator'
import { consumeFollowupNavigationReceipt, getFollowupWorkTask, appendWorkTaskCompletionPhotos, changeGuestReadyNotification, deleteKeyPhoto, getWorkTaskFormPhotos, listCleaningAppPropertyCodes, listUsers, markGuestCheckedOutByOrder, markGuestCheckedOutByTasks, markWorkTask, submitDeepCleaningCompletion, submitMaintenanceExecutorAction, updateCleaningOfflineTask, updateWorkTaskPhotos, uploadMzappMedia } from '../../lib/api'
import GuestLuggageCard from '../../components/GuestLuggageCard'
import { normalizeHttpUrl } from '../../lib/urls'
import { isPropertyFollowupTask, propertyFollowupTaskDetail, propertyFollowupTaskTitle } from '../../lib/propertyFollowupTaskDisplay'
import { resolveKeyRequirementTags } from '../../lib/keyRequirementTags'
import {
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
import CleaningMediaImage from '../../components/CleaningMediaImage'
import CleaningMediaPreview from '../../components/CleaningMediaPreview'
import AppButton from '../../components/ui/AppButton'
import WorkerCorrectionCard, { type InlineWorkerCorrection } from './WorkerCorrectionCard'
import RepairBeforeGallery from './RepairBeforeGallery'
import RepairPhotoSourceButtons from './RepairPhotoSourceButtons'
import WorkerVisitContextCard, { RepairDetailSection } from './WorkerVisitContextCard'
import FieldReplenishmentCard from './FieldReplenishmentCard'
import AppIconButton from '../../components/ui/AppIconButton'
import { actionDisabledReasonText, availableActionsForTask, guestReadyMutationTarget, guestReadyNotificationForActiveRole, guestReadyOperationId, guestReadyOutsideKeyForActiveRole, mergeGuestReadyNotificationActions, navigationForWorkTaskAction, workTaskMatchesGuestReadyTarget } from '../../lib/workTaskActions'
import type { WorkTaskAvailableAction } from '../../lib/api'
import { draftFileExists, persistCompressedDraftMedia } from '../../lib/localMediaDrafts'
import {
  clearMaintenanceCompletionPhotoDraft,
  createMaintenanceCompletionPhotoMediaId,
  getMaintenanceCompletionPhotoDraft,
  removeMaintenanceCompletionPhotoDraft,
  setMaintenanceCompletionPhotoDraft,
  type MaintenanceCompletionPhotoDraft,
} from '../../lib/maintenanceCompletionPhotoDraft'
import {
  clearPendingWorkTaskCompletionPhotoReferences,
  getPendingWorkTaskCompletionPhotoReferences,
  normalizePendingCompletionPhotoReferences,
  setPendingWorkTaskCompletionPhotoReferences,
} from '../../lib/workTaskCompletionPhotoPending'
import { taskBusinessDateKey } from '../../lib/taskBusinessDate'
import { dailyTaskPhaseHistoryLines } from '../../lib/dailyTaskPresentation'
import { mergeTaskFormPhotos, taskFormPhotoReadOnlyRelationIds, type TaskFormPhoto } from '../../lib/taskFormPhotos'
import { buildCleaningMediaVideoSource } from '../../lib/cleaningMedia'
import { hasPermission } from '../../lib/roles'

type Props = NativeStackScreenProps<TasksStackParamList, 'TaskDetail'>
type OfflineEditUserOption = { id: string; username?: string | null; display_name?: string | null }
type OfflineEditPropertyOption = { id: string; code: string; region?: string | null }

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

function extractFirstUrl(text: any) {
  const s = String(text || '')
  const m = s.match(/https?:\/\/[^\s)]+/i)
  return m?.[0] ? String(m[0]) : null
}

function normalizeBase(base: string) {
  return String(base || '').trim().replace(/\/+$/g, '')
}

function toAbsoluteUrl(rawUrl: any) {
  const value = String(rawUrl ?? '').trim()
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  if (value.startsWith('//')) return `https:${value}`
  const base = normalizeBase(API_BASE_URL)
  const root = base.replace(/\/auth\/?$/g, '').replace(/\/api\/?$/g, '')
  if (!root) return value
  return value.startsWith('/') ? `${root}${value}` : value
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

function photoUrlsFromText(text: any) {
  const s = String(text || '').trim()
  if (!s) return []
  return Array.from(
    new Set(
      s
        .split('\n')
        .map((line) => String(line || '').trim())
        .filter((line) => /^照片\s*\d*\s*:/i.test(line))
        .map((line) => extractFirstUrl(line))
        .filter(Boolean)
        .map((url) => String(url || '').trim()),
    ),
  )
}

function normalizePhotoUrls(input: any) {
  const values = Array.isArray(input) ? input : []
  return Array.from(new Set(values.map((item) => String(item || '').trim()).filter(Boolean)))
}

function taskFormPhotoLabel(photo: TaskFormPhoto, index: number) {
  const label = String(photo.label || '').trim()
  if (label) return label
  const area = String(photo.area || '').trim()
  if (area) return area
  if (photo.source === 'inspection') return `检查照片 ${index + 1}`
  if (photo.source === 'completion') return `清洁照片 ${index + 1}`
  return `任务照片 ${index + 1}`
}

function offlineEditUserName(user: OfflineEditUserOption) {
  return String(user.display_name || user.username || user.id || '').trim() || user.id
}

function urgencyMeta(value: any) {
  const s = String(value || '').trim().toLowerCase()
  if (!s) return null
  if (s === 'urgent') return { text: '紧急', pill: styles.urgencyUrgent, textStyle: styles.urgencyUrgentText }
  if (s === 'high') return { text: '高优先', pill: styles.urgencyHigh, textStyle: styles.urgencyHighText }
  if (s === 'medium') return null
  if (s === 'low') return { text: '低优先', pill: styles.urgencyLow, textStyle: styles.urgencyLowText }
  return { text: s.toUpperCase(), pill: styles.urgencyMedium, textStyle: styles.urgencyMediumText }
}

function isManagerRole(role: string) {
  const r = String(role || '').trim()
  return r === 'admin' || r === 'offline_manager' || r === 'customer_service'
}

function maintenanceDomainForSourceType(sourceType: any): 'internal' | 'external' | null {
  const type = String(sourceType || '').trim()
  if (type === 'property_maintenance') return 'internal'
  if (type === 'external_maintenance_orders') return 'external'
  return null
}

function isDeepCleaningSource(sourceType: unknown) {
  return String(sourceType || '').trim() === 'property_deep_cleaning'
}

function usesCompletionPhotoDraft(sourceType: unknown) {
  return !!maintenanceDomainForSourceType(sourceType) || isDeepCleaningSource(sourceType) || sourceType === 'cleaning_offline_tasks'
}

function roleNamesOf(user: any) {
  const values = Array.isArray(user?.roles) ? user.roles : []
  const ids: string[] = values.map((x: any) => String(x || '').trim()).filter(Boolean)
  const primary = String(user?.role || '').trim()
  if (primary) ids.unshift(primary)
  return Array.from(new Set(ids))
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

function isBeforeToday(taskDate0: any) {
  const taskDate = String(taskDate0 || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(taskDate)) return false
  return taskDate < taskBusinessDateKey(new Date())
}

function isMaintenanceStateChangedError(error: any) {
  if (String(error?.code || '').trim() === 'maintenance_transition_invalid') return true
  return String(error?.message || '').includes('维修任务状态已变化')
}

function isCleaningWorkSubmitted(status0: any) {
  const s = String(status0 || '').trim().toLowerCase()
  return ['cleaned', 'restock_pending', 'restocked', 'to_inspect', 'to_hang_keys', 'keys_hung', 'done', 'completed', 'ready'].includes(s)
}

function checkoutTaskIdsFromTask(task: WorkTaskItem | null, action?: WorkTaskAvailableAction) {
  if (!task || task.source_type !== 'cleaning_tasks') return []
  const actionSourceId = String(action?.source_id || '').trim()
  if (actionSourceId) return [actionSourceId]
  return executionTaskIdsForRole(task, 'cleaning')
}

function RepairCorrectionEditButton({ onPress }: { onPress: () => void }) {
  return <AppIconButton testID="worker-correction-open" accessibilityLabel="编辑" accessibilityHint="编辑当前维修任务的提交内容"
    onPress={onPress} style={styles.repairOverviewEditFrame} visualStyle={styles.repairOverviewEditVisual}>
    <Text numberOfLines={1} style={styles.repairOverviewEditLabel}>编辑</Text>
  </AppIconButton>
}

export default function TaskDetailScreen(props: Props) {
  const { t } = useI18n()
  const { user, token } = useAuth()
  const { width, height, fontScale } = useWindowDimensions()
  const roleNames = useMemo(() => roleNamesOf(user), [user])
  const workerDetailFocused = useAppRestartScreenFocus(props.navigation)
  const activeRole = String((user as any)?.role || '').trim().toLowerCase()
  const canManagerView = useMemo(
    () => roleNames.some(isManagerRole) || hasPermission(user, 'cleaning.schedule.manage'),
    [roleNames, user],
  )
  const canViewLockboxVideo = useMemo(
    () => roleNames.some((role) => ['admin', 'offline_manager', 'customer_service', 'cleaning_inspector', 'cleaner_inspector'].includes(String(role).trim().toLowerCase())),
    [roleNames],
  )
  const insets = useSafeAreaInsets()
  const [hasInit, setHasInit] = useState(false)
  const [resolvingRemote, setResolvingRemote] = useState(false)
  const [, bump] = useState(0)
  const id = props.route.params.id
  const action = props.route.params.action
  const detailRefreshKeyRef = React.useRef<string | null>(null)
  const [marking, setMarking] = useState(false)
  const maintenanceOperationIds = React.useRef(new Map<string, string>())
  const [markPhotoUrls, setMarkPhotoUrls] = useState<string[]>([])
  const [pendingCompletionPhotoReferences, setPendingCompletionPhotoReferences] = useState<string[]>([])
  const [legacyMaintenanceDrafts, setLegacyMaintenanceDrafts] = useState<MaintenanceCompletionPhotoDraft[]>([])
  const [deepAfterState, setDeepAfterState] = useState<{ identity: string; photos: MaintenanceCompletionPhotoDraft[] }>({ identity: '', photos: [] })
  const [deepAfterLoadError, setDeepAfterLoadError] = useState(false)
  const [previewDeepIdentity, setPreviewDeepIdentity] = useState<string | null>(null)
  const [taskPhotoUrls, setTaskPhotoUrls] = useState<string[]>([])
  const [taskPhotoSaving, setTaskPhotoSaving] = useState(false)
  const [markNote, setMarkNote] = useState('')
  const [deferReason, setDeferReason] = useState('')
  const [showUnfinished, setShowUnfinished] = useState(false)
  const [keyQueueItem, setKeyQueueItem] = useState<KeyUploadQueueItem | null>(null)
  const [keyUploading, setKeyUploading] = useState(false)
  const [keyDeleting, setKeyDeleting] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewWorkTaskId, setPreviewWorkTaskId] = useState<string | null>(null)
  const [previewOfflineWorkTaskMedia, setPreviewOfflineWorkTaskMedia] = useState(false)
  const [previewLocalUri, setPreviewLocalUri] = useState<string | null>(null)
  const [previewSourceIds, setPreviewSourceIds] = useState<string[]>([])
  const [previewMediaScope, setPreviewMediaScope] = useState<'cleaner' | 'inspector' | 'manager' | null>(null)
  const [autoUploadKeyDone, setAutoUploadKeyDone] = useState(false)
  const [checkedOutPending, setCheckedOutPending] = useState(false)
  const [guestReadyPending, setGuestReadyPending] = useState(false)
  const [offlineEditOpen, setOfflineEditOpen] = useState(false)
  const [offlineEditBusy, setOfflineEditBusy] = useState(false)
  const [offlineEditLoadingOptions, setOfflineEditLoadingOptions] = useState(false)
  const [offlineEditDate, setOfflineEditDate] = useState('')
  const [offlineEditTitle, setOfflineEditTitle] = useState('')
  const [offlineEditContent, setOfflineEditContent] = useState('')
  const [offlineEditPropertyId, setOfflineEditPropertyId] = useState<string | null>(null)
  const [offlineEditAssigneeId, setOfflineEditAssigneeId] = useState<string | null>(null)
  const [offlineEditUsers, setOfflineEditUsers] = useState<OfflineEditUserOption[]>([])
  const [offlineEditProperties, setOfflineEditProperties] = useState<OfflineEditPropertyOption[]>([])
  const [offlineEditAssigneeOpen, setOfflineEditAssigneeOpen] = useState(false)
  const [offlineEditPropertyOpen, setOfflineEditPropertyOpen] = useState(false)
  const [readOnlyTaskPhotos, setReadOnlyTaskPhotos] = useState<TaskFormPhoto[]>([])
  const [readOnlyTaskPhotosLoading, setReadOnlyTaskPhotosLoading] = useState(false)
  const [readOnlyTaskPhotosError, setReadOnlyTaskPhotosError] = useState<string | null>(null)
  const taskDetailBusy = marking || taskPhotoSaving || keyUploading || keyDeleting || offlineEditBusy


  useEffect(() => {
    setHasInit(true)
    const unsub = subscribeWorkTasks(() => bump(v => v + 1))
    bump(v => v + 1)
    return () => {
      unsub()
    }
  }, [])

  const items = getWorkTasksSnapshot().items
  const cachedTask = useMemo<WorkTaskItem | null>(() => findWorkTaskItemByAnyId(id), [id, items])
  const detailAuthority = JSON.stringify([user?.id, canManagerView, activeRole, [...roleNames].sort()])
  const [exactDetail, setExactDetail] = useState<{ id: string; token: string; authority: string; task: WorkTaskItem | null; baseline: WorkTaskItem | null } | null>(null)
  const visibleDetail = exactDetail && exactDetail.id === id && exactDetail.token === token && exactDetail.authority === detailAuthority ? exactDetail : null
  const task = visibleDetail && (cachedTask === visibleDetail.baseline || !visibleDetail.task)
    ? visibleDetail.task : cachedTask
  function patchDetailAndList(taskId: string, patch: Partial<WorkTaskItem>) {
    setExactDetail((current) => current && current.id === id && current.token === token && current.authority === detailAuthority && current.task?.id === taskId
      ? { ...current, task: { ...current.task, ...patch } }
      : current)
    return patchWorkTaskItem(taskId, patch)
  }
  const mediaAccessWorkTaskId = String(task?.media_access_work_task_id || task?.id || '').trim() || null
  const maintenancePhotoDraftTaskId = task && usesCompletionPhotoDraft(task.source_type) ? String(task.id || '').trim() : ''
  const maintenancePhotoDraftOwnerId = isDeepCleaningSource(task?.source_type) ? String(user?.id || '').trim() : String((user as any)?.id || (user as any)?.user_id || (user as any)?.username || '').trim()
  const deepAfterIdentity = JSON.stringify([String(task?.id || ''), String(task?.source_id || ''), maintenancePhotoDraftOwnerId, 'deep-after'])
  const deepAfterIdentityRef = React.useRef(deepAfterIdentity)
  deepAfterIdentityRef.current = deepAfterIdentity
  const deepAfterReady = isDeepCleaningSource(task?.source_type) && deepAfterState.identity === deepAfterIdentity
  const maintenanceCompletionPhotoDrafts = isDeepCleaningSource(task?.source_type) ? (deepAfterReady ? deepAfterState.photos : []) : legacyMaintenanceDrafts
  function setMaintenanceCompletionPhotoDrafts(value: React.SetStateAction<MaintenanceCompletionPhotoDraft[]>) {
    if (!isDeepCleaningSource(task?.source_type)) { setLegacyMaintenanceDrafts(value); return }
    if (deepAfterIdentityRef.current !== deepAfterIdentity) return
    setDeepAfterState((previous) => ({ identity: deepAfterIdentity, photos: typeof value === 'function' ? value(previous.identity === deepAfterIdentity ? previous.photos : []) : value }))
  }
  const completionPhotoPendingTaskId = task && String(task.source_type || '').trim() === 'cleaning_offline_tasks' ? String(task.id || '').trim() : ''
  const completionPhotoPendingOwnerId = maintenancePhotoDraftOwnerId
  const beforeDraftTaskKey = isDeepCleaningSource(task?.source_type) && task?.id && task?.source_id ? deepCleaningBeforeDraftKey(String(task.id), String(task.source_id)) : ''
  const beforeDraftOwner = String(user?.id || '').trim()
  const [beforeDraftState, setBeforeDraftState] = useState<{ identity: string; photos: MaintenanceCompletionPhotoDraft[] }>({ identity: '', photos: [] })
  const [beforeDraftLoadError, setBeforeDraftLoadError] = useState(false)
  const beforeIdentity = `${beforeDraftOwner}|${beforeDraftTaskKey}`
  const beforeDraftScopeMatches = beforeDraftState.identity === beforeIdentity
  const beforeDraftReady = beforeDraftScopeMatches
  const beforePhotoDrafts = beforeDraftScopeMatches ? beforeDraftState.photos : []
  function setBeforePhotoDrafts(photos: MaintenanceCompletionPhotoDraft[]) {
    setBeforeDraftState({ identity: beforeIdentity, photos })
  }
  const beforeIdentityRef = React.useRef(beforeIdentity)
  beforeIdentityRef.current = beforeIdentity
  const completionSessionKey = JSON.stringify([maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, token])
  const activeCompletionSession = useRef<string | null>(completionSessionKey)
  activeCompletionSession.current = completionSessionKey
  useEffect(() => {
    activeCompletionSession.current = completionSessionKey
    setMarking(false)
    return () => { activeCompletionSession.current = null }
  }, [completionSessionKey])
  const isCurrentCompletionSession = () => activeCompletionSession.current === completionSessionKey
  const assertCompletionSession = () => {
    if (!isCurrentCompletionSession()) throw new Error('任务或登录账号已变化，请重新打开任务')
  }

  const taskCompletionPhotoUrlsKey = useMemo(() => JSON.stringify(normalizePhotoUrls((task as any)?.completion_photo_urls)), [task])
  const taskDetailDraftActive = offlineEditOpen
    || !!markNote.trim()
    || !!deferReason.trim()
    || maintenanceCompletionPhotoDrafts.length > 0
    || pendingCompletionPhotoReferences.length > 0
  useAppRestartBlocker('screen:task-detail', taskDetailDraftActive || taskDetailBusy, {
    kind: keyUploading || taskPhotoSaving ? 'uploading' : taskDetailBusy ? 'submitting' : 'unsaved',
    message: keyUploading || taskPhotoSaving
      ? '任务照片正在上传保存'
      : taskDetailBusy
        ? '任务变更正在提交'
        : '任务页面有尚未保存的输入或照片',
  })

  const openPreview = (
    url: string,
    workTaskId?: string | null,
    localUri?: string | null,
    offlineWorkTaskMedia = false,
    sourceIds: string[] = [],
    mediaScope: 'cleaner' | 'inspector' | 'manager' | null = null,
  ) => {
    setPreviewDeepIdentity(isDeepCleaningSource(task?.source_type) ? deepAfterIdentity : null)
    setPreviewWorkTaskId(String(workTaskId || '').trim() || null)
    setPreviewOfflineWorkTaskMedia(offlineWorkTaskMedia)
    setPreviewLocalUri(String(localUri || '').trim() || null)
    setPreviewSourceIds(sourceIds)
    setPreviewMediaScope(mediaScope)
    setPreviewUrl(url)
  }
  const closePreview = () => {
    setPreviewUrl(null)
    setPreviewDeepIdentity(null)
    setPreviewWorkTaskId(null)
    setPreviewOfflineWorkTaskMedia(false)
    setPreviewLocalUri(null)
    setPreviewSourceIds([])
    setPreviewMediaScope(null)
  }

  useEffect(() => {
    let cancelled = false
    if (isDeepCleaningSource(task?.source_type)) {
      setDeepAfterState({ identity: '', photos: [] })
      setDeepAfterLoadError(false)
      if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) return () => { cancelled = true }
      void getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId).then((photos) => {
        if (!cancelled && deepAfterIdentityRef.current === deepAfterIdentity) setDeepAfterState({ identity: deepAfterIdentity, photos })
      }).catch(() => { if (!cancelled) setDeepAfterLoadError(true) })
      return () => { cancelled = true }
    }
    setMaintenanceCompletionPhotoDrafts([])
    setPreviewUrl(null)
    setPreviewLocalUri(null)
    setMarking(false)
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) return () => { cancelled = true }
    void getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
      .then((photos) => {
        if (!cancelled) setMaintenanceCompletionPhotoDrafts(photos)
      })
      .catch(() => {
        if (!cancelled) setMaintenanceCompletionPhotoDrafts([])
      })
    return () => {
      cancelled = true
    }
  }, [token, maintenancePhotoDraftOwnerId, maintenancePhotoDraftTaskId, isDeepCleaningSource(task?.source_type) ? deepAfterIdentity : null])

  useEffect(() => {
    let cancelled = false
    setBeforeDraftState({ identity: '', photos: [] })
    setBeforeDraftLoadError(false)
    if (!beforeDraftTaskKey || !beforeDraftOwner) return () => { cancelled = true }
    void getMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner).then((photos) => {
      if (!cancelled) setBeforeDraftState({ identity: beforeIdentity, photos })
    }).catch(() => { if (!cancelled) setBeforeDraftLoadError(true) })
    return () => { cancelled = true }
  }, [token, beforeDraftTaskKey, beforeDraftOwner])

  useEffect(() => {
    if (!beforeDraftScopeMatches || !beforeDraftReady || !beforeDraftTaskKey || !beforeDraftOwner || !beforePhotoDrafts.length) return
    const status = String(task?.deep_cleaning_workflow?.status || task?.status || '')
    if (!['pending_review', 'completed'].includes(status)) return
    const canonical = normalizePhotoUrls(task?.photo_urls)
    if (beforePhotoDrafts.some((photo) => !photo.remote_reference || !canonical.includes(photo.remote_reference))) return
    let cancelled = false
    void (async () => {
      const persisted = await getMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner)
      if (cancelled || beforeIdentityRef.current !== beforeIdentity || !persisted.length || persisted.some((photo) => !photo.remote_reference || !canonical.includes(photo.remote_reference))) return
      await clearMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner, { deleteLocalFiles: true })
      if (!cancelled && beforeIdentityRef.current === beforeIdentity) setBeforePhotoDrafts([])
    })().catch(() => undefined)
    return () => { cancelled = true }
  }, [beforeDraftTaskKey, beforeDraftOwner, beforePhotoDrafts, beforeDraftReady, beforeDraftScopeMatches, beforeIdentity, task])

  useEffect(() => {
    if (isDeepCleaningSource(task?.source_type)) {
      if (!deepAfterReady || !maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId || !maintenanceCompletionPhotoDrafts.length) return
      if (!['pending_review', 'completed'].includes(String(task?.deep_cleaning_workflow?.status || task?.status || ''))) return
      const canonical = normalizePhotoUrls(task?.completion_photo_urls)
      if (maintenanceCompletionPhotoDrafts.some((photo) => !photo.remote_reference || !canonical.includes(photo.remote_reference))) return
      let cancelled = false
      void (async () => {
        const persisted = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
        if (cancelled || deepAfterIdentityRef.current !== deepAfterIdentity || !persisted.length || persisted.some((photo) => !photo.remote_reference || !canonical.includes(photo.remote_reference))) return
        await clearMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, { deleteLocalFiles: true })
        if (!cancelled && deepAfterIdentityRef.current === deepAfterIdentity) setDeepAfterState({ identity: deepAfterIdentity, photos: [] })
      })().catch(() => undefined)
      return () => { cancelled = true }
    }
    const remoteReferences = maintenanceCompletionPhotoDrafts
      .map((photo) => String(photo.remote_reference || '').trim())
      .filter(Boolean)
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId || !remoteReferences.length) return
    const canonical = normalizePhotoUrls((task as any)?.completion_photo_urls)
    if (maintenanceCompletionPhotoDrafts.some((photo) => !photo.remote_reference)) return
    if (!remoteReferences.every((reference) => canonical.includes(reference))) return
    let cancelled = false
    void clearMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, { deleteLocalFiles: true })
      .then(() => {
        if (!cancelled) setMaintenanceCompletionPhotoDrafts([])
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [maintenanceCompletionPhotoDrafts, maintenancePhotoDraftOwnerId, maintenancePhotoDraftTaskId, task, taskCompletionPhotoUrlsKey, deepAfterReady, deepAfterIdentity])

  useEffect(() => {
    let cancelled = false
    setPendingCompletionPhotoReferences([])
    if (!completionPhotoPendingTaskId || !completionPhotoPendingOwnerId) return () => { cancelled = true }
    void getPendingWorkTaskCompletionPhotoReferences(completionPhotoPendingTaskId, completionPhotoPendingOwnerId)
      .then((references) => {
        if (!cancelled) setPendingCompletionPhotoReferences(references)
      })
      .catch(() => {
        if (!cancelled) setPendingCompletionPhotoReferences([])
      })
    return () => {
      cancelled = true
    }
  }, [completionPhotoPendingOwnerId, completionPhotoPendingTaskId])

  useEffect(() => {
    if (!completionPhotoPendingTaskId || !completionPhotoPendingOwnerId || !pendingCompletionPhotoReferences.length) return
    const saved = normalizePhotoUrls((task as any)?.completion_photo_urls)
    if (!pendingCompletionPhotoReferences.every((reference) => saved.includes(reference))) return
    let cancelled = false
    void clearPendingWorkTaskCompletionPhotoReferences(completionPhotoPendingTaskId, completionPhotoPendingOwnerId)
      .then(() => {
        if (!cancelled) setPendingCompletionPhotoReferences([])
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [completionPhotoPendingOwnerId, completionPhotoPendingTaskId, pendingCompletionPhotoReferences, task, taskCompletionPhotoUrlsKey])
  const previewSize = useMemo(() => ({ width, height }), [height, width])
  const taskPhotoUrlsKey = useMemo(() => JSON.stringify(normalizePhotoUrls((task as any)?.photo_urls)), [task])
  const isCompactLayout = isCompactWidth(width)
  const guestLuggage = (task as any)?.guest_luggage || null
  const cleaningTaskId = String((task as any)?.source_id || '').trim()
  const isOfflineTaskForEdit = String(task?.task_kind || '').toLowerCase() === 'offline'
  const workRecordReadOnly = (task as any)?.work_record_read_only === true
  const readOnlyViews = (task as any)?.read_only_views || null
  const readOnlyMediaScope = String(readOnlyViews?.media_scope || '').trim().toLowerCase() as 'cleaner' | 'inspector' | 'manager' | 'none' | ''
  const readOnlyPhotoRelationKey = JSON.stringify(taskFormPhotoReadOnlyRelationIds(task))
  const readOnlyPhotoRelationIds = useMemo(() => JSON.parse(readOnlyPhotoRelationKey) as string[], [readOnlyPhotoRelationKey])
  const readOnlyTaskImagePhotos = useMemo(
    () => readOnlyTaskPhotos.filter((photo) => String(photo.source || '').trim() !== 'lockbox_video'),
    [readOnlyTaskPhotos],
  )
  const readOnlyLockboxVideo = useMemo(
    () => readOnlyTaskPhotos.find((photo) => String(photo.source || '').trim() === 'lockbox_video') || null,
    [readOnlyTaskPhotos],
  )
  const hasProjectedReadOnlyKeyPhoto = !!String((task as any)?.key_photo_url || '').trim()
  const keyPhotoMediaScope: 'cleaner' | 'inspector' | 'manager' | null = readOnlyMediaScope === 'cleaner' || readOnlyMediaScope === 'inspector' || readOnlyMediaScope === 'manager'
    ? readOnlyMediaScope
    : isManagerRole(activeRole)
      ? 'manager'
      : ['cleaning_inspector', 'inspector'].includes(activeRole)
        ? 'inspector'
        : activeRole === 'cleaner'
          ? 'cleaner'
          : null
  const canEditOfflineTask = isOfflineTaskForEdit && canManagerView && !workRecordReadOnly

  useEffect(() => {
    let cancelled = false
    setReadOnlyTaskPhotos([])
    setReadOnlyTaskPhotosError(null)
    const canLoad = workRecordReadOnly
      && !!task
      && String(task.source_type || '').trim() === 'cleaning_tasks'
      && !!token
      && ['cleaner', 'inspector', 'manager'].includes(readOnlyMediaScope)
      && readOnlyPhotoRelationIds.length > 0
      && (readOnlyViews?.cleaner_photos === true || readOnlyViews?.inspection_photos === true || readOnlyViews?.lockbox_video === true)
    if (!canLoad) {
      setReadOnlyTaskPhotosLoading(false)
      return () => { cancelled = true }
    }
    const relationIds = readOnlyPhotoRelationIds
    setReadOnlyTaskPhotosLoading(true)
    const formPhotoRequest = readOnlyViews?.lockbox_video === true
      ? getWorkTaskFormPhotos(
          token as string,
          String(task.id || task.source_id || ''),
          relationIds,
          readOnlyMediaScope as 'cleaner' | 'inspector' | 'manager',
          { includeVideos: true },
        )
      : getWorkTaskFormPhotos(
          token as string,
          String(task.id || task.source_id || ''),
          relationIds,
          readOnlyMediaScope as 'cleaner' | 'inspector' | 'manager',
        )
    void formPhotoRequest.then((server) => {
      if (cancelled) return
      setReadOnlyTaskPhotos(mergeTaskFormPhotos(server?.items || [], []).filter((photo) => {
        const source = String(photo.source || '').trim()
        if (source === 'lockbox_video') return readOnlyViews?.lockbox_video === true
        if (source === 'key') return readOnlyViews?.guest_key_photo === true && !hasProjectedReadOnlyKeyPhoto
        if (source === 'inspection') return readOnlyViews?.inspection_photos === true
        if (source === 'completion' || source === 'consumable') return readOnlyViews?.cleaner_photos === true
        if (source === 'restock' || source === 'issue') {
          if (readOnlyMediaScope === 'inspector') return readOnlyViews?.inspection_photos === true
          if (readOnlyMediaScope === 'cleaner') return readOnlyViews?.cleaner_photos === true
          return readOnlyViews?.inspection_photos === true || readOnlyViews?.cleaner_photos === true
        }
        return false
      }))
    }).catch((error: any) => {
      if (cancelled) return
      setReadOnlyTaskPhotos([])
      setReadOnlyTaskPhotosError(String(error?.message || '照片加载失败'))
    }).finally(() => {
      if (!cancelled) setReadOnlyTaskPhotosLoading(false)
    })
    return () => { cancelled = true }
  }, [hasProjectedReadOnlyKeyPhoto, readOnlyMediaScope, readOnlyPhotoRelationIds, readOnlyViews?.cleaner_photos, readOnlyViews?.guest_key_photo, readOnlyViews?.inspection_photos, readOnlyViews?.lockbox_video, task?.id, token, workRecordReadOnly])

  useEffect(() => {
    if (!offlineEditOpen || !token || !canEditOfflineTask) return
    let cancelled = false
    setOfflineEditLoadingOptions(true)
    Promise.all([
      listUsers(token).catch(() => []),
      listCleaningAppPropertyCodes(token).catch(() => []),
    ]).then(([userRows, propertyRows]) => {
      if (cancelled) return
      setOfflineEditUsers((Array.isArray(userRows) ? userRows : [])
        .map((item: any) => ({
          id: String(item?.id || '').trim(),
          username: item?.username == null ? null : String(item.username),
          display_name: item?.display_name == null ? null : String(item.display_name),
        }))
        .filter((item) => !!item.id)
        .sort((a, b) => offlineEditUserName(a).localeCompare(offlineEditUserName(b), 'en')))
      setOfflineEditProperties((Array.isArray(propertyRows) ? propertyRows : [])
        .map((item: any) => ({ id: String(item?.id || '').trim(), code: String(item?.code || '').trim(), region: item?.region == null ? null : String(item.region) }))
        .filter((item) => !!item.id))
    }).finally(() => {
      if (!cancelled) setOfflineEditLoadingOptions(false)
    })
    return () => {
      cancelled = true
    }
  }, [canEditOfflineTask, offlineEditOpen, token])

  const reloadKeyQueueItem = useCallback(async () => {
    if (!cleaningTaskId) {
      setKeyQueueItem(null)
      return
    }
    setKeyQueueItem(await getKeyUploadQueueItem(cleaningTaskId))
  }, [cleaningTaskId])

  useEffect(() => {
    if (!task) return
    setMarkPhotoUrls(normalizePhotoUrls(task.completion_photo_urls).length ? normalizePhotoUrls(task.completion_photo_urls) : isDeepCleaningSource(task.source_type) ? [] : photoUrlsFromText(task.summary))
    setTaskPhotoUrls(normalizePhotoUrls((task as any).photo_urls))
    setMarkNote(String((task as any).completion_note || '').trim())
    setDeferReason(String((task as any).completion_reason || '').trim())
    setShowUnfinished(false)
  }, [task?.id, taskPhotoUrlsKey, isDeepCleaningSource(task?.source_type) ? taskCompletionPhotoUrlsKey : null])

  const exactRouteId = exactFollowupRouteId(id, cachedTask)
  useEffect(() => {
    if (!hasInit || !token || !user?.id) return
    if (!exactRouteId && findWorkTaskItemByAnyId(id)) return
    let cancelled = false
    const workerDate = roleNames.includes('maintenance_staff') && /^\d{4}-\d{2}-\d{2}$/.test(props.route.params?.workerRelatedDate || '')
      ? props.route.params.workerRelatedDate : undefined
    const view: WorkTasksView = workerDate || !canManagerView ? 'mine' : 'all'
    const refreshKey = `${id}:${String(user.id)}:${view}:${workerDate || ''}`
    if (detailRefreshKeyRef.current === refreshKey) return
    detailRefreshKeyRef.current = refreshKey
    setResolvingRemote(true)
    const legacyLookup = () => {
      const { date_from, date_to } = workerDate ? { date_from: workerDate, date_to: workerDate } : buildDetailFallbackRange()
      return requestWorkTasksRefresh({ token, userId: String(user.id), date_from, date_to, view, mode: 'force', reason: 'task_detail_fallback' })
    }
    const lookup = async () => {
      if (!exactRouteId) return legacyLookup()
      const baseline = findWorkTaskItemByAnyId(id)
      try {
        const result = consumeFollowupNavigationReceipt(token, exactRouteId, view) || await getFollowupWorkTask(token, exactRouteId, view)
        if (cancelled) return
        const date = String(result?.work_record_date || result?.scheduled_date || '').slice(0, 10)
        setExactDetail({ id, token, authority: detailAuthority, task: result ? { ...result, date } : null, baseline })
      } catch (error: any) {
        if (!cancelled && error?.code === 'WORK_TASK_DETAIL_UNSUPPORTED') return legacyLookup()
        if (!cancelled && [401, 403].includes(Number(error?.status))) {
          setExactDetail({ id, token, authority: detailAuthority, task: null, baseline })
        }
      }
    }
    void lookup().catch(() => null).finally(() => {
      if (!cancelled) setResolvingRemote(false)
    })
    return () => {
      cancelled = true
      if (detailRefreshKeyRef.current === refreshKey) detailRefreshKeyRef.current = null
    }
  }, [canManagerView, detailAuthority, hasInit, id, exactRouteId, props.route.params?.workerRelatedDate, roleNames, token, user?.id])

  useEffect(() => {
    void reloadKeyQueueItem()
    const unsubscribe = subscribeKeyUploadQueue(() => {
      void reloadKeyQueueItem()
    })
    return unsubscribe
  }, [reloadKeyQueueItem])

  async function onUploadKey() {
    if (!task) return
    if (!token) {
      Alert.alert(t('common_error'), '请先登录')
      return
    }
    if (task.source_type !== 'cleaning_tasks') {
      Alert.alert(t('common_error'), '仅清洁/检查任务支持上传钥匙')
      return
    }
    if (keyUploading) return
    setKeyUploading(true)
    try {
      try {
        const perm = await ImagePicker.requestCameraPermissionsAsync()
        if (!perm.granted) {
          Alert.alert('需要相机权限', '请在系统设置中允许相机权限后再拍照', [
            { text: '取消', style: 'cancel' },
            { text: '去设置', onPress: () => Linking.openSettings() },
          ])
          return
        }
      } catch {}

      let res: ImagePicker.ImagePickerResult
      try {
        res = await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
      } catch {
        Alert.alert(t('common_error'), '无法打开相机（模拟器不支持相机拍照，请用真机测试）')
        return
      }
      if (res.canceled || !res.assets?.length) return
      const a = res.assets[0] as any
      const uri = String(a.uri || '').trim()
      if (!uri) return

      const propertyCode = String((task as any)?.property?.code || '').trim()
      const now = new Date()
      const capturedAt = now.toISOString()
      const watermarkText = buildMediaWatermark(propertyCode, mediaOperatorName(user), capturedAt)

      try {
        await enqueueKeyUpload({
          cleaning_task_id: String(task.source_id),
          source_uri: uri,
          property_code: propertyCode,
          captured_at: capturedAt,
          captured_by_user_id: String(user?.id || ''),
          watermark_text: watermarkText,
          file_name: String(a.fileName || uri.split('/').pop() || `key-${Date.now()}.jpg`),
          mime_type: String(a.mimeType || 'image/jpeg'),
        })
        await reloadKeyQueueItem()
        void processKeyUploadQueue(token).then(() => {
          if (!user?.id) return
          const { date_from, date_to } = buildDetailFallbackRange()
          return requestWorkTasksRefresh({
            token,
            userId: String(user.id),
            date_from,
            date_to,
            view: canManagerView ? 'all' : 'mine',
            mode: 'force',
            reason: 'task_detail_key_upload',
          }).catch(() => null)
        })
        Alert.alert(t('common_ok'), '钥匙照片已暂存，正在同步。')
      } catch (e: any) {
        Alert.alert(t('common_error'), String(e?.message || '保存失败'))
      }
    } finally {
      setKeyUploading(false)
    }
  }

  async function onDeleteKey() {
    if (!task) return
    const remoteUrl = String((task as any).key_photo_url || '').trim()
    if (!token && remoteUrl) {
      Alert.alert(t('common_error'), '请先登录')
      return
    }
    if (task.source_type !== 'cleaning_tasks') return
    if (keyDeleting) return
    setKeyDeleting(true)
    try {
      if (remoteUrl) {
        await deleteKeyPhoto(token as string, String(task.source_id))
      }
      await discardKeyUpload(String(task.source_id), { deleteLocalFile: true })
      await reloadKeyQueueItem()
      Alert.alert(t('common_ok'), remoteUrl ? '已删除钥匙照片' : '已删除待同步钥匙照片')
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '删除失败'))
    } finally {
      setKeyDeleting(false)
    }
  }

  async function ensureCameraPerm() {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync()
      return !!perm.granted
    } catch {
      return false
    }
  }

  async function ensureLibraryPerm() {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
      return !!perm.granted
    } catch {
      return false
    }
  }

  async function saveDeepBeforeDrafts(photos: MaintenanceCompletionPhotoDraft[]) {
    if (!beforeDraftTaskKey || !beforeDraftOwner) throw new Error('缺少清洁前照片归属')
    assertCompletionSession()
    const saved = await setMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner, photos)
    assertCompletionSession()
    if (beforeIdentityRef.current === beforeIdentity) setBeforePhotoDrafts(saved)
    return saved
  }

  async function uploadDeepBeforePhoto(photo: MaintenanceCompletionPhotoDraft) {
    assertCompletionSession()
    if (!token || !beforeDraftTaskKey || !beforeDraftOwner) throw new Error('缺少清洁前照片归属')
    const current = await getMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner)
    assertCompletionSession()
    const item = current.find((entry) => entry.media_id === photo.media_id) || photo
    if (item.remote_reference) { await saveDeepBeforeDrafts(current); return }
    if (!item.local_uri || !draftFileExists(item.local_uri)) throw new Error('本地清洁前照片已丢失，请重新拍摄')
    let acknowledgedRemote: string | null = null
    try {
      const response = await uploadMzappMedia(token, { uri: item.local_uri, name: item.name, mimeType: item.mime_type }, undefined, { skipImageCompression: true })
      const reference = String(response?.remoteReference || response?.url || '').trim()
      if (!reference) throw new Error('上传未返回照片引用')
      acknowledgedRemote = reference
      const next = current.map((entry) => entry.media_id === item.media_id ? { ...entry, remote_reference: reference, upload_state: 'remote_stored' as const, error_code: null } : entry)
      if (!isCurrentCompletionSession()) {
        await setMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner, next)
        assertCompletionSession()
      }
      await saveDeepBeforeDrafts(next)
    } catch (error) {
      if (!isCurrentCompletionSession()) throw error
      const next = current.map((entry) => entry.media_id === item.media_id ? { ...entry, remote_reference: acknowledgedRemote || entry.remote_reference, upload_state: acknowledgedRemote ? 'remote_stored' as const : 'failed' as const, error_code: 'UPLOAD_FAILED' } : entry)
      setBeforePhotoDrafts(next)
      await saveDeepBeforeDrafts(next).catch(() => undefined)
      throw error
    }
  }

  async function appendDeepBeforePhotos(source: 'camera' | 'library') {
    if (!isDeepCleaningTask || !deepCleaningCanComplete || !beforeDraftReady || marking || !beforeDraftTaskKey || !beforeDraftOwner) return
    const permitted = source === 'camera' ? await ensureCameraPerm() : await ensureLibraryPerm()
    if (!permitted || !isCurrentCompletionSession()) return
    setMarking(true)
    try {
      let keepCapturing = true
      while (keepCapturing && beforeIdentityRef.current === beforeIdentity) {
        const result = source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false, allowsMultipleSelection: true, selectionLimit: 0 })
        if (!isCurrentCompletionSession() || beforeIdentityRef.current !== beforeIdentity || result.canceled || !result.assets?.length) break
        for (const asset of result.assets) {
          assertCompletionSession()
          const local = await persistCompressedDraftMedia({ dirName: 'mzstay-deep-before-media', prefix: 'deep-before', sourceUri: asset.uri, name: asset.fileName || 'before.jpg', mimeType: asset.mimeType || 'image/jpeg', maxWidth: 1920, quality: 0.76 })
          const photo: MaintenanceCompletionPhotoDraft = { media_id: createMaintenanceCompletionPhotoMediaId(), local_uri: local.localUri, remote_reference: null, name: local.name, mime_type: local.mimeType, captured_at: new Date().toISOString(), upload_state: 'local_persisted', error_code: null }
          const current = await getMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner)
          await saveDeepBeforeDrafts([...current, photo])
          await uploadDeepBeforePhoto(photo)
        }
        keepCapturing = source === 'camera'
      }
    } catch (error: any) { if (!isCurrentCompletionSession()) return; Alert.alert(t('common_error'), `清洁前照片未提交，草稿已保留：${String(error?.message || '上传失败')}`) }
    finally { if (isCurrentCompletionSession()) setMarking(false) }
  }

  async function retryDeepBeforeUploads() {
    if (!isDeepCleaningTask || !deepCleaningCanComplete || marking) return
    setMarking(true)
    try { for (const photo of beforePhotoDrafts) if (!photo.remote_reference) await uploadDeepBeforePhoto(photo) }
    catch (error: any) { if (isCurrentCompletionSession()) Alert.alert(t('common_error'), String(error?.message || '照片上传失败，草稿已保留')) }
    finally { if (isCurrentCompletionSession()) setMarking(false) }
  }

  async function removeDeepBeforePhoto(mediaId: string) {
    if (!isDeepCleaningTask || !deepCleaningCanComplete || marking) return
    try {
      const saved = await removeMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner, mediaId)
      if (beforeIdentityRef.current === beforeIdentity) setBeforePhotoDrafts(saved)
    } catch { Alert.alert(t('common_error'), '删除草稿失败，请重试') }
  }

  async function saveMaintenanceCompletionPhotoDrafts(photos: MaintenanceCompletionPhotoDraft[]) {
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) throw new Error('缺少维修照片草稿归属')
    assertCompletionSession()
    const saved = await setMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, photos)
    assertCompletionSession()
    setMaintenanceCompletionPhotoDrafts(saved)
    return saved
  }

  async function uploadMaintenanceCompletionPhoto(photo: MaintenanceCompletionPhotoDraft) {
    assertCompletionSession()
    if (!token) throw new Error('请先登录')
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) throw new Error('缺少维修照片草稿归属')
    const current = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
    if (isDeepCleaningSource(task?.source_type) && (!deepAfterReady || deepAfterIdentityRef.current !== deepAfterIdentity)) throw new Error('任务或账号已变化，后图草稿已保留')
    const currentPhoto = current.find((item) => item.media_id === photo.media_id) || photo
    if (String(currentPhoto.remote_reference || '').trim()) return await saveMaintenanceCompletionPhotoDrafts(current)
    if (!currentPhoto.local_uri || !draftFileExists(currentPhoto.local_uri)) {
      const next = current.map((item) => item.media_id === currentPhoto.media_id
        ? { ...item, local_uri: null, upload_state: 'blocked_local_missing' as const, error_code: 'LOCAL_MEDIA_MISSING' }
        : item)
      await saveMaintenanceCompletionPhotoDrafts(next)
      throw new Error('本地照片已丢失，请重新拍摄')
    }

    const uploading = current.map((item) => item.media_id === currentPhoto.media_id
      ? { ...item, upload_state: 'uploading' as const, error_code: null }
      : item)
    await saveMaintenanceCompletionPhotoDrafts(uploading)
    let acknowledgedRemote: string | null = null
    try {
      assertCompletionSession()
      const uploaded = await uploadMzappMedia(
        token,
        { uri: currentPhoto.local_uri, name: currentPhoto.name, mimeType: currentPhoto.mime_type },
        undefined,
        { skipImageCompression: true },
      )
      const remoteReference = String(uploaded?.remoteReference || uploaded?.url || '').trim()
      if (!remoteReference) throw new Error('上传成功但未返回照片引用')
      acknowledgedRemote = remoteReference
      const next = uploading.map((item) => item.media_id === currentPhoto.media_id
        ? { ...item, remote_reference: remoteReference, upload_state: 'remote_stored' as const, error_code: null }
        : item)
      if (!isCurrentCompletionSession()) {
        // Complete only the old owner's local receipt; never publish it into the new session.
        await setMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, next)
        assertCompletionSession()
      }
      return await saveMaintenanceCompletionPhotoDrafts(next)
    } catch (error: any) {
      const rawCode = error && typeof error === 'object' ? String((error as { code?: unknown }).code || '').trim() : ''
      const code = /^[A-Za-z0-9_.-]{1,48}$/.test(rawCode) ? rawCode : 'UPLOAD_FAILED'
      if (!isCurrentCompletionSession()) throw error
      const next = uploading.map((item) => item.media_id === currentPhoto.media_id
        ? { ...item, remote_reference: acknowledgedRemote || item.remote_reference, upload_state: acknowledgedRemote ? 'remote_stored' as const : 'failed' as const, error_code: code }
        : item)
      // Retain the acknowledged reference in memory even if durable storage is unavailable.
      setMaintenanceCompletionPhotoDrafts(next)
      await saveMaintenanceCompletionPhotoDrafts(next).catch(() => undefined)
      throw error
    }
  }

  async function retryMaintenanceCompletionPhotoUploads() {
    const pending = maintenanceCompletionPhotoDrafts.filter((photo) => !String(photo.remote_reference || '').trim())
    if (!pending.length) return
    setMarking(true)
    let firstError: any = null
    for (const photo of pending) {
      try {
        await uploadMaintenanceCompletionPhoto(photo)
      } catch (error) {
        firstError = firstError || error
      }
    }
    if (!isCurrentCompletionSession()) return
    setMarking(false)
    if (firstError) {
      Alert.alert(t('common_error'), `照片未能上传，已保留本地草稿：${String(firstError?.message || '请重试')}`)
      return
    }
    if (task?.source_type === 'cleaning_offline_tasks' && isAlreadyDone) {
      const drafts = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
      await saveUploadedCompletionPhotoReferences(drafts.map((photo) => photo.remote_reference || '').filter(Boolean))
      return
    }
    Alert.alert(t('common_ok'), pending.length > 1 ? `已上传 ${pending.length} 张照片` : '照片已上传')
  }

  async function onAppendMaintenanceCompletionPhotos(source: 'camera' | 'library') {
    if (isDeepCleaningSource(task?.source_type)) return await onAppendDeepCleaningCompletionPhotos(source)
    if (!task || !token) return
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) {
      Alert.alert(t('common_error'), '缺少维修照片草稿归属')
      return
    }
    const permitted = source === 'camera' ? await ensureCameraPerm() : await ensureLibraryPerm()
    if (!permitted) {
      Alert.alert(t('common_error'), source === 'camera' ? '请先开启相机权限' : '请先开启相册权限')
      return
    }
    if (!isCurrentCompletionSession()) return
    setMarking(true)
    let uploadedCount = 0
    let firstError: any = null
    try {
      const continuousCamera = source === 'camera' && task.source_type === 'cleaning_offline_tasks' && String(task.task_kind || '').toLowerCase() === 'deep_cleaning'
      let keepCapturing = true
      while (keepCapturing) {
        const result = source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: 'images',
              quality: 0.75,
              allowsEditing: false,
              allowsMultipleSelection: true,
              selectionLimit: 0,
            })
        assertCompletionSession()
        if (result.canceled || !result.assets?.length) break
        for (const asset of result.assets as any[]) {
          assertCompletionSession()
          const sourceUri = String(asset?.uri || '').trim()
          if (!sourceUri) continue
          const name = String(asset?.fileName || sourceUri.split('/').pop() || `maintenance-${Date.now()}.jpg`)
          const mimeType = String(asset?.mimeType || 'image/jpeg')
          const local = await persistCompressedDraftMedia({
            dirName: 'mzstay-maintenance-completion-media',
            prefix: 'maintenance-completion',
            sourceUri,
            name,
            mimeType,
            maxWidth: 1920,
            quality: 0.76,
          })
          const photo: MaintenanceCompletionPhotoDraft = {
            media_id: createMaintenanceCompletionPhotoMediaId(),
            local_uri: local.localUri,
            remote_reference: null,
            name: local.name,
            mime_type: local.mimeType,
            captured_at: new Date().toISOString(),
            upload_state: 'local_persisted',
            error_code: null,
          }
          const current = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
          const saved = await saveMaintenanceCompletionPhotoDrafts([...current, photo])
          const savedPhoto = saved.find((item) => item.media_id === photo.media_id) || photo
          try {
            await uploadMaintenanceCompletionPhoto(savedPhoto)
            uploadedCount += 1
          } catch (error) {
            assertCompletionSession()
            firstError = firstError || error
          }
        }
        keepCapturing = continuousCamera && !firstError
      }
      if (firstError) {
        Alert.alert(t('common_error'), `照片未能上传，已保留本地草稿：${String(firstError?.message || '请重试')}`)
      } else if (uploadedCount && task.source_type === 'cleaning_offline_tasks' && isAlreadyDone) {
        const drafts = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
        await saveUploadedCompletionPhotoReferences(drafts.map((photo) => photo.remote_reference || '').filter(Boolean))
      } else if (uploadedCount) {
        Alert.alert(t('common_ok'), uploadedCount > 1 ? `已上传 ${uploadedCount} 张照片` : '照片已上传')
      }
    } catch (error: any) {
      if (isCurrentCompletionSession()) Alert.alert(t('common_error'), String(error?.message || '保存照片失败'))
    } finally {
      if (isCurrentCompletionSession()) setMarking(false)
    }
  }

  async function onAppendDeepCleaningCompletionPhotos(source: 'camera' | 'library') {
    if (!task || !token || !deepAfterReady || deepAfterIdentityRef.current !== deepAfterIdentity) return
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) {
      Alert.alert(t('common_error'), '缺少维修照片草稿归属')
      return
    }
    const permitted = source === 'camera' ? await ensureCameraPerm() : await ensureLibraryPerm()
    if (!permitted) {
      Alert.alert(t('common_error'), source === 'camera' ? '请先开启相机权限' : '请先开启相册权限')
      return
    }
    setMarking(true)
    let uploadedCount = 0
    let firstError: any = null
    try {
      let keepCapturing = true
      while (keepCapturing) {
        const result = source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: 'images',
              quality: 0.75,
              allowsEditing: false,
              allowsMultipleSelection: true,
              selectionLimit: 0,
            })
        if (deepAfterIdentityRef.current !== deepAfterIdentity || result.canceled || !result.assets?.length) break
        for (const asset of result.assets as any[]) {
          if (deepAfterIdentityRef.current !== deepAfterIdentity) break
          const sourceUri = String(asset?.uri || '').trim()
          if (!sourceUri) continue
          const name = String(asset?.fileName || sourceUri.split('/').pop() || `maintenance-${Date.now()}.jpg`)
          const mimeType = String(asset?.mimeType || 'image/jpeg')
          const local = await persistCompressedDraftMedia({
            dirName: 'mzstay-maintenance-completion-media',
            prefix: 'maintenance-completion',
            sourceUri,
            name,
            mimeType,
            maxWidth: 1920,
            quality: 0.76,
          })
          const photo: MaintenanceCompletionPhotoDraft = {
            media_id: createMaintenanceCompletionPhotoMediaId(),
            local_uri: local.localUri,
            remote_reference: null,
            name: local.name,
            mime_type: local.mimeType,
            captured_at: new Date().toISOString(),
            upload_state: 'local_persisted',
            error_code: null,
          }
          const current = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
          const saved = await saveMaintenanceCompletionPhotoDrafts([...current, photo])
          const savedPhoto = saved.find((item) => item.media_id === photo.media_id) || photo
          try {
            await uploadMaintenanceCompletionPhoto(savedPhoto)
            uploadedCount += 1
          } catch (error) {
            firstError = firstError || error
          }
        }
        keepCapturing = source === 'camera' && isDeepCleaningSource(task.source_type) && !firstError && deepAfterIdentityRef.current === deepAfterIdentity
      }
      if (firstError) {
        Alert.alert(t('common_error'), `照片未能上传，已保留本地草稿：${String(firstError?.message || '请重试')}`)
      } else if (uploadedCount) {
        Alert.alert(t('common_ok'), uploadedCount > 1 ? `已上传 ${uploadedCount} 张照片` : '照片已上传')
      }
    } catch (error: any) {
      Alert.alert(t('common_error'), String(error?.message || '保存照片失败'))
    } finally {
      setMarking(false)
    }
  }

  async function saveUploadedCompletionPhotoReferences(references: string[]) {
    if (!isCurrentCompletionSession()) return false
    if (!task || !token) return false
    if (!completionPhotoPendingTaskId || !completionPhotoPendingOwnerId) {
      Alert.alert(t('common_error'), '缺少完成照片待保存归属')
      return false
    }
    const pending = normalizePendingCompletionPhotoReferences([...pendingCompletionPhotoReferences, ...references])
    if (!pending.length) return false
    // Keep a visible in-page retry state even if local storage itself is temporarily unavailable.
    // The append request is deliberately not attempted until its remote references are durably recorded.
    setPendingCompletionPhotoReferences(pending)
    let persisted: string[]
    try {
      persisted = await setPendingWorkTaskCompletionPhotoReferences(completionPhotoPendingTaskId, completionPhotoPendingOwnerId, pending)
      assertCompletionSession()
      setPendingCompletionPhotoReferences(persisted)
    } catch (error: any) {
      Alert.alert(t('common_error'), `照片已上传，但待保存记录写入失败；请保持当前页面并点击重试保存：${String(error?.message || '请重试')}`)
      return false
    }
    try {
      assertCompletionSession()
      const receipt = await appendWorkTaskCompletionPhotos(token, String(task.id), { photo_urls: persisted })
      assertCompletionSession()
      const saved = normalizePhotoUrls(receipt.completion_photo_urls)
      setMarkPhotoUrls(saved)
      setPendingCompletionPhotoReferences([])
      void clearPendingWorkTaskCompletionPhotoReferences(completionPhotoPendingTaskId, completionPhotoPendingOwnerId).catch(() => undefined)
      // The server receipt is the business-save confirmation. A local list-cache failure must not turn that success into a false error.
      await patchDetailAndList(String(task.id), { completion_photo_urls: saved } as any).catch(() => undefined)
      Alert.alert(t('common_ok'), persisted.length > 1 ? `已保存 ${persisted.length} 张补充完成照片` : '补充完成照片已保存')
      return true
    } catch (error: any) {
      Alert.alert(t('common_error'), `照片已上传，尚未保存到完成记录：${String(error?.message || '请重试')}。可点击重试保存，无需重新上传。`)
      return false
    }
  }

  async function retrySavingUploadedCompletionPhotos() {
    if (!pendingCompletionPhotoReferences.length && !unsavedCompletionDraftReferences.length) return
    setMarking(true)
    try {
      await saveUploadedCompletionPhotoReferences(unsavedCompletionDraftReferences)
    } finally {
      setMarking(false)
    }
  }

  async function onAppendPhotosForMarking(source: 'camera' | 'library') {
    if (!task) return
    if (!token) {
      Alert.alert(t('common_error'), '请先登录')
      return
    }
    if (usesCompletionPhotoDraft(task.source_type)) {
      if (isDeepCleaningTask && !deepCleaningCanComplete) return
      await onAppendMaintenanceCompletionPhotos(source)
      return
    }
    const permitted = source === 'camera' ? await ensureCameraPerm() : await ensureLibraryPerm()
    if (!permitted) {
      Alert.alert(t('common_error'), source === 'camera' ? '请先开启相机权限' : '请先开启相册权限')
      return
    }
    const uploaded: string[] = []
    let applied = false
    const applyUploaded = () => {
      if (!uploaded.length || applied) return
      applied = true
      setMarkPhotoUrls((prev) => normalizePhotoUrls([...prev, ...uploaded]))
    }
    try {
      setMarking(true)
      const continuousCamera = source === 'camera' && String(task.task_kind || '').trim().toLowerCase() === 'deep_cleaning'
      let keepCapturing = true
      while (keepCapturing) {
        const res =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
            : await ImagePicker.launchImageLibraryAsync({
                mediaTypes: 'images',
                quality: 0.75,
                allowsEditing: false,
                allowsMultipleSelection: true,
                selectionLimit: 0,
              })
        if (res.canceled || !res.assets?.length) break
        for (const asset of res.assets as any[]) {
          const uri = String(asset?.uri || '').trim()
          if (!uri) continue
          const name = String(asset?.fileName || uri.split('/').pop() || `task-${Date.now()}.jpg`)
          const mimeType = String(asset?.mimeType || 'image/jpeg')
          const up = await uploadMzappMedia(token, { uri, name, mimeType })
          const remoteReference = String(up.remoteReference || up.url || '').trim()
          if (!remoteReference) throw new Error('上传成功但未返回照片引用')
          uploaded.push(remoteReference)
        }
        keepCapturing = continuousCamera
      }
      if (!uploaded.length) return
      if (isAlreadyDone) {
        await saveUploadedCompletionPhotoReferences(uploaded)
        return
      }
      applyUploaded()
      if (!continuousCamera) Alert.alert(t('common_ok'), uploaded.length > 1 ? `已上传 ${uploaded.length} 张照片` : '照片已上传')
    } catch (e: any) {
      if (isAlreadyDone) {
        Alert.alert(t('common_error'), `补充完成照片上传失败：${String(e?.message || '请重试')}`)
      } else {
        applyUploaded()
        Alert.alert(t('common_error'), String(e?.message || '上传失败'))
      }
    } finally {
      setMarking(false)
    }
  }

  function removeMarkPhoto(index: number) {
    if (usesCompletionPhotoDraft(task?.source_type)) {
      if (isDeepCleaningTask && !deepCleaningCanComplete) return
      const removed = completionDisplayPhotoDrafts[index]
      if (!removed || !maintenanceCompletionPhotoDrafts.some((photo) => photo.media_id === removed.media_id)) {
        setMarkPhotoUrls((current) => current.filter((reference) => reference !== removed?.remote_reference))
        return
      }
      if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId) return
      setMaintenanceCompletionPhotoDrafts((current) => current.filter((item) => item.media_id !== removed.media_id))
      void removeMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, removed.media_id)
        .catch(() => setMaintenanceCompletionPhotoDrafts((current) => current))
      return
    }
    setMarkPhotoUrls((prev) => prev.filter((_, idx) => idx !== index))
  }

  async function saveTaskPhotos(nextUrls: string[]) {
    if (!task) return
    if (!token) throw new Error('请先登录')
    const normalized = normalizePhotoUrls(nextUrls)
    const result = await updateWorkTaskPhotos(token, String(task.id), { photo_urls: normalized })
    const saved = normalizePhotoUrls(result.photo_urls)
    setTaskPhotoUrls(saved)
    await patchDetailAndList(String(task.id), { photo_urls: saved } as any)
  }

  async function onAppendTaskPhotos(source: 'camera' | 'library') {
    if (!task) return
    if (!token) {
      Alert.alert(t('common_error'), '请先登录')
      return
    }
    const permitted = source === 'camera' ? await ensureCameraPerm() : await ensureLibraryPerm()
    if (!permitted) {
      Alert.alert(t('common_error'), source === 'camera' ? '请先开启相机权限' : '请先开启相册权限')
      return
    }
    const uploaded: string[] = []
    try {
      setTaskPhotoSaving(true)
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 0.75, allowsEditing: false })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: 'images',
              quality: 0.75,
              allowsEditing: false,
              allowsMultipleSelection: true,
              selectionLimit: 0,
            })
      if (res.canceled || !res.assets?.length) return
      for (const asset of res.assets as any[]) {
        const uri = String(asset?.uri || '').trim()
        if (!uri) continue
        const name = String(asset?.fileName || uri.split('/').pop() || `offline-task-${Date.now()}.jpg`)
        const mimeType = String(asset?.mimeType || 'image/jpeg')
        const up = await uploadMzappMedia(token, { uri, name, mimeType })
        const remoteReference = String(up.remoteReference || up.url || '').trim()
        if (!remoteReference) throw new Error('上传成功但未返回照片引用')
        uploaded.push(remoteReference)
      }
      if (!uploaded.length) return
      await saveTaskPhotos([...taskPhotoUrls, ...uploaded])
      Alert.alert(t('common_ok'), uploaded.length > 1 ? `已上传 ${uploaded.length} 张照片` : '照片已上传')
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '上传失败'))
    } finally {
      setTaskPhotoSaving(false)
    }
  }

  async function removeTaskPhoto(index: number) {
    if (taskPhotoSaving) return
    try {
      setTaskPhotoSaving(true)
      await saveTaskPhotos(taskPhotoUrls.filter((_, idx) => idx !== index))
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '删除失败'))
    } finally {
      setTaskPhotoSaving(false)
    }
  }

  function maintenanceOperationId(actionName: 'executor_complete' | 'executor_unfinished' | 'deep_cleaning_complete', photoUrls: string[], note: string | null, reason: string | null, beforePhotoUrls?: string[]) {
    const signature = [String(task?.id || ''), actionName, ...photoUrls, note || '', reason || '', ...(beforePhotoUrls ? [JSON.stringify({ before: beforePhotoUrls })] : [])].join('\u001f')
    const existing = maintenanceOperationIds.current.get(signature)
    if (existing) return existing
    const operationId = `maintenance-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    maintenanceOperationIds.current.set(signature, operationId)
    return operationId
  }

  async function applyMaintenanceExecutorReceipt(receipt: {
    status?: string
    available_actions?: string[]
    completed_at?: string | null
    work_record_visible?: boolean
    work_record_state?: string | null
    work_record_date?: string | null
    work_record_read_only?: boolean
    counts_as_active_task?: boolean
  }) {
    if (!task) return
    const status = String(receipt?.status || '').trim()
    if (!status) return
    const currentWorkflow = (task as any).maintenance_workflow
    const domain = maintenanceDomainForSourceType(task.source_type)
    await patchDetailAndList(String(task.id), {
      status,
      maintenance_workflow: {
        ...(currentWorkflow && typeof currentWorkflow === 'object' ? currentWorkflow : {}),
        ...(domain ? { domain } : {}),
        status,
        available_actions: Array.isArray(receipt?.available_actions) ? receipt.available_actions : [],
      },
      completed_at: receipt.completed_at ?? null,
      work_record_visible: receipt.work_record_visible === true,
      work_record_state: receipt.work_record_state ?? null,
      work_record_date: receipt.work_record_date ?? null,
      date: receipt.work_record_date ?? task.date,
      work_record_read_only: receipt.work_record_read_only === true,
      counts_as_active_task: receipt.counts_as_active_task !== false,
    } as Partial<WorkTaskItem>)
    void reconcileActiveWorkTasksAfterLocalPatch().catch(() => undefined)
    setShowUnfinished(false)
  }

  async function cleanupSyncedMaintenanceCompletionPhotoDrafts(submittedReferences: string[]) {
    if (!maintenancePhotoDraftTaskId || !maintenancePhotoDraftOwnerId || !submittedReferences.length) return
    const refreshed = findWorkTaskItemByAnyId(String(task?.id || ''))
    const canonical = normalizePhotoUrls((refreshed as any)?.completion_photo_urls)
    if (!submittedReferences.every((reference) => canonical.includes(reference))) return
    if (isDeepCleaningSource(task?.source_type)) {
      if (!deepAfterReady || deepAfterIdentityRef.current !== deepAfterIdentity) return
      const persisted = await getMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId)
      if (deepAfterIdentityRef.current !== deepAfterIdentity || persisted.some((photo) => !photo.remote_reference || !canonical.includes(photo.remote_reference))) return
    }
    await clearMaintenanceCompletionPhotoDraft(maintenancePhotoDraftTaskId, maintenancePhotoDraftOwnerId, { deleteLocalFiles: true })
    setMaintenanceCompletionPhotoDrafts([])
  }

  async function onMarkDone() {
    if (!task) return
    if (!token) {
      Alert.alert(t('common_error'), '请先登录')
      return
    }
    if (requiresMarkPhotos && !effectiveMarkPhotoUrls.length) {
      Alert.alert(t('common_error'), '请先拍照上传')
      return
    }
    if (usesCompletionPhotoDraft(task.source_type) && maintenanceCompletionPhotoDrafts.some((photo) => !String(photo.remote_reference || '').trim())) {
      Alert.alert(t('common_error'), '仍有照片等待上传，请先重试照片上传或删除该照片')
      return
    }
    if (isDeepCleaningTask && (!beforeDraftReady || !deepAfterReady)) {
      Alert.alert(t('common_error'), '前后图草稿尚未读取，请稍后重试；读取失败请重新打开任务')
      return
    }
    if (isDeepCleaningTask && beforePhotoDrafts.some((photo) => !photo.remote_reference)) {
      Alert.alert(t('common_error'), '清洁前照片仍待上传，请重试或移除本次草稿')
      return
    }
    if (isDeepCleaningTask && !deepCleaningCanComplete) {
      Alert.alert(t('common_error'), '当前深清任务暂无提交操作，请刷新后重试。')
      return
    }
    if (isMaintenanceTask && !maintenanceCanComplete) {
      Alert.alert(t('common_error'), '当前维修任务暂无完成操作，请刷新后重试。')
      return
    }
    try {
      assertCompletionSession()
      setMarking(true)
      const note = markNote.trim() || null
      if (isDeepCleaningTask) {
        const beforeReferences = normalizePhotoUrls(beforePhotoDrafts.map((photo) => photo.remote_reference))
        const receipt = await submitDeepCleaningCompletion(token, {
          recordId: String(task.source_id || '').trim(),
          completionPhotoUrls: effectiveMarkPhotoUrls,
          completionNote: note,
          beforePhotoUrls: beforeReferences.length ? beforeReferences : undefined,
          operationId: maintenanceOperationId('deep_cleaning_complete', effectiveMarkPhotoUrls, note, null, beforeReferences),
        })
        assertCompletionSession()
        const status = String(receipt.workflow_status || receipt.status || '').trim()
        if (status !== 'pending_review') throw new Error('提交回执状态不完整，请刷新确认，勿重复上传照片')
        assertCompletionSession()
        await patchDetailAndList(String(task.id), {
          status: receipt.status,
          source_workflow_status: status,
          ...(Array.isArray(receipt.photo_urls) ? { photo_urls: normalizePhotoUrls(receipt.photo_urls) } : {}),
          deep_cleaning_workflow: { status, available_actions: receipt.available_actions || [] },
          available_actions: [],
          ...(Array.isArray(receipt.completion_photo_urls) || Array.isArray(receipt.repair_photo_urls)
            ? { completion_photo_urls: receipt.completion_photo_urls || receipt.repair_photo_urls } : {}),
          completion_note: note,
          completed_at: receipt.completed_at ?? null,
          work_record_visible: receipt.work_record_visible === true,
          work_record_state: receipt.work_record_state ?? status,
          work_record_date: receipt.work_record_date ?? null,
          work_record_read_only: receipt.work_record_read_only === true,
          counts_as_active_task: receipt.counts_as_active_task !== false,
        }).catch(() => undefined)
        assertCompletionSession()
        void reconcileActiveWorkTasksAfterLocalPatch().catch(() => undefined)
        if (beforeReferences.length && beforeReferences.every((reference) => normalizePhotoUrls(receipt.photo_urls).includes(reference))) {
          await (async () => {
            const persisted = await getMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner)
            if (!persisted.length || persisted.some((photo) => !photo.remote_reference || !normalizePhotoUrls(receipt.photo_urls).includes(photo.remote_reference))) return
            await clearMaintenanceCompletionPhotoDraft(beforeDraftTaskKey, beforeDraftOwner, { deleteLocalFiles: true })
            if (beforeIdentityRef.current === beforeIdentity) setBeforePhotoDrafts([])
          })().catch(() => undefined)
        }
        await cleanupSyncedMaintenanceCompletionPhotoDrafts(effectiveMarkPhotoUrls).catch(() => undefined)
        assertCompletionSession()
        Alert.alert(t('common_ok'), '已提交完成，等待管理员审核')
        props.navigation.goBack()
        return
      }
      if (maintenanceDomain) {
        const receipt = await submitMaintenanceExecutorAction(token, {
          domain: maintenanceDomain,
          recordId: String(task.source_id || '').trim(),
          action: 'executor_complete',
          completionPhotoUrls: effectiveMarkPhotoUrls,
          completionNote: note,
          operationId: maintenanceOperationId('executor_complete', effectiveMarkPhotoUrls, note, null),
        })
        assertCompletionSession()
        await applyMaintenanceExecutorReceipt(receipt)
        // Keep the authoritative executor receipt in the currently displayed
        // task-list bucket. A detail fallback refresh uses a different bucket;
        // switching to it here can restore the original day's stale `assigned`
        // cache when navigation returns to the task list.
        await cleanupSyncedMaintenanceCompletionPhotoDrafts(effectiveMarkPhotoUrls)
        assertCompletionSession()
        Alert.alert(t('common_ok'), '已提交完成，等待审核')
        props.navigation.goBack()
        return
      }
      const receipt = await markWorkTask(token, String(task.id), {
        action: 'done',
        photo_url: effectiveMarkPhotoUrls[0] || null,
        photo_urls: effectiveMarkPhotoUrls,
        note,
      })
      assertCompletionSession()
      await patchDetailAndList(String(task.id), {
        status: 'done',
        completion_photo_urls: effectiveMarkPhotoUrls,
        completion_note: note,
        completion_reason: null,
        ...(receipt?.work_record_visible === true
          ? {
              completed_at: receipt?.completed_at ?? null,
              work_record_visible: true,
              work_record_state: receipt?.work_record_state ?? 'completed',
              work_record_date: receipt?.work_record_date ?? null,
              date: receipt?.work_record_date ?? task.date,
              work_record_read_only: receipt?.work_record_read_only === true,
              counts_as_active_task: receipt?.counts_as_active_task !== false,
            }
          : {}),
      } as any)
      assertCompletionSession()
      Alert.alert(t('common_ok'), '已标记完成')
      props.navigation.goBack()
    } catch (e: any) {
      if (!isCurrentCompletionSession()) return
      if (isMaintenanceTask && isMaintenanceStateChangedError(e)) {
        try {
          const refreshed = await reconcileActiveWorkTasksAfterLocalPatch()
          if (refreshed) {
            assertCompletionSession()
            Alert.alert(t('common_ok'), '维修任务状态已同步，请查看最新状态。')
            return
          }
        } catch {
          // Fall through to the actionable manual-refresh message below.
        }
        Alert.alert(t('common_error'), '维修任务状态已变化，请下拉刷新后查看最新状态。')
        return
      }
      Alert.alert(t('common_error'), String(e?.message || '提交失败'))
    } finally {
      if (isCurrentCompletionSession()) setMarking(false)
    }
  }

  async function onMarkDefer() {
    if (isDeepCleaningSource(task?.source_type)) return
    if (!task) return
    if (!token) {
      Alert.alert(t('common_error'), '请先登录')
      return
    }
    // A maintenance executor may report an unfinished task before completion
    // evidence exists. The server requires its reason, while photos are optional.
    if (!isMaintenanceTask && requiresMarkPhotos && !effectiveMarkPhotoUrls.length) {
      Alert.alert(t('common_error'), '请先拍照上传')
      return
    }
    const r = deferReason.trim()
    if (!r) {
      Alert.alert(t('common_error'), '请填写未完成原因')
      return
    }
    if (usesCompletionPhotoDraft(task.source_type) && maintenanceCompletionPhotoDrafts.some((photo) => !String(photo.remote_reference || '').trim())) {
      Alert.alert(t('common_error'), '仍有照片等待上传，请先重试照片上传或删除该照片')
      return
    }
    if (isMaintenanceTask && !maintenanceCanUnfinished) {
      Alert.alert(t('common_error'), '当前维修任务暂无未完成操作，请刷新后重试。')
      return
    }
    try {
      assertCompletionSession()
      setMarking(true)
      const note = markNote.trim() || null
      if (maintenanceDomain) {
        const receipt = await submitMaintenanceExecutorAction(token, {
          domain: maintenanceDomain,
          recordId: String(task.source_id || '').trim(),
          action: 'executor_unfinished',
          completionPhotoUrls: effectiveMarkPhotoUrls,
          completionNote: note,
          reason: r,
          operationId: maintenanceOperationId('executor_unfinished', effectiveMarkPhotoUrls, note, r),
        })
        assertCompletionSession()
        await applyMaintenanceExecutorReceipt(receipt)
        await cleanupSyncedMaintenanceCompletionPhotoDrafts(effectiveMarkPhotoUrls)
        assertCompletionSession()
        Alert.alert(t('common_ok'), '已记录未完成原因，任务仍待处理')
        props.navigation.goBack()
        return
      }
      await markWorkTask(token, String(task.id), {
        action: 'defer',
        photo_url: effectiveMarkPhotoUrls[0] || null,
        photo_urls: effectiveMarkPhotoUrls,
        reason: r,
        note,
      })
      assertCompletionSession()
      await patchDetailAndList(String(task.id), { status: 'todo', completion_photo_urls: effectiveMarkPhotoUrls, completion_note: note, completion_reason: r } as any)
      assertCompletionSession()
      Alert.alert(t('common_ok'), '已挪到下次')
      props.navigation.goBack()
    } catch (e: any) {
      if (!isCurrentCompletionSession()) return
      if (isMaintenanceTask && isMaintenanceStateChangedError(e)) {
        try {
          const refreshed = await reconcileActiveWorkTasksAfterLocalPatch()
          if (refreshed) {
            assertCompletionSession()
            Alert.alert(t('common_ok'), '维修任务状态已同步，请查看最新状态。')
            return
          }
        } catch {
          // Fall through to the actionable manual-refresh message below.
        }
        Alert.alert(t('common_error'), '维修任务状态已变化，请下拉刷新后查看最新状态。')
        return
      }
      Alert.alert(t('common_error'), String(e?.message || '提交失败'))
    } finally {
      if (isCurrentCompletionSession()) setMarking(false)
    }
  }

  async function onToggleGuestCheckedOut(action?: WorkTaskAvailableAction) {
    if (!task) return
    if (!token) return
    const currentCheckedOutAt = String((task as any).checked_out_at || '').trim()
    const taskDate = String(task.scheduled_date || task.date || '').trim()
    if (isBeforeToday(taskDate)) return
    const nextCheckedOutAt = currentCheckedOutAt ? null : new Date().toISOString()
    try {
      setCheckedOutPending(true)
      const taskIds = checkoutTaskIdsFromTask(task, action)
      await patchDetailAndList(String(task.id), { checked_out_at: nextCheckedOutAt } as any)
      if (taskIds.length) {
        await markGuestCheckedOutByTasks(token, { task_ids: taskIds, action: currentCheckedOutAt ? 'unset' : 'set' })
      } else {
        const orderId = String((task as any)?.order_id_checkout || (task as any)?.order_id || '').trim()
        if (!orderId) throw new Error('缺少订单ID')
        await markGuestCheckedOutByOrder(token, { order_id: orderId, action: currentCheckedOutAt ? 'unset' : 'set' })
      }
      Alert.alert(t('common_ok'), currentCheckedOutAt ? '已取消退房' : '已标记已退房')
      props.navigation.goBack()
    } catch (e: any) {
      await patchDetailAndList(String(task.id), { checked_out_at: currentCheckedOutAt || null } as any)
      Alert.alert(t('common_error'), String(e?.message || '提交失败'))
    } finally {
      setCheckedOutPending(false)
    }
  }

  async function onToggleGuestReadyNotification(action: WorkTaskAvailableAction) {
    if (activeRole !== 'customer_service' || !task || !token || guestReadyPending) return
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

  useEffect(() => {
    if (!task) return
    if (action !== 'upload_key') return
    if (autoUploadKeyDone) return
    props.navigation.setParams({ action: undefined })
    setAutoUploadKeyDone(true)
    ;(async () => {
      await onUploadKey()
    })()
  }, [action, task, autoUploadKeyDone, props.navigation])

  if (!hasInit) {
    return (
      <View style={styles.page}>
        <Text style={styles.muted}>{t('common_loading')}</Text>
      </View>
    )
  }

  if (!task) {
    return (
      <View style={styles.page}>
        <Text style={styles.muted}>{resolvingRemote ? t('common_loading') : t('common_error')}</Text>
      </View>
    )
  }

  const meta = getTaskStatusMeta(task, roleNames, user?.id)
  const workRecordDate = String(task.work_record_date || '').trim().slice(0, 10)
  const originalScheduledDate = String(task.original_scheduled_date || (task.work_record_visible ? '' : task.scheduled_date) || '').trim().slice(0, 10)
  const workRecordDescription = workRecordReadOnly
    ? [
        '只读工作记录',
        workRecordDate ? `记录日期 ${workRecordDate}` : null,
        originalScheduledDate ? `原计划 ${originalScheduledDate}` : null,
        ['pending_review', 'completed', 'reassigned'].includes(String(task.work_record_state || '').trim()) && task.completed_by_name
          ? `执行人 ${task.completed_by_name}`
          : null,
      ].filter(Boolean).join(' · ')
    : ''
  const keyHandoverPendingNotice = getKeyHandoverPendingNotice(task, {
    activeRole,
    managerView: isManagerRole(activeRole),
  })
  const phaseHistoryLines = dailyTaskPhaseHistoryLines(task)
  const metaStyles = statusPillStylePair(meta.tone)
  const kind = taskKindLabel(task.task_kind)
  const region = String(task.property?.region || '').trim()
  const code = String(task.property?.code || '').trim()
  const unitType = String(task.property?.unit_type || '').trim()
  const followupTitle = isPropertyFollowupTask(task) ? propertyFollowupTaskTitle(task) : ''
  const title = isPropertyFollowupTask(task) && followupTitle
    ? [region ? `${region} ${code}` : code, followupTitle || task.title || '-'].filter(Boolean).join(' · ').trim()
    : `${region ? `${region} ` : ''}${code || task.title || '-'}`.trim()
  const isDeepCleaningTask = isDeepCleaningSource(task.source_type)
  const checkoutTime = isDeepCleaningTask ? '' : checkoutTimeForDisplay(task)
  const checkinTime = isDeepCleaningTask ? '' : checkinTimeForDisplay(task)
  const guideUrl = normalizeHttpUrl(task.property?.access_guide_link)
  const taskType = String((task as any).task_type || '').trim().toLowerCase()
  const isCheckoutTask = taskType === 'checkout_clean' || !!checkoutTime
  const turnoverDisplay = turnoverDisplayOf(task)
  const canViewLockCodes = canViewReadOnlyWorkRecordLockCodes(task)
  const oldCode = canViewLockCodes ? oldCodeForDisplay(task) : ''
  const newCode = canViewLockCodes ? newCodeForDisplay(task) : ''
  const guestSpecialRequest = guestRequestForDisplay(task)
  const orderNote = String((task as any)?.order_note || '').trim()
  const urgency = urgencyMeta(task.urgency)
  const isCleaningSource = task.source_type === 'cleaning_tasks'
  const isKeyHandoverTask = isKeyHandoverExecutionTask(task as any)
  const isStayoverTask = isCleaningSource && isStayoverTaskType(taskType)
  const isCheckinSiteExecution = isCheckinSiteExecutionTask(task as any)
  const personnel = taskPersonnelPresentation(task as any)
  const isCleaningOrInspection = isCleaningSource && (String(task.task_kind || '').toLowerCase() === 'cleaning' || String(task.task_kind || '').toLowerCase() === 'inspection' || isKeyHandoverTask || isCheckinSiteExecution)
  const wifiSsid = String((task as any)?.property?.wifi_ssid || '').trim()
  const wifiPassword = String((task as any)?.property?.wifi_password || '').trim()
  const hasCheckout = !!checkoutTime
  const hasCheckin = !!checkinTime
  const isLateCheckout = hasCheckout && isLateCheckoutDisplay(task, checkoutTime)
  const isEarlyCheckin = hasCheckin && isEarlyCheckinDisplay(task, checkinTime)
  const isLateCheckin = hasCheckin && isLateCheckinDisplay(task, checkinTime)
  const titleSuffix = isDeepCleaningTask ? '' : cleaningTaskTitleSuffix(task as any)
  const title2 = `${title}${titleSuffix ? ` ${titleSuffix}` : ''}`.trim()
  const remoteKeyPhotoUrl = String((task as any).key_photo_url || '').trim() || null
  const pendingKeyPhotoUrl = String(keyQueueItem?.local_uri || keyQueueItem?.uploaded_url || '').trim() || null
  const keyPhotoEffectiveState = selectKeyPhotoEffectiveState({
    key_photo_url: remoteKeyPhotoUrl,
    has_local_pending: !!keyQueueItem,
  })
  const keyPhotoUrl = remoteKeyPhotoUrl || pendingKeyPhotoUrl
  const keyPhotoStatusText = keyPhotoEffectiveState === 'recorded'
    ? '钥匙已正式记录'
    : keyPhotoEffectiveState === 'pending_sync'
      ? '钥匙照片待同步'
      : '未上传钥匙照片'
  const keyPhotoVisibleError = getKeyUploadVisibleError(keyQueueItem?.last_error)
  const readOnlyLockboxVideoReference = String(readOnlyLockboxVideo?.uploaded_key || readOnlyLockboxVideo?.uploaded_url || '').trim()
  const readOnlyLockboxVideoTaskId = String(readOnlyLockboxVideo?.task_id || '').trim()
  const lockboxVideoUrl = workRecordReadOnly
    ? readOnlyLockboxVideoReference || null
    : String((task as any).lockbox_video_url || '').trim() || null
  const lockboxVideoSource = workRecordReadOnly && lockboxVideoUrl && readOnlyLockboxVideoTaskId
    ? buildCleaningMediaVideoSource(token, lockboxVideoUrl, {
        accessTaskId: readOnlyLockboxVideoTaskId,
        accessSourceIds: readOnlyPhotoRelationIds,
        mediaScope: readOnlyMediaScope as 'cleaner' | 'inspector' | 'manager',
      })
    : { uri: toAbsoluteUrl(lockboxVideoUrl) }
  const canDisplayLockboxVideo = workRecordReadOnly
    ? readOnlyViews?.lockbox_video === true && Boolean(lockboxVideoSource.uri)
    : canViewLockboxVideo && Boolean(lockboxVideoSource.uri)
  const taskNote = String((task as any).note || '').trim()
  const checkedOutAt = String((task as any).checked_out_at || '').trim()
  const isCheckedOut = !!checkedOutAt
  const taskDate = String(task.scheduled_date || task.date || '').trim()
  const isHistoricalTask = isBeforeToday(taskDate)
  const keyRequirementTags = resolveKeyRequirementTags(task, { hasCheckout, hasCheckin, isCheckedOut })
  const checkoutSets = keyRequirementTags.checkoutSets
  const checkinSets = keyRequirementTags.checkinSets
  const showCheckout = isCleaningSource && keyRequirementTags.showCheckout
  const showCheckin = isCleaningSource && keyRequirementTags.showCheckin
  const isCleaningTask = isCleaningSource && String(task.task_kind || '').toLowerCase() === 'cleaning'
  const isInspectionTask = isCleaningSource && String(task.task_kind || '').toLowerCase() === 'inspection'
  const isOfflineTask = String(task.task_kind || '').toLowerCase() === 'offline'
  const maintenanceDomain = maintenanceDomainForSourceType(task.source_type)
  const isMaintenanceTask = maintenanceDomain !== null
  const deepCleaningWorkflow = task.deep_cleaning_workflow
  const deepCleaningCanComplete = !workRecordReadOnly && deepCleaningWorkflow?.available_actions?.includes('complete') === true
  const deepCleaningPendingReview = isDeepCleaningTask && String(deepCleaningWorkflow?.status || task.status) === 'pending_review'
  const usesPhotoDraft = usesCompletionPhotoDraft(task.source_type)
  const workerRecordState = String(task.work_record_state || '')
  const workerUserId = roleNames.includes('maintenance_staff') ? String(user?.id || '') : ''
  const isCurrentAssignedWorker = !!workerUserId && String(task.assignee_id || '') === workerUserId
  const canRequestAssignedWorkerContext = isCurrentAssignedWorker
    && !['reassigned', 'completed', 'cancelled'].includes(workerRecordState)
  // A rejected submission may retain its worker only on the historical evidence
  // projection. The dedicated GET, not this request hint, confers eligibility.
  const canRequestWorkerCorrection = !!workerUserId && (
    canRequestAssignedWorkerContext
    || (workerRecordState === 'reassigned' && String(task.completed_by_user_id || '') === workerUserId)
  )
  const isInternalMaintenanceTask = maintenanceDomain === 'internal'
  const maintenanceWorkflow = task.maintenance_workflow || null
  const maintenanceActions = new Set(Array.isArray(maintenanceWorkflow?.available_actions) ? maintenanceWorkflow.available_actions : [])
  const maintenanceCanComplete = maintenanceActions.has('executor_complete')
  const maintenanceCanUnfinished = maintenanceActions.has('executor_unfinished')
  const maintenanceState = String(maintenanceWorkflow?.status || task.status || '').trim()
  const maintenancePendingReview = isMaintenanceTask && maintenanceState === 'pending_review'
  const maintenanceTerminal = ['approved', 'closed', 'completed', 'done', 'cancelled', 'canceled'].includes(maintenanceState)
  const maintenanceCanAct = !maintenancePendingReview && !maintenanceTerminal && (maintenanceCanComplete || maintenanceCanUnfinished)
  const fieldWorkActorId = String(user?.id || '').trim()
  const fieldWorkPropertyId = String(task.property_id || '').trim()
  const fieldWorkTaskId = String(task.id || '').trim()
  const fieldWorkScope = fieldWorkTaskId.startsWith('work_task:') ? fieldWorkTaskId : `work_task:${fieldWorkTaskId}`
  const onsiteRoles = roleNames.map(role => role.trim().toLowerCase())
  const canLogOwnFieldWork = Boolean(token && fieldWorkActorId && fieldWorkPropertyId && fieldWorkTaskId
    && !workRecordReadOnly && String(task.assignee_id || '').trim() === fieldWorkActorId
    && onsiteRoles.some(role => ['cleaner', 'cleaning_inspector', 'cleaner_inspector', 'maintenance_staff'].includes(role))
    && !onsiteRoles.includes('customer_service')
    && (isInternalMaintenanceTask ? maintenanceCanComplete : isDeepCleaningTask && deepCleaningCanComplete))

  const isAlreadyDone = (() => {
    const s = String(task.status || '').trim().toLowerCase()
    return s === 'done' || s === 'completed' || s === 'ready'
  })()
  const taskActions = availableActionsForTask(task, { roleNames, activeRole })
  const feedbackTaskAction = taskActions.find((action) => action.id === 'report_issue') || null
  const executionTaskActions = taskActions.filter((action) => action.id !== 'report_issue')
  const roleScopedGuestReadyNotification = guestReadyNotificationForActiveRole(task.guest_ready_notification, activeRole)
  const roleScopedGuestReadyOutsideKey = guestReadyOutsideKeyForActiveRole(task.guest_ready_outside_key, activeRole)
  const legacySpecialReadOnlyGuestReadyNotification = workRecordReadOnly
    && readOnlyViews?.guest_context === true
    && (task.guest_ready_notification?.requirement_reasons?.length || 0) > 0
    ? { ...task.guest_ready_notification!, prior_task_notification: null }
    : null
  const guestReadyNotification = roleScopedGuestReadyNotification
    || legacySpecialReadOnlyGuestReadyNotification
  const guestReadyOutsideKey = roleScopedGuestReadyOutsideKey
    || (workRecordReadOnly && readOnlyViews?.guest_context === true && task.guest_ready_outside_key?.required === true
      ? task.guest_ready_outside_key
      : null)
  const completionPhotoAppendAction = taskActions.find((action) => action.id === 'append_completion_photo') || null
  const canAppendCompletionPhotos = !workRecordReadOnly && !isMaintenanceTask && !isDeepCleaningTask && isAlreadyDone && completionPhotoAppendAction?.enabled === true
  const canEditTaskHandling = !workRecordReadOnly && (isDeepCleaningTask ? deepCleaningCanComplete : ((!isMaintenanceTask && !isAlreadyDone) || maintenanceCanAct))
  const showTaskHandlingControls = !workRecordReadOnly && canEditTaskHandling
  const maintenanceBeforePhotoUrls = isDeepCleaningTask || maintenanceDomain === 'external'
    ? normalizePhotoUrls(task.photo_urls)
    : isInternalMaintenanceTask ? normalizePhotoUrls(task.maintenance_before_photo_urls) : []
  const canonicalCompletionPhotoDrafts: MaintenanceCompletionPhotoDraft[] = normalizePhotoUrls(task.completion_photo_urls).map((reference, index) => ({
    media_id: `saved-maintenance-photo-${index}`,
    local_uri: null,
    remote_reference: reference,
    name: `maintenance-${index + 1}.jpg`,
    mime_type: 'image/jpeg',
    captured_at: '',
    upload_state: 'remote_stored',
    error_code: null,
  }))
  const maintenanceDisplayPhotoDrafts: MaintenanceCompletionPhotoDraft[] = isDeepCleaningTask
    ? [...canonicalCompletionPhotoDrafts, ...(deepCleaningCanComplete ? maintenanceCompletionPhotoDrafts.filter((photo) => !photo.remote_reference || !canonicalCompletionPhotoDrafts.some((saved) => saved.remote_reference === photo.remote_reference)) : [])]
    : maintenanceCompletionPhotoDrafts.length ? maintenanceCompletionPhotoDrafts : canonicalCompletionPhotoDrafts
  const selectedOfflineEditAssignee = offlineEditUsers.find((item) => item.id === offlineEditAssigneeId) || null
  const selectedOfflineEditProperty = offlineEditProperties.find((item) => item.id === offlineEditPropertyId) || null

  function openOfflineEdit() {
    if (!task || !canEditOfflineTask) return
    setOfflineEditDate(String(task.scheduled_date || task.date || '').slice(0, 10))
    setOfflineEditTitle(String(task.title || '').trim())
    setOfflineEditContent(stripPhotoLines(task.summary))
    setOfflineEditPropertyId(String(task.property_id || task.property?.id || '').trim() || null)
    setOfflineEditAssigneeId(String(task.assignee_id || '').trim() || null)
    setOfflineEditAssigneeOpen(false)
    setOfflineEditPropertyOpen(false)
    setOfflineEditOpen(true)
  }

  async function saveOfflineEdit() {
    if (!task || !token || !canEditOfflineTask || offlineEditBusy) return
    Keyboard.dismiss()
    const date = String(offlineEditDate || '').trim()
    const title0 = String(offlineEditTitle || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      Alert.alert(t('common_error'), '请输入正确的执行日期（YYYY-MM-DD）')
      return
    }
    if (!title0) {
      Alert.alert(t('common_error'), '请输入任务标题')
      return
    }
    const sourceId = String(task.source_id || '').trim() || String(task.id || '').replace(/^cleaning_offline_tasks:/, '')
    if (!sourceId) return
    setOfflineEditBusy(true)
    try {
      const updated = await updateCleaningOfflineTask(token, sourceId, {
        date,
        title: title0,
        content: String(offlineEditContent || '').trim(),
        property_id: offlineEditPropertyId,
        assignee_id: offlineEditAssigneeId,
      })
      const nextProperty = selectedOfflineEditProperty
        ? {
            id: selectedOfflineEditProperty.id,
            code: selectedOfflineEditProperty.code,
            region: selectedOfflineEditProperty.region || null,
            address: String(task.property?.address || ''),
            unit_type: String(task.property?.unit_type || ''),
          }
        : null
      patchWorkTaskItem(task.id, {
        title: String(updated?.title || title0),
        summary: updated?.content == null ? String(offlineEditContent || '').trim() : String(updated.content || ''),
        scheduled_date: String(updated?.date || date).slice(0, 10),
        date: String(updated?.date || date).slice(0, 10),
        property_id: updated?.property_id == null ? offlineEditPropertyId : updated.property_id,
        property: nextProperty,
        assignee_id: updated?.assignee_id == null ? offlineEditAssigneeId : updated.assignee_id,
        status: String(updated?.status || (offlineEditAssigneeId ? 'assigned' : task.status)),
      } as any)
      setOfflineEditOpen(false)
      Alert.alert(t('common_ok'), '线下任务已保存')
    } catch (e: any) {
      Alert.alert(t('common_error'), String(e?.message || '保存失败'))
    } finally {
      setOfflineEditBusy(false)
    }
  }

  const inspectionMode = effectiveInspectionMode(task as any)
  const inspectionPlanLabel = inspectionModeLabel(inspectionMode, String((task as any).inspection_due_date || '').trim() || null)
  const isPasswordOnlyInspection = isPasswordOnlyInspectionTask(task as any)
  const showInspectionScope = isPasswordOnlyInspection || isCheckinSiteExecution
  const inspectionScopeText = isPasswordOnlyInspection ? '仅改密码' : (showInspectionScope ? inspectionScopeLabel((task as any).inspection_scope) : '')
  const stayoverTagStyles = taskTagStylePair('normal')
  const kindTagStyles = taskTagStylePair(getTaskKindTone(task.task_kind))
  const checkoutTagStyles = taskTagStylePair('danger')
  const checkinTagStyles = taskTagStylePair('pending')
  const lateCheckoutTagStyles = taskTagStylePair('danger')
  const earlyCheckinTagStyles = taskTagStylePair('info')
  const guestReadyNotificationTagStyles = taskTagStylePair(
    guestReadyNotification?.status === 'notified' ? 'success' : 'pending',
  )
  const inspectionPlanTagStyles = taskTagStylePair(getInspectionModeTone(inspectionMode))
  const inspectionScopeTagStyles = taskTagStylePair(getInspectionScopeTone(isPasswordOnlyInspection))
  const isSelfCompleteEligible = isCleaningTask && isSelfCompleteMode(task as any) && (isCheckoutTask || isStayoverTask)
  const isDirectCompleteEligible = isCleaningTask && (isSelfCompleteEligible || isStayoverTask)
  const isPendingInspectionDecision = isCleaningTask && !isStayoverTask && inspectionMode === 'pending_decision'
  const showInspectionPlanTag = (isCleaningTask || isInspectionTask) && !isStayoverTask && !isPasswordOnlyInspection
  const canDeleteKeyPhoto = !workRecordReadOnly && (roleNames.includes('cleaner') || roleNames.includes('cleaner_inspector')) && isCleaningTask && !!keyPhotoUrl
  const hasCleaningSubmissionSignal = typeof (task as any)?.cleaning_submission_ready === 'boolean'
  const isCleaningSubmitted = isCleaningTask && (hasCleaningSubmissionSignal
    ? (task as any).cleaning_submission_ready === true
    : isCleaningWorkSubmitted((task as any).cleaning_status || task.status))
  const restockItems = Array.isArray((task as any)?.restock_items) ? ((task as any).restock_items as any[]) : []
  const restockSummary = restockItems
    .map((item) => {
      const label = String(item?.label || item?.item_id || '').trim()
      if (!label) return null
      const qty = item?.qty == null ? null : Number(item.qty)
      const suffix = Number.isFinite(qty as any) && qty ? ` x${qty}` : ''
      return String(item?.status || '').trim() === 'carry_forward'
        ? `${label}${suffix}（上次检查要求下次退房补）`
        : `${label}${suffix}`
    })
    .filter(Boolean) as string[]
  const hasServerTaskActions = Array.isArray((task as any)?.available_actions)
  const renderTaskActionButton = (action: WorkTaskAvailableAction) => {
    const disabledReason = action.disabled_reason ? actionDisabledReasonText(action.disabled_reason) : ''
    const checkedOutVisual = action.id === 'mark_guest_checkout' && isCheckedOut
    const isEqualWidthAction = action.id === 'upload_key_photo'
      || action.id === 'fill_supplies'
      || action.id === 'complete_cleaning'
      || action.id === 'upload_access_video'
    const isFullWidthAction = action.id === 'report_issue'
    const localDisabled =
      (action.id === 'upload_key_photo' && (keyUploading || keyPhotoEffectiveState !== 'missing'))
      || (action.id === 'mark_guest_checkout' && (!token || isHistoricalTask || checkedOutPending))
      || ((action.id === 'record_guest_ready_notified'
        || action.id === 'revoke_guest_ready_notified'
        || action.id === 'register_guest_ready_outside_key'
        || action.id === 'cancel_guest_ready_outside_key') && (!token || guestReadyPending))
    const isTaskCompletedAction = action.disabled_reason === 'task_completed'
    const isReadOnlyInspectionAction = action.id === 'submit_inspection' && action.read_only === true
    const isReadOnlyTaskAction = isReadOnlyInspectionAction
    const isSuppliesRecordedAction = action.id === 'fill_supplies' && (isCleaningSubmitted || isTaskCompletedAction)
    const disabled = !isReadOnlyTaskAction && (isSuppliesRecordedAction || !action.enabled || localDisabled)
    const showActionReason = disabled
      && !!disabledReason
      && hasServerTaskActions
      && !(action.id === 'upload_key_photo' && keyPhotoEffectiveState !== 'missing')
      && !isTaskCompletedAction
      && !isSuppliesRecordedAction
    const label = action.id === 'upload_key_photo'
      ? (keyUploading
        ? t('common_loading')
        : keyPhotoEffectiveState === 'recorded'
          ? '钥匙已记录'
          : keyPhotoEffectiveState === 'pending_sync'
            ? '钥匙待同步'
            : action.label)
      : isSuppliesRecordedAction
        ? '补品已记录'
        : isReadOnlyInspectionAction
          ? '查看检查照片'
        : isTaskCompletedAction
          ? '任务已完成'
          : action.id === 'mark_guest_checkout' && checkedOutPending
            ? '提交中...'
            : (action.id === 'record_guest_ready_notified'
              || action.id === 'revoke_guest_ready_notified'
              || action.id === 'register_guest_ready_outside_key'
              || action.id === 'cancel_guest_ready_outside_key') && guestReadyPending
              ? '保存中...'
            : action.label
    const onPress = () => {
      if (isSuppliesRecordedAction) {
        const route = navigationForWorkTaskAction(task, action)
        if (route) props.navigation.navigate(route.screen as any, route.params as any)
        return
      }
      if (isReadOnlyTaskAction) {
        const route = navigationForWorkTaskAction(task, action)
        if (route) props.navigation.navigate(route.screen as any, route.params as any)
        return
      }
      if (disabled) {
        if (disabledReason && hasServerTaskActions) Alert.alert('暂不可操作', disabledReason)
        return
      }
      if (action.id === 'upload_key_photo') return void onUploadKey()
      if (action.id === 'mark_guest_checkout') return void onToggleGuestCheckedOut(action)
      if (action.id === 'record_guest_ready_notified'
        || action.id === 'revoke_guest_ready_notified'
        || action.id === 'register_guest_ready_outside_key'
        || action.id === 'cancel_guest_ready_outside_key') return void onToggleGuestReadyNotification(action)
      const route = navigationForWorkTaskAction(task, action)
      if (route) props.navigation.navigate(route.screen as any, route.params as any)
    }
    return (
      <Pressable
        key={`${action.id}:${action.target || ''}:${action.label}`}
        testID={`task-detail-action-${task.id}-${action.id}`}
        onPress={onPress}
        disabled={disabled && !disabledReason && !isSuppliesRecordedAction}
        style={({ pressed }) => [
          styles.actionBtn,
          isCompactLayout ? styles.actionBtnCompact : null,
          isEqualWidthAction ? styles.actionBtnEqualWidth : null,
          isFullWidthAction ? styles.actionBtnFullWidth : null,
          pressed ? styles.pressed : null,
          checkedOutVisual || (disabled && !isReadOnlyTaskAction) ? styles.actionBtnDisabled : null,
        ]}
      >
        <Text style={[styles.actionText, checkedOutVisual || (disabled && !isReadOnlyTaskAction) ? { color: '#6B7280' } : null]}>{label}</Text>
        {showActionReason ? <Text style={styles.actionReasonText}>{disabledReason}</Text> : null}
      </Pressable>
    )
  }
  const previewVisible = previewDeepIdentity ? isDeepCleaningTask && previewDeepIdentity === deepAfterIdentity && !!(previewUrl || previewLocalUri) : !!(previewUrl || previewLocalUri)

  const detailText = (() => {
    if (isCleaningSource) return null
    if (isOfflineTask) return null
    const s = stripPhotoLines(task.summary)
    return propertyFollowupTaskDetail(task, s) || null
  })()
  const completionDisplayPhotoDrafts = (isMaintenanceTask || isDeepCleaningTask) ? maintenanceDisplayPhotoDrafts : [
    ...markPhotoUrls.filter((url) => !maintenanceCompletionPhotoDrafts.some((photo) => photo.remote_reference === url)).map((url, index): MaintenanceCompletionPhotoDraft => ({
      media_id: `saved-offline-${index}`, local_uri: null, remote_reference: url, name: `photo-${index}.jpg`,
      mime_type: 'image/jpeg', captured_at: '', upload_state: 'remote_stored', error_code: null,
    })),
    ...maintenanceCompletionPhotoDrafts,
  ]
  const effectiveMarkPhotoUrls = usesPhotoDraft
    ? completionDisplayPhotoDrafts.map((photo) => String(photo.remote_reference || '').trim()).filter(Boolean)
    : markPhotoUrls
  const maintenancePhotosAwaitingUpload = usesPhotoDraft && completionDisplayPhotoDrafts.some((photo) => !String(photo.remote_reference || '').trim())
  const unsavedCompletionDraftReferences = task.source_type === 'cleaning_offline_tasks'
    ? maintenanceCompletionPhotoDrafts.map((photo) => String(photo.remote_reference || '').trim())
      .filter((reference) => reference && !normalizePhotoUrls(task.completion_photo_urls).includes(reference))
    : []
  const hasPendingCompletionPhotoSave = !isMaintenanceTask && isAlreadyDone && (pendingCompletionPhotoReferences.length > 0 || unsavedCompletionDraftReferences.length > 0)
  const requiresMarkPhotos = !isOfflineTask
  const offlineDetail = (() => {
    if (!isOfflineTask) return null
    const code2 = String(task.property?.code || '').trim()
    const t1 = String(task.title || '').trim()
    if (t1 && (!code2 || t1 !== code2) && t1 !== title2) return t1
    const s1 = stripPhotoLines(task.summary)
    if (s1) return s1
    if (!t1) return null
    if (code2 && t1 === code2) return null
    if (t1 === title2) return null
    return t1
  })()
  const taskAddressRow = task.property?.address ? (
          <Pressable
            onPress={async () => {
              try {
                await Clipboard.setStringAsync(String(task.property?.address || ''))
                Alert.alert(t('common_ok'), '地址已复制')
              } catch {
                Alert.alert(t('common_error'), '复制失败')
              }
            }}
            style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
          >
            <Ionicons name="location-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{task.property.address}</Text>
            <Ionicons name="copy-outline" size={moderateScale(14)} color="#9CA3AF" />
          </Pressable>
        ) : null
  const taskDateRow = (onEdit?: () => void) => (
    <View testID={isInternalMaintenanceTask ? "repair-detail-date" : undefined}
      style={[styles.row, onEdit ? styles.repairOverviewDateRow : null]}>
      <Ionicons name="calendar-outline" size={moderateScale(14)} color="#9CA3AF" />
      <Text testID={isInternalMaintenanceTask ? "repair-detail-date-text" : undefined} style={styles.rowText}>{task.scheduled_date || task.date}</Text>
      {onEdit ? <RepairCorrectionEditButton onPress={onEdit} /> : null}
    </View>
  )
  function repairSection(title: string, testID: string, children: React.ReactNode, count?: number, forceOpen?: boolean) {
    return isMaintenanceTask ? <RepairDetailSection key={`${task?.id}:${testID}`} title={title} testID={testID} count={count} forceOpen={forceOpen}>{children}</RepairDetailSection> : children
  }
  const beforePhotoThumbnails = (deep: boolean) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.markPhotoList}>
      {maintenanceBeforePhotoUrls.map((url, index) => (
        <View key={`${url}:${index}`} style={styles.markPhotoCard}>
          <Pressable
            testID={`${deep ? 'deep-cleaning' : 'maintenance'}-before-photo-${index}`}
            onPress={() => openPreview(String(url), mediaAccessWorkTaskId)}
            style={({ pressed }) => [styles.markPhotoThumbWrap, pressed ? styles.pressed : null]}
          >
            <CleaningMediaImage token={token} remoteReference={String(url)} accessWorkTaskId={mediaAccessWorkTaskId} style={styles.markPhotoThumb} resizeMode={deep ? "contain" : "cover"} />
          </Pressable>
        </View>
      ))}
    </ScrollView>
  )
  const repairPhotoHeading = (title: string, count: number) => <Text style={styles.repairPhotoHeading}>{title}（{count}）</Text>
  const stackRepairActions = width < 320 || fontScale >= 1.65
  function renderDetail(task: WorkTaskItem, correction?: InlineWorkerCorrection) {
    return (
    <>
    <ScrollView style={styles.page}
      contentContainerStyle={[styles.content, { paddingBottom: correction?.editing
        ? Math.max(insets.bottom, 0) + moderateScale(28) : Math.max(insets.bottom, moderateScale(20)) + moderateScale(12) }]}
      keyboardShouldPersistTaps={correction?.editing ? 'handled' : undefined}
      keyboardDismissMode={correction?.editing ? 'on-drag' : undefined}
      automaticallyAdjustKeyboardInsets={correction?.editing && Platform.OS === 'ios'}
      showsVerticalScrollIndicator={false}>
      {!isDeepCleaningTask && !isMaintenanceTask && <GuestLuggageCard
        notice={guestLuggage}
        token={token}
        accessWorkTaskId={workRecordReadOnly ? task?.id || null : null}
        accessSourceIds={workRecordReadOnly ? readOnlyPhotoRelationIds : null}
        showAcknowledge={!workRecordReadOnly && !canManagerView && roleNames.some((role) => ['cleaner', 'cleaner_inspector', 'cleaning_inspector'].includes(role))}
        showAcknowledgementSummary={canManagerView}
        onChanged={workRecordReadOnly ? undefined : ((notice) => task ? patchWorkTaskItem(task.id, { guest_luggage: notice } as any) : undefined)}
      />}

      <View style={styles.card}>
        <View style={[styles.titleMetaRow, isCompactLayout ? styles.titleRowCompact : null]}>
          <View style={styles.titleMainColumn}>
            <Text style={styles.title}>{maintenanceDomain === 'external' ? (String(task.title || '').trim() || '外部维修') : title2}</Text>
            <View style={styles.tagsRow}>
              {maintenanceDomain === 'external' ? (
                <View style={kindTagStyles.container}><Text style={kindTagStyles.text}>外部维修</Text></View>
              ) : isStayoverTask ? (
                <View style={stayoverTagStyles.container}>
                  <Text style={stayoverTagStyles.text}>入住中清洁</Text>
                </View>
              ) : (
                <>
                  <View style={kindTagStyles.container}>
                    <Text style={kindTagStyles.text}>{isKeyHandoverTask || isCheckinSiteExecution ? '检查/挂钥匙' : kind}</Text>
                  </View>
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
                  {showInspectionScope ? (
                    <View style={inspectionScopeTagStyles.container}>
                      <Text style={inspectionScopeTagStyles.text}>{inspectionScopeText}</Text>
                    </View>
                  ) : null}
                  {!isOfflineTask && urgency ? (
                    <View style={[styles.urgencyPill, urgency.pill]}>
                      <Text style={[styles.urgencyText, urgency.textStyle]}>{urgency.text}</Text>
                    </View>
                  ) : null}
                  {unitType ? (
                    <View style={styles.tagGray}>
                      <Text style={styles.tagGrayText}>{unitType}</Text>
                    </View>
                  ) : null}
                </>
              )}
              {maintenanceDomain !== 'external' && guestReadyNotification ? (
                <View style={guestReadyNotificationTagStyles.container}>
                  <Text style={guestReadyNotificationTagStyles.text}>
                    {guestReadyNotification.status === 'notified' ? '已通知客人' : '客人未通知'}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
          <View style={styles.titleSideColumn}>
            <View style={[styles.statusPill, metaStyles.pill]}>
              <Text style={[styles.statusText, metaStyles.text]}>{meta.text}</Text>
            </View>
            {canEditOfflineTask ? (
              <Pressable
                testID="offline-edit-button"
                onPress={openOfflineEdit}
                disabled={offlineEditBusy}
                style={({ pressed }) => [styles.editOfflineBtn, pressed ? styles.pressed : null, offlineEditBusy ? styles.editOfflineBtnDisabled : null]}
              >
                <Ionicons name="create-outline" size={moderateScale(14)} color={offlineEditBusy ? '#9CA3AF' : '#2563EB'} />
                <Text style={[styles.editOfflineText, offlineEditBusy ? styles.editOfflineTextDisabled : null]}>编辑任务</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {isInternalMaintenanceTask ? <View testID="repair-detail-overview" style={styles.repairVisitSummary}>
          {taskAddressRow}
          {taskDateRow(workerDetailFocused ? correction?.openEdit : undefined)}
        </View> : null}
        {isMaintenanceTask && token && canRequestAssignedWorkerContext
          ? <WorkerVisitContextCard key={task.id} token={token} taskId={mediaAccessWorkTaskId || task.id} focused={workerDetailFocused}
              layout={maintenanceDomain || undefined} omitInternalAddress={isInternalMaintenanceTask && !!task.property?.address} /> : null}

      {isDeepCleaningTask && deepCleaningPendingReview && token && user?.id && canRequestWorkerCorrection
        ? <WorkerCorrectionCard key={JSON.stringify([task.id, user.id])} token={token} taskId={mediaAccessWorkTaskId || task.id} userId={String(user.id)} accessWorkTaskId={mediaAccessWorkTaskId} deepCleaning={isDeepCleaningTask} onSaved={(record) => {
          patchWorkTaskItem(task.id, {
            summary: record.description,
            completion_note: record.note,
            ...(isDeepCleaningTask ? { photo_urls: record.before_photo_urls } : { maintenance_before_photo_urls: record.before_photo_urls }),
            completion_photo_urls: record.after_photo_urls,
          })
          setMarkNote(record.note)
        }} />
        : null}

        {!isMaintenanceTask && workRecordDescription ? (
          <View style={styles.detailPanel}>
            <Text style={styles.sectionTitle}>工作记录</Text>
            <Text style={styles.summary}>{workRecordDescription}</Text>
            {task.work_record_state === 'rescheduled' && task.rescheduled_to_date ? (
              <Text style={styles.summary}>{`延期至 ${String(task.rescheduled_to_date).slice(0, 10)}`}</Text>
            ) : null}
            {task.completion_reason ? <Text style={styles.summary}>{`原因：${task.completion_reason}`}</Text> : null}
          </View>
        ) : null}

        {keyHandoverPendingNotice ? (
          <View style={styles.detailPanel}>
            <Text style={styles.sectionTitle}>挂钥匙已完成</Text>
            <Text style={styles.summary}>{keyHandoverPendingNotice}</Text>
            <Text style={styles.mutedSmall}>任务整体仍未完成，请按下方操作补齐资料。</Text>
          </View>
        ) : null}

        {phaseHistoryLines.length ? (
          <View style={styles.detailPanel}>
            <Text style={styles.sectionTitle}>阶段记录</Text>
            {phaseHistoryLines.map((line, phaseIndex) => (
              <Text key={`${task.id}:phase:${phaseIndex}`} style={styles.summary}>{line}</Text>
            ))}
          </View>
        ) : null}

        {personnel.mode === 'execution' && maintenanceDomain !== 'external' ? (
          <View style={styles.row}>
            <Ionicons name="person-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>执行人员：{personnel.executorName || '-'}</Text>
          </View>
        ) : isDirectCompleteEligible || isPendingInspectionDecision ? (
          <View style={styles.row}>
            <Ionicons name="person-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>检查人员：无</Text>
          </View>
        ) : null}

        {unitType && isStayoverTask ? (
          <View style={styles.row}>
            <Ionicons name="bed-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{unitType}</Text>
          </View>
        ) : null}

        {!isMaintenanceTask ? taskAddressRow : null}

        {isCleaningOrInspection ? (
          <>
            <Pressable
              onPress={async () => {
                if (!wifiPassword) return
                try {
                  await Clipboard.setStringAsync(wifiPassword)
                  Alert.alert(t('common_ok'), 'Wi‑Fi 密码已复制')
                } catch {
                  Alert.alert(t('common_error'), '复制失败')
                }
              }}
              style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            >
              <Ionicons name="wifi-outline" size={moderateScale(14)} color="#9CA3AF" />
              <Text style={styles.rowText}>{`Wi‑Fi：${wifiSsid || '-'}  密码：${wifiPassword || '-'}`}</Text>
              {wifiPassword ? <Ionicons name="copy-outline" size={moderateScale(14)} color="#9CA3AF" /> : null}
            </Pressable>
          </>
        ) : null}

        {!isMaintenanceTask ? taskDateRow() : null}

        {guestReadyNotification ? (
          <View style={styles.row}>
            <Ionicons name="notifications-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>
              {guestReadyNotification.status === 'notified'
                ? `客人入住通知：已由 ${guestReadyNotification.notified_by_name || guestReadyNotification.notified_by_user_id || '-'} 于 ${guestReadyNotification.notified_at ? new Date(guestReadyNotification.notified_at).toLocaleString() : '-'} 记录`
                : '客人入住通知：尚未记录（本操作只记录人工通知状态，不会发送消息）'}
            </Text>
          </View>
        ) : null}

        {guestReadyNotification?.prior_task_notification ? (
          <View style={styles.row} testID="guest-ready-prior-task-record">
            <Ionicons name="time-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>
              {`关联订单前任务记录：${guestReadyNotification.prior_task_notification.status === 'notified' ? '已通知客人' : '已撤销'}；由 ${guestReadyNotification.prior_task_notification.notified_by_name || guestReadyNotification.prior_task_notification.last_actor_name || '-'} 于 ${new Date(guestReadyNotification.prior_task_notification.notified_at || guestReadyNotification.prior_task_notification.last_action_at).toLocaleString()} 记录。该历史不会自动覆盖当前订单状态。`}
            </Text>
          </View>
        ) : null}

        {guestReadyOutsideKey ? (
          <View style={styles.row}>
            <Ionicons name="key-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>
              {guestReadyOutsideKey.required
                ? `钥匙外挂：已由 ${guestReadyOutsideKey.registered_by_name || guestReadyOutsideKey.registered_by_user_id || '-'} 登记`
                : '钥匙外挂：未登记'}
            </Text>
          </View>
        ) : null}

        {maintenanceDomain !== 'external' && checkoutTime ? (
          <View style={styles.row}>
            <Ionicons name="time-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{`退房时间：${checkoutTime}${checkinTime ? `  入住时间：${checkinTime}` : ''}`}</Text>
          </View>
        ) : null}

        {isCleaningSource ? (
          <View style={styles.row}>
            <Ionicons name="lock-closed-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{`旧密码：${oldCode || '-'}  新密码：${newCode || '-'}`}</Text>
          </View>
        ) : null}

        {showInspectionScope ? (
          <View style={styles.row}>
            <Ionicons name={isPasswordOnlyInspection ? 'flash-outline' : 'checkmark-done-outline'} size={moderateScale(14)} color={TASK_TONE_COLORS[getInspectionScopeTone(isPasswordOnlyInspection)].text} />
            <View style={[styles.inlineTonePill, inspectionScopeTagStyles.container]}>
              <Text style={[styles.inlineTonePillText, inspectionScopeTagStyles.text]}>{`检查执行方式：${inspectionScopeText}`}</Text>
            </View>
          </View>
        ) : null}

        {taskNote ? (
          <View style={styles.row}>
            <Ionicons name="document-text-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{`备注：${taskNote}`}</Text>
          </View>
        ) : null}

        {guestSpecialRequest ? (
          <View style={styles.row}>
            <Ionicons name="chatbubble-ellipses-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{`客人需求：${guestSpecialRequest}`}</Text>
          </View>
        ) : null}

        {orderNote ? (
          <View style={styles.row}>
            <Ionicons name="document-text-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{`订单备注：${orderNote}`}</Text>
          </View>
        ) : null}

        {restockSummary.length ? (
          <View style={styles.restockWrap}>
            <Text style={styles.sectionTitle}>待补消耗品</Text>
            {restockSummary.map((item, index) => (
              <View key={`${item}-${index}`} style={styles.restockItem}>
                <Text style={styles.restockTitle}>{item}</Text>
                <Text style={styles.restockNote}>进入补品填报或检查与补充时，请优先处理这一项。</Text>
              </View>
            ))}
          </View>
        ) : null}

        {maintenanceDomain !== 'external' && !checkoutTime && checkinTime ? (
          <View style={styles.row}>
            <Ionicons name="time-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText}>{`入住时间：${checkinTime}`}</Text>
          </View>
        ) : null}

        {!isDeepCleaningTask && (!isMaintenanceTask || (isInternalMaintenanceTask && !canRequestAssignedWorkerContext)) && (guideUrl ? (
          <Pressable
            onPress={async () => {
              try {
                await Linking.openURL(guideUrl)
              } catch {
                Alert.alert(t('common_error'), '打开失败')
              }
            }}
            style={({ pressed }) => [styles.linkInlineRow, pressed ? styles.pressed : null]}
          >
            <Ionicons name="open-outline" size={moderateScale(16)} color="#2563EB" />
            <Text style={styles.linkInlineText} numberOfLines={1}>
              查看入住指南
            </Text>
          </Pressable>
        ) : (
          <View style={styles.row}>
            <Ionicons name="open-outline" size={moderateScale(14)} color="#9CA3AF" />
            <Text style={styles.rowText} numberOfLines={1}>
              无入住指南，请联系管理员
            </Text>
          </View>
        ))}

        {isCleaningSource && feedbackTaskAction ? (
          <View
            testID="task-detail-feedback-before-photos"
            style={[styles.actionsRow, isCompactLayout ? styles.actionsRowCompact : null]}
          >
            {renderTaskActionButton(feedbackTaskAction)}
          </View>
        ) : null}

        {isCleaningSource && !isStayoverTask && keyPhotoUrl ? (
          <>
            <View style={styles.line} />
            <Text style={styles.sectionTitle}>钥匙照片</Text>
            <Text style={styles.summary}>{keyPhotoStatusText}</Text>
            <Pressable
              testID="task-detail-key-photo"
              onPress={() => openPreview(keyPhotoUrl, null, null, false, readOnlyPhotoRelationIds, keyPhotoMediaScope)}
              style={({ pressed }) => [styles.photoWrap, pressed ? styles.pressed : null]}
            >
              <CleaningMediaImage
                token={token}
                localUri={String(keyPhotoUrl).startsWith('file://') ? keyPhotoUrl : null}
                remoteReference={keyPhotoUrl}
                accessSourceIds={readOnlyPhotoRelationIds}
                mediaScope={keyPhotoMediaScope}
                style={styles.photo}
                resizeMode="contain"
              />
            </Pressable>
            {keyPhotoVisibleError ? <Text style={styles.summary}>{keyPhotoVisibleError}</Text> : null}
            {canDeleteKeyPhoto ? (
              <Pressable
                testID="task-detail-delete-key-photo"
                onPress={() =>
                  Alert.alert('确认删除？', '删除后需要重新上传钥匙照片。', [
                    { text: '取消', style: 'cancel' },
                    { text: '删除', style: 'destructive', onPress: onDeleteKey },
                  ])
                }
                disabled={keyDeleting}
                style={({ pressed }) => [styles.dangerBtn, pressed ? styles.pressed : null, keyDeleting ? styles.actionBtnDisabled : null]}
              >
                <Text style={styles.dangerText}>{keyDeleting ? '删除中...' : '删除钥匙照片'}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {workRecordReadOnly && (readOnlyViews?.cleaner_photos === true || readOnlyViews?.inspection_photos === true) ? (
          <View testID="task-detail-read-only-photos" style={styles.taskPhotosPanel}>
            <View style={styles.line} />
            <Text style={styles.sectionTitle}>
              {readOnlyMediaScope === 'inspector' ? '本次检查照片' : readOnlyMediaScope === 'cleaner' ? '本次清洁照片' : '本次任务照片'}
            </Text>
            <Text style={styles.mutedSmall}>只读查看，不提供删除、重拍或补传操作。</Text>
            {readOnlyTaskPhotosLoading ? <Text style={styles.mutedSmall}>照片加载中...</Text> : null}
            {!readOnlyTaskPhotosLoading && readOnlyTaskPhotosError ? (
              <Text testID="task-detail-read-only-photos-error" style={styles.mutedSmall}>{readOnlyTaskPhotosError}</Text>
            ) : null}
            {!readOnlyTaskPhotosLoading && !readOnlyTaskPhotosError && !readOnlyTaskImagePhotos.length ? (
              <Text style={styles.mutedSmall}>本次任务暂无可查看照片。</Text>
            ) : null}
            {readOnlyTaskImagePhotos.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.markPhotoList}>
                {readOnlyTaskImagePhotos.map((photo, index) => {
                  const remoteReference = String(photo.uploaded_key || photo.uploaded_url || '').trim()
                  const localUri = String(photo.local_uri || photo.thumbnail_uri || '').trim()
                  const displayReference = remoteReference || localUri
                  if (!displayReference) return null
                  return (
                    <View key={photo.id || `${displayReference}:${index}`} style={styles.markPhotoCard}>
                      <Pressable
                        testID={`task-detail-read-only-photo-${index}`}
                        onPress={() => openPreview(displayReference, null, localUri || null, false, readOnlyPhotoRelationIds, readOnlyMediaScope as 'cleaner' | 'inspector' | 'manager')}
                        style={({ pressed }) => [styles.markPhotoThumbWrap, pressed ? styles.pressed : null]}
                      >
                        <CleaningMediaImage
                          token={token}
                          localUri={localUri || null}
                          remoteReference={remoteReference || null}
                          accessSourceIds={readOnlyPhotoRelationIds}
                          mediaScope={readOnlyMediaScope as 'cleaner' | 'inspector' | 'manager'}
                          style={styles.markPhotoThumb}
                          resizeMode="cover"
                        />
                      </Pressable>
                      <Text style={styles.photoCaption} numberOfLines={2}>{taskFormPhotoLabel(photo, index)}</Text>
                    </View>
                  )
                })}
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        {canDisplayLockboxVideo && isCleaningSource && lockboxVideoUrl ? (
          <>
            <View style={styles.line} />
            <Text style={styles.sectionTitle}>执行人上传的视频</Text>
            <View testID="task-detail-lockbox-video" style={styles.videoCard}>
              <Video
                source={lockboxVideoSource}
                style={styles.videoInline}
                resizeMode={ResizeMode.CONTAIN}
                shouldPlay={false}
                useNativeControls
              />
            </View>
          </>
        ) : null}

        {isCleaningSource ? (
          executionTaskActions.length ? (
            <>
              <View style={[styles.actionsRow, isCompactLayout ? styles.actionsRowCompact : null]}>
                {executionTaskActions.map(renderTaskActionButton)}
              </View>
            </>
          ) : !feedbackTaskAction ? (
            <View style={styles.markWrap}>
              <Text style={styles.mutedSmall}>{workRecordReadOnly ? '这是只读工作记录，不提供执行操作。' : '当前任务暂无可用操作，请刷新任务后重试。'}</Text>
            </View>
          ) : null
        ) : (
          <View style={[styles.markWrap, isMaintenanceTask ? styles.repairDetailWrap : null]}>
            {isMaintenanceTask ? repairSection('维修内容', 'repair-detail-issue', <>
              {correction?.entry}
              {correction?.editing ? correction.description : (
                <Text style={styles.summary}>{(isInternalMaintenanceTask ? detailText : workRecordDescription || detailText) || '尚无维修说明'}</Text>
              )}
              {isInternalMaintenanceTask && workRecordDescription ? <Text style={styles.mutedSmall}>{workRecordDescription}</Text> : null}
              {task.work_record_state === 'rescheduled' && task.rescheduled_to_date ? <Text style={styles.summary}>{`延期至 ${String(task.rescheduled_to_date).slice(0, 10)}`}</Text> : null}
              {task.completion_reason ? <Text style={styles.summary}>{`原因：${task.completion_reason}`}</Text> : null}
              {correction?.editing ? correction.before : <View testID="repair-detail-before" style={styles.repairPhotoGroup}>
                {repairPhotoHeading('维修前照片', maintenanceBeforePhotoUrls.length)}
                {maintenanceBeforePhotoUrls.length ? beforePhotoThumbnails(false) : <Text style={styles.mutedSmall}>暂无维修前照片</Text>}
                {token && workerDetailFocused && canRequestAssignedWorkerContext && !workRecordReadOnly
                  && ['assigned', 'in_progress', 'repairing', 'started'].includes(maintenanceState) ? (
                  <RepairBeforeGallery key={JSON.stringify([task.id, workerUserId])} token={token} userId={workerUserId}
                    taskId={mediaAccessWorkTaskId || task.id} onSaved={(photos) => patchWorkTaskItem(task.id,
                      isInternalMaintenanceTask ? { maintenance_before_photo_urls: photos } : { photo_urls: photos })} />
                ) : null}
              </View>}
            </>, undefined, correction?.editing) : (offlineDetail || detailText ? (
              <View style={styles.detailPanel}>
                <Text style={styles.sectionTitle}>任务内容</Text>
                <Text style={styles.summary}>{offlineDetail || detailText}</Text>
              </View>
            ) : null)}
            {isDeepCleaningTask ? (
              <View style={styles.taskPhotosPanel}>
                <Text style={styles.sectionTitle}>清洁前照片</Text>
                {deepCleaningCanComplete ? <>
                  <Text style={styles.mutedSmall}>新增前图将在提交待审核时与后图一起保存；已有前图只读。</Text>
                  {!beforeDraftReady ? <Text style={styles.mutedSmall}>{beforeDraftLoadError ? '前图草稿读取失败，请重新打开任务重试；原资料未删除。' : '正在读取前图草稿…'}</Text> : null}
                  <View style={styles.compactActionRow}>
                    <Pressable testID="deep-before-camera" accessibilityRole="button" disabled={marking || !beforeDraftReady} onPress={() => { void appendDeepBeforePhotos('camera') }} style={({ pressed }) => [styles.compactActionBtn, pressed ? styles.pressed : null, marking || !beforeDraftReady ? styles.compactActionBtnDisabled : null]}>
                      <Ionicons name="camera-outline" size={moderateScale(16)} color={marking || !beforeDraftReady ? '#9CA3AF' : '#2563EB'} />
                      <Text style={[styles.compactActionText, marking || !beforeDraftReady ? styles.compactActionTextDisabled : null]}>拍照上传</Text>
                    </Pressable>
                    <Pressable testID="deep-before-library" accessibilityRole="button" disabled={marking || !beforeDraftReady} onPress={() => { void appendDeepBeforePhotos('library') }} style={({ pressed }) => [styles.compactActionBtn, pressed ? styles.pressed : null, marking || !beforeDraftReady ? styles.compactActionBtnDisabled : null]}>
                      <Ionicons name="images-outline" size={moderateScale(16)} color={marking || !beforeDraftReady ? '#9CA3AF' : '#2563EB'} />
                      <Text style={[styles.compactActionText, marking || !beforeDraftReady ? styles.compactActionTextDisabled : null]}>相册上传</Text>
                    </Pressable>
                  </View>
                  {beforePhotoDrafts.some((photo) => !photo.remote_reference) ? <AppButton testID="deep-before-retry" label="重试前图上传" disabled={marking} onPress={() => { void retryDeepBeforeUploads() }} tone="outline" /> : null}
                  <ScrollView horizontal contentContainerStyle={styles.markPhotoList}>
                    {beforePhotoDrafts.map((photo) => <View key={photo.media_id} style={styles.markPhotoCard}>
                      {photo.local_uri ? <Pressable onPress={() => openPreview('', mediaAccessWorkTaskId, photo.local_uri)}><CleaningMediaImage testID={`deep-before-draft-${photo.media_id}`} token={token} localUri={photo.local_uri} accessWorkTaskId={mediaAccessWorkTaskId} style={styles.markPhotoThumb} resizeMode="contain" /></Pressable> : <Text testID="deep-before-local-missing">{photo.remote_reference ? '本地前图不可用，上传引用仍保留' : '本地前图已丢失且未上传，请移除此草稿后重新拍摄'}</Text>}
                      <AppButton testID={`deep-before-remove-${photo.media_id}`} label="移除本次前图" disabled={marking} tone="outline" onPress={() => { void removeDeepBeforePhoto(photo.media_id) }} />
                    </View>)}
                  </ScrollView>
                </> : null}

                {beforePhotoThumbnails(true)}
              </View>
            ) : null}
            {isOfflineTask ? (
              <View style={styles.taskPhotosPanel}>
                <Text style={styles.sectionTitle}>任务照片</Text>
                <Text style={styles.mutedSmall}>
                  {taskPhotoUrls.length ? `已添加 ${taskPhotoUrls.length} 张照片，线下执行人可查看` : '可添加现场说明照片给线下执行人查看'}
                </Text>
                {!workRecordReadOnly ? <View style={styles.compactActionRow}>
                  <Pressable testID="offline-task-photo-camera" onPress={() => onAppendTaskPhotos('camera')} disabled={taskPhotoSaving} style={({ pressed }) => [styles.compactActionBtn, pressed ? styles.pressed : null, taskPhotoSaving ? styles.compactActionBtnDisabled : null]}>
                    <Ionicons name="camera-outline" size={moderateScale(16)} color={taskPhotoSaving ? '#9CA3AF' : '#2563EB'} />
                    <Text style={[styles.compactActionText, taskPhotoSaving ? styles.compactActionTextDisabled : null]}>{taskPhotoSaving ? '保存中...' : '拍照添加'}</Text>
                  </Pressable>
                  <Pressable testID="offline-task-photo-library" onPress={() => onAppendTaskPhotos('library')} disabled={taskPhotoSaving} style={({ pressed }) => [styles.compactActionBtn, pressed ? styles.pressed : null, taskPhotoSaving ? styles.compactActionBtnDisabled : null]}>
                    <Ionicons name="images-outline" size={moderateScale(16)} color={taskPhotoSaving ? '#9CA3AF' : '#2563EB'} />
                    <Text style={[styles.compactActionText, taskPhotoSaving ? styles.compactActionTextDisabled : null]}>相册添加</Text>
                  </Pressable>
                </View> : null}
                {taskPhotoUrls.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.markPhotoList}>
                    {taskPhotoUrls.map((url, index) => (
                      <View key={`${url}:${index}`} style={styles.markPhotoCard}>
                        <Pressable
                          onPress={() => openPreview(String(url), mediaAccessWorkTaskId, null, true)}
                          style={({ pressed }) => [styles.markPhotoThumbWrap, pressed ? styles.pressed : null]}
                        >
                          <CleaningMediaImage token={token} remoteReference={url} accessWorkTaskId={mediaAccessWorkTaskId} offlineWorkTaskMedia style={styles.markPhotoThumb} resizeMode="cover" />
                        </Pressable>
                        {!workRecordReadOnly ? (
                          <AppIconButton accessibilityLabel="删除任务照片" onPress={() => removeTaskPhoto(index)} disabled={taskPhotoSaving} style={styles.markPhotoRemoveBtn} visualStyle={styles.markPhotoRemoveVisual}>
                            <Ionicons name="close" size={moderateScale(14)} color="#FFFFFF" />
                          </AppIconButton>
                        ) : null}
                      </View>
                    ))}
                  </ScrollView>
                ) : null}
              </View>
            ) : null}
            {(() => {
              const photosAndStatus = <>
            {!isMaintenanceTask ? <Text style={styles.sectionTitle}>{isDeepCleaningTask ? '清洁后照片' : '任务处理'}</Text> : null}
            {isDeepCleaningTask && !deepAfterReady ? <Text style={styles.mutedSmall}>{deepAfterLoadError ? '后图草稿读取失败，请重新打开任务重试；原资料未删除。' : '正在读取后图草稿…'}</Text> : null}
            <Text style={styles.mutedSmall} numberOfLines={2}>
              {deepCleaningPendingReview
                ? '已提交完成，等待管理员审核'
                : maintenancePendingReview ? '已提交完成，等待审核'
                : workRecordReadOnly
                ? '该工作记录仅供查看，不可修改或再次提交。'
                : isDeepCleaningTask && !deepCleaningCanComplete
                  ? '当前深清任务仅供查看，请刷新确认任务状态。'
                  : isMaintenanceTask && !maintenanceCanAct
                  ? '当前维修任务暂无可操作动作，请刷新后重试。'
                  : hasPendingCompletionPhotoSave
                    ? `已有 ${pendingCompletionPhotoReferences.length} 张照片已上传，等待保存到完成记录`
                    : canAppendCompletionPhotos
                    ? (effectiveMarkPhotoUrls.length ? `已保存 ${effectiveMarkPhotoUrls.length} 张完成记录照片，可继续补充` : '任务已完成，可补充完成记录照片')
                    : !isMaintenanceTask && isAlreadyDone
                      ? (completionPhotoAppendAction?.disabled_reason
                        ? `任务已完成；${actionDisabledReasonText(completionPhotoAppendAction.disabled_reason)}`
                        : '任务已完成；当前账号没有补充完成记录照片权限。')
                  : maintenancePhotosAwaitingUpload
                    ? `已保存 ${maintenanceDisplayPhotoDrafts.length} 张本地照片，等待上传后再提交`
                    : effectiveMarkPhotoUrls.length
                      ? `已上传 ${effectiveMarkPhotoUrls.length} 张照片，可继续追加或删除`
                    : (isMaintenanceTask && showUnfinished
                      ? '未完成须填写原因；照片可选，可补充拍照留档'
                      : (requiresMarkPhotos ? '未上传照片（需要拍照/相册上传后才能提交）' : '照片可选，可直接提交，也可补充拍照留档'))}
            </Text>
            {canEditTaskHandling || canAppendCompletionPhotos ? (isMaintenanceTask ? <RepairPhotoSourceButtons cameraId="offline-task-mark-camera" libraryId="offline-task-mark-library"
                cameraDisabled={marking || !maintenanceCanAct} libraryDisabled={marking || !maintenanceCanAct}
                onCamera={() => { void onAppendPhotosForMarking('camera') }} onLibrary={() => { void onAppendPhotosForMarking('library') }} />
              : <View style={styles.compactActionRow}>
              <Pressable testID="offline-task-mark-camera" onPress={() => onAppendPhotosForMarking('camera')} disabled={marking || (isMaintenanceTask && !maintenanceCanAct)} style={({ pressed }) => [styles.compactActionBtn, pressed ? styles.pressed : null, marking || (isMaintenanceTask && !maintenanceCanAct) ? styles.compactActionBtnDisabled : null]}>
                <Ionicons name="camera-outline" size={moderateScale(16)} color={marking || (isMaintenanceTask && !maintenanceCanAct) ? '#9CA3AF' : '#2563EB'} />
                <Text style={[styles.compactActionText, marking || (isMaintenanceTask && !maintenanceCanAct) ? styles.compactActionTextDisabled : null]}>{isMaintenanceTask ? '拍照' : canAppendCompletionPhotos ? '补充拍照' : '拍照上传'}</Text>
              </Pressable>
              <Pressable testID="offline-task-mark-library" onPress={() => onAppendPhotosForMarking('library')} disabled={marking || (isMaintenanceTask && !maintenanceCanAct)} style={({ pressed }) => [styles.compactActionBtn, pressed ? styles.pressed : null, marking || (isMaintenanceTask && !maintenanceCanAct) ? styles.compactActionBtnDisabled : null]}>
                <Ionicons name="images-outline" size={moderateScale(16)} color={marking || (isMaintenanceTask && !maintenanceCanAct) ? '#9CA3AF' : '#2563EB'} />
                <Text style={[styles.compactActionText, marking || (isMaintenanceTask && !maintenanceCanAct) ? styles.compactActionTextDisabled : null]}>{isMaintenanceTask ? '相册' : canAppendCompletionPhotos ? '补充相册' : '相册上传'}</Text>
              </Pressable>
            </View>) : null}
            {maintenancePhotosAwaitingUpload && (canEditTaskHandling || canAppendCompletionPhotos) ? (
              <AppButton
                testID="maintenance-photo-retry-upload"
                label="重试照片上传"
                loading={marking}
                disabled={isDeepCleaningTask ? !deepCleaningCanComplete : isMaintenanceTask && !maintenanceCanAct}
                tone="outline"
                onPress={() => { void retryMaintenanceCompletionPhotoUploads() }}
                style={styles.maintenancePhotoRetryBtn}
              />
            ) : null}
            {hasPendingCompletionPhotoSave ? (
              <AppButton
                testID="offline-task-completion-photo-retry-save"
                label="重试保存已上传照片"
                loading={marking}
                disabled={!canAppendCompletionPhotos}
                tone="outline"
                onPress={() => { void retrySavingUploadedCompletionPhotos() }}
                style={styles.maintenancePhotoRetryBtn}
              />
            ) : null}
            {(usesPhotoDraft ? completionDisplayPhotoDrafts.length : effectiveMarkPhotoUrls.length) ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.markPhotoList}>
                {(usesPhotoDraft
                  ? completionDisplayPhotoDrafts
                  : effectiveMarkPhotoUrls.map((url, index) => ({
                      media_id: `mark-photo-${index}`,
                      local_uri: null,
                      remote_reference: url,
                      name: `mark-${index + 1}.jpg`,
                      mime_type: 'image/jpeg',
                      captured_at: '',
                      upload_state: 'remote_stored' as const,
                      error_code: null,
                    }))
                ).map((photo, index) => {
                  const unsavedOfflineDraft = (task.source_type === 'cleaning_offline_tasks' || isDeepCleaningTask)
                    && maintenanceCompletionPhotoDrafts.some((draft) => draft.media_id === photo.media_id)
                    && !normalizePhotoUrls(task.completion_photo_urls).includes(String(photo.remote_reference || ''))
                  // An uploaded object is not yet authorized by a task association. Never
                  // fall through to its private URL if this unsaved local file disappears.
                  const readableRemote = unsavedOfflineDraft ? '' : String(photo.remote_reference || '')
                  const missingLocal = unsavedOfflineDraft && (!photo.local_uri || !draftFileExists(photo.local_uri))
                  return (
                  <View key={`${photo.media_id}:${index}`} style={styles.markPhotoCard}>
                    <Pressable
                      disabled={missingLocal}
                      onPress={() => openPreview(readableRemote, mediaAccessWorkTaskId, photo.local_uri)}
                      style={({ pressed }) => [styles.markPhotoThumbWrap, pressed ? styles.pressed : null]}
                    >
                      {missingLocal ? <Text testID={isDeepCleaningTask ? "deep-cleaning-photo-local-missing" : `completion-photo-local-missing-${index}`}>{isDeepCleaningTask ? (photo.remote_reference ? '本地照片不可用，已上传照片仍保留，提交后可查看。' : '本地后图已丢失且未上传，请移除此草稿后重新拍摄。') : (photo.remote_reference ? '本地预览已丢失，照片引用仍保留，可继续提交' : '本地照片已丢失，请删除后重新拍摄')}</Text> : <CleaningMediaImage testID={`maintenance-action-photo-${index}`} token={token} localUri={photo.local_uri} remoteReference={readableRemote} accessWorkTaskId={mediaAccessWorkTaskId} style={styles.markPhotoThumb} resizeMode={isDeepCleaningTask ? "contain" : "cover"} />}
                    </Pressable>
                    {(isDeepCleaningTask ? deepCleaningCanComplete && maintenanceCompletionPhotoDrafts.some((draft) => draft.media_id === photo.media_id) : (!isAlreadyDone && !isMaintenanceTask) || (isMaintenanceTask && maintenanceCanAct && maintenanceCompletionPhotoDrafts.length) || (canAppendCompletionPhotos && !photo.remote_reference && maintenanceCompletionPhotoDrafts.some((draft) => draft.media_id === photo.media_id))) ? (
                      <AppIconButton disabled={marking} accessibilityLabel="删除标记照片" onPress={() => removeMarkPhoto(index)} style={styles.markPhotoRemoveBtn} visualStyle={styles.markPhotoRemoveVisual}>
                        <Ionicons name="close" size={moderateScale(14)} color="#FFFFFF" />
                      </AppIconButton>
                    ) : null}
                  </View>
                )})}
              </ScrollView>
            ) : null}

              </>
              const noteAndActions = <>
            {isMaintenanceTask && !showTaskHandlingControls && task.completion_note ? <View>
              <Text style={styles.label}>备注</Text>
              <Text style={styles.summary}>{task.completion_note}</Text>
            </View> : null}
            {showTaskHandlingControls ? <>
              <Text style={styles.label}>备注（可选）</Text>
              <TextInput
                value={markNote}
                onChangeText={setMarkNote}
                style={isDeepCleaningTask ? [styles.input, styles.deepCleaningNoteInput] : styles.input}
                placeholder="备注"
                placeholderTextColor="#9CA3AF"
                editable={!maintenancePendingReview}
              />

              <View testID={isMaintenanceTask ? 'repair-completion-actions' : undefined}
                style={isMaintenanceTask ? [styles.repairCompletionRow, stackRepairActions ? styles.repairCompletionColumn : null]
                  : isOfflineTask ? styles.compactCompletionRow : [styles.markRow, isCompactLayout ? styles.actionsRowCompact : null]}>
                {isDeepCleaningTask ? (
                  <AppButton testID="deep-cleaning-task-complete" label="提交待审核" onPress={() => { void onMarkDone() }} loading={marking} disabled={!deepCleaningCanComplete || !beforeDraftReady || !deepAfterReady} style={styles.maintenanceActionButton} />
                ) : isMaintenanceTask ? (
                  <AppButton
                    testID="maintenance-task-complete"
                    label="标记完成"
                    onPress={() => {
                      setShowUnfinished(false)
                      void onMarkDone()
                    }}
                    loading={marking}
                    disabled={!maintenanceCanComplete}
                    style={[styles.maintenanceActionButton, stackRepairActions ? styles.maintenanceActionButtonCompact : null]}
                  />
                ) : (
                  <Pressable
                    testID={isOfflineTask ? 'offline-task-complete' : undefined}
                    onPress={() => {
                      setShowUnfinished(false)
                      onMarkDone()
                    }}
                    disabled={marking || isAlreadyDone}
                    style={({ pressed }) => [isOfflineTask ? styles.compactPrimaryBtn : styles.markPrimary, styles.completionActionButton, !isOfflineTask && isCompactLayout ? styles.actionBtnCompact : null, pressed ? styles.pressed : null, marking || isAlreadyDone ? styles.markBtnDisabled : null]}
                  >
                    <Text style={styles.markPrimaryText}>标记完成</Text>
                  </Pressable>
                )}
                {isDeepCleaningTask ? null : isMaintenanceTask ? (
                  <AppButton
                    testID="maintenance-task-not-complete"
                    label="未完成"
                    onPress={() => setShowUnfinished(v => !v)}
                    loading={marking}
                    tone="outline"
                    disabled={!maintenanceCanUnfinished}
                    style={[styles.maintenanceActionButton, stackRepairActions ? styles.maintenanceActionButtonCompact : null]}
                  />
                ) : (
                  <Pressable
                    testID={isOfflineTask ? 'offline-task-not-complete' : undefined}
                    onPress={() => setShowUnfinished(v => !v)}
                    disabled={marking}
                    style={({ pressed }) => [isOfflineTask ? styles.compactSecondaryBtn : [styles.markBtn, { marginTop: 0 }], styles.completionActionButton, !isOfflineTask && isCompactLayout ? styles.actionBtnCompact : null, pressed ? styles.pressed : null, marking ? styles.markBtnDisabled : null]}
                  >
                    <Text style={isOfflineTask ? styles.compactSecondaryText : styles.markBtnText}>未完成</Text>
                  </Pressable>
                )}
              </View>

              {showUnfinished ? (
              <>
                <View style={styles.line} />
                <Text style={styles.label}>未完成原因（必填）</Text>
                <TextInput
                  value={deferReason}
                  onChangeText={setDeferReason}
                  style={styles.input}
                  placeholder="未完成原因"
                  placeholderTextColor="#9CA3AF"
                />
                <Pressable onPress={onMarkDefer} disabled={marking || (isMaintenanceTask && !maintenanceCanUnfinished)} style={({ pressed }) => [styles.markBtn, pressed ? styles.pressed : null, marking || (isMaintenanceTask && !maintenanceCanUnfinished) ? styles.markBtnDisabled : null]}>
                  <Text style={styles.markBtnText}>提交</Text>
                </Pressable>
              </>
              ) : null}
            </> : null}
              </>
              return isMaintenanceTask ? repairSection('任务处理', 'repair-detail-handling', correction?.editing ? <>
                {correction.after}
                {correction.note}
                {correction.footer}
              </> : <>
                <View testID="repair-detail-after" style={styles.repairPhotoGroup}>
                  {repairPhotoHeading('维修后照片', completionDisplayPhotoDrafts.length)}
                  {!completionDisplayPhotoDrafts.length ? <Text style={styles.mutedSmall}>暂无维修后照片</Text> : null}
                  {photosAndStatus}
                </View>
                {maintenanceDomain === 'external' && !showTaskHandlingControls && !task.completion_note
                  ? <Text style={styles.mutedSmall}>当前记录仅供查看</Text> : noteAndActions}
              </>, undefined, correction?.editing) : <>{photosAndStatus}{noteAndActions}</>
            })()}

          </View>
        )}
      </View>
      {canLogOwnFieldWork && token ? (
        <View style={styles.card} testID="own-field-work-actions">
          <FieldReplenishmentCard token={token} actorId={fieldWorkActorId} propertyId={fieldWorkPropertyId}
            sourceTaskId={fieldWorkScope} onOpenOriginal={workTaskId => {
              if (findWorkTaskItemByAnyId(workTaskId)) props.navigation.navigate('TaskDetail', { id: workTaskId })
              else Alert.alert('请打开原补货任务', '这条原任务不在当前任务列表中。请切回任务列表核对，已填写的资料会保留。')
            }} />
        </View>
      ) : null}
    </ScrollView>
    <Modal visible={offlineEditOpen} transparent animationType="slide" onRequestClose={() => {
      if (offlineEditBusy) return
      Keyboard.dismiss()
      setOfflineEditOpen(false)
    }}>
      <KeyboardAvoidingView
        testID="offline-edit-keyboard-avoider"
        style={styles.editModalBackdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable testID="offline-edit-dismiss-keyboard" accessible={false} style={StyleSheet.absoluteFill} onPress={Keyboard.dismiss} />
        <View style={[styles.editModalCard, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <View style={styles.editModalHeader}>
            <Text style={styles.editModalTitle}>编辑线下任务</Text>
            <Pressable onPress={() => { Keyboard.dismiss(); setOfflineEditOpen(false) }} disabled={offlineEditBusy} style={({ pressed }) => [styles.previewCloseBtn, pressed ? styles.pressed : null]}>
              <Text style={styles.editModalCloseText}>关闭</Text>
            </Pressable>
          </View>
          <ScrollView
            testID="offline-edit-scroll"
            style={styles.editModalScroll}
            contentContainerStyle={styles.editModalContent}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            onScrollBeginDrag={Keyboard.dismiss}
          >
            <Text style={styles.label}>执行日期</Text>
            <TextInput accessibilityLabel="offline-edit-date" value={offlineEditDate} onChangeText={setOfflineEditDate} editable={!offlineEditBusy} style={styles.input} placeholder="YYYY-MM-DD" placeholderTextColor="#9CA3AF" returnKeyType="done" submitBehavior="blurAndSubmit" onSubmitEditing={Keyboard.dismiss} />
            <Text style={styles.label}>任务标题</Text>
            <TextInput accessibilityLabel="offline-edit-title" value={offlineEditTitle} onChangeText={setOfflineEditTitle} editable={!offlineEditBusy} style={styles.input} placeholder="任务标题" placeholderTextColor="#9CA3AF" returnKeyType="done" submitBehavior="blurAndSubmit" onSubmitEditing={Keyboard.dismiss} />
            <Text style={styles.label}>任务内容</Text>
            <TextInput accessibilityLabel="offline-edit-content" value={offlineEditContent} onChangeText={setOfflineEditContent} editable={!offlineEditBusy} style={[styles.input, styles.editModalTextArea]} placeholder="补充说明" placeholderTextColor="#9CA3AF" multiline returnKeyType="default" submitBehavior="newline" />
            <Text style={styles.label}>房源（可选）</Text>
            <Pressable accessibilityLabel="offline-edit-property" onPress={() => setOfflineEditPropertyOpen((prev) => !prev)} disabled={offlineEditBusy} style={({ pressed }) => [styles.editModalSelect, pressed ? styles.pressed : null]}>
              <Text style={styles.editModalSelectText} numberOfLines={1}>{selectedOfflineEditProperty?.code || String(task.property?.code || offlineEditPropertyId || '').trim() || '未关联房源'}</Text>
              <Ionicons name={offlineEditPropertyOpen ? 'chevron-up' : 'chevron-down'} size={moderateScale(16)} color="#6B7280" />
            </Pressable>
            {offlineEditPropertyOpen ? (
              <View testID="offline-edit-property-options" style={styles.editModalOptionList}>
                <ScrollView style={styles.editModalOptionScroll} nestedScrollEnabled showsVerticalScrollIndicator keyboardShouldPersistTaps="handled">
                  <Pressable accessibilityLabel="offline-edit-property-none" onPress={() => { setOfflineEditPropertyId(null); setOfflineEditPropertyOpen(false) }} style={styles.editModalOptionItem}>
                    <Text style={styles.editModalOptionText}>未关联房源</Text>
                  </Pressable>
                  {offlineEditProperties.map((item) => (
                    <Pressable key={item.id} accessibilityLabel={`offline-edit-property-${item.id}`} onPress={() => { setOfflineEditPropertyId(item.id); setOfflineEditPropertyOpen(false) }} style={[styles.editModalOptionItem, item.id === offlineEditPropertyId ? styles.editModalOptionItemOn : null]}>
                      <Text style={styles.editModalOptionText}>{item.code || item.id}</Text>
                    </Pressable>
                  ))}
                  {!offlineEditProperties.length ? <Text style={styles.mutedSmall}>{offlineEditLoadingOptions ? '房源加载中...' : '暂无房源选项'}</Text> : null}
                </ScrollView>
              </View>
            ) : null}
            <Text style={styles.label}>执行人</Text>
            <Pressable accessibilityLabel="offline-edit-assignee" onPress={() => setOfflineEditAssigneeOpen((prev) => !prev)} disabled={offlineEditBusy} style={({ pressed }) => [styles.editModalSelect, pressed ? styles.pressed : null]}>
              <Text style={[styles.editModalSelectText, !selectedOfflineEditAssignee && !offlineEditAssigneeId ? styles.editModalPlaceholder : null]} numberOfLines={1}>{selectedOfflineEditAssignee ? offlineEditUserName(selectedOfflineEditAssignee) : (offlineEditAssigneeId || '未分配')}</Text>
              <Ionicons name={offlineEditAssigneeOpen ? 'chevron-up' : 'chevron-down'} size={moderateScale(16)} color="#6B7280" />
            </Pressable>
            {offlineEditAssigneeOpen ? (
              <View testID="offline-edit-assignee-options" style={styles.editModalOptionList}>
                <ScrollView style={styles.editModalOptionScroll} nestedScrollEnabled showsVerticalScrollIndicator keyboardShouldPersistTaps="handled">
                  <Pressable accessibilityLabel="offline-edit-assignee-none" onPress={() => { setOfflineEditAssigneeId(null); setOfflineEditAssigneeOpen(false) }} style={[styles.editModalOptionItem, !offlineEditAssigneeId ? styles.editModalOptionItemOn : null]}>
                    <Text style={styles.editModalOptionText}>未分配</Text>
                  </Pressable>
                  {offlineEditUsers.map((item) => (
                    <Pressable key={item.id} accessibilityLabel={`offline-edit-assignee-${item.id}`} onPress={() => { setOfflineEditAssigneeId(item.id); setOfflineEditAssigneeOpen(false) }} style={[styles.editModalOptionItem, item.id === offlineEditAssigneeId ? styles.editModalOptionItemOn : null]}>
                      <Text style={styles.editModalOptionText} numberOfLines={1}>{offlineEditUserName(item)}</Text>
                    </Pressable>
                  ))}
                  {!offlineEditUsers.length ? <Text style={styles.mutedSmall}>{offlineEditLoadingOptions ? '执行人加载中...' : '暂无可选执行人'}</Text> : null}
                </ScrollView>
              </View>
            ) : null}
            <Text style={styles.mutedSmall}>任务类型保持创建时设置。</Text>
          </ScrollView>
          <Pressable testID="offline-edit-save" onPress={() => { void saveOfflineEdit() }} disabled={offlineEditBusy} style={({ pressed }) => [styles.editModalSaveBtn, pressed ? styles.pressed : null, offlineEditBusy ? styles.actionBtnDisabled : null]}>
            <Text style={styles.editModalSaveText}>{offlineEditBusy ? '保存中...' : '保存修改'}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    <Modal visible={previewVisible} transparent animationType="fade" onRequestClose={closePreview}>
      <Pressable style={styles.previewBackdrop} onPress={closePreview}>
        <Pressable style={styles.previewCard} onPress={() => {}}>
          <View style={[styles.previewTopRow, { paddingTop: Math.max(10, insets.top) }]}>
            <Pressable onPress={closePreview} style={({ pressed }) => [styles.previewCloseBtn, pressed ? styles.pressed : null]}>
              <Text style={styles.previewCloseText}>关闭</Text>
            </Pressable>
          </View>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.previewScrollContent}
            maximumZoomScale={3}
            minimumZoomScale={1}
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            bounces={false}
            centerContent
          >
            {previewVisible ? (
              <View style={{ width: previewSize.width, height: Math.max(240, previewSize.height - insets.top - insets.bottom - 80) }}>
                <CleaningMediaPreview token={token} reference={previewUrl || ''} localUri={previewLocalUri} accessWorkTaskId={previewWorkTaskId} accessSourceIds={previewSourceIds} mediaScope={previewMediaScope} offlineWorkTaskMedia={previewOfflineWorkTaskMedia} style={{ width: '100%', height: '100%' }} />
              </View>
            ) : null}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
    </>
    )
  }

  if (isInternalMaintenanceTask && token && user?.id && canRequestWorkerCorrection) {
    return <WorkerCorrectionCard key={JSON.stringify([task.id, user.id])} token={token}
      taskId={mediaAccessWorkTaskId || task.id} userId={String(user.id)} accessWorkTaskId={mediaAccessWorkTaskId}
      renderInline={(correction) => renderDetail(task, correction)} onSaved={(record) => {
        patchWorkTaskItem(task.id, {
          summary: record.description,
          completion_note: record.note,
          maintenance_before_photo_urls: record.before_photo_urls,
          completion_photo_urls: record.after_photo_urls,
        })
        setMarkNote(record.note)
      }} />
  }
  return renderDetail(task)
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F6F7FB' },
  content: { padding: 16 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14, borderWidth: hairline(), borderColor: '#EEF0F6' },
  titleMetaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  titleMainColumn: { flex: 1, minWidth: 0 },
  titleSideColumn: { width: 96, alignItems: 'flex-end' },
  repairOverviewDateRow: { alignItems: 'center', marginTop: 6 },
  repairOverviewEditFrame: { width: 'auto', minWidth: layoutTokens.button.iconTouchSize, flexShrink: 0, paddingHorizontal: 4 },
  repairOverviewEditVisual: { width: 'auto' },
  repairOverviewEditLabel: { color: '#2563EB', fontSize: 14, fontWeight: '700' },
  titleRowCompact: { alignItems: 'flex-start' },
  title: { flex: 1, minWidth: 0, flexShrink: 1, fontSize: moderateScale(18), lineHeight: moderateScale(23), fontWeight: '900', color: '#111827' },
  statusPill: { minHeight: 26, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 13, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  statusText: { fontSize: 12, fontWeight: '900', textAlign: 'center' },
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
  tagsRow: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  tagNormal: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.normal.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.normal.border, alignItems: 'center', justifyContent: 'center' },
  tagNormalText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.normal.text },
  tagSpecial: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.special.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.special.border, alignItems: 'center', justifyContent: 'center' },
  tagSpecialText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.special.text },
  tagPending: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.pending.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.pending.border, alignItems: 'center', justifyContent: 'center' },
  tagPendingText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.pending.text },
  tagDanger: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.danger.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.danger.border, alignItems: 'center', justifyContent: 'center' },
  tagDangerText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.danger.text },
  tagSuccess: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.success.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.success.border, alignItems: 'center', justifyContent: 'center' },
  tagSuccessText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.success.text },
  tagInfo: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: TASK_TONE_COLORS.info.bg, borderWidth: hairline(), borderColor: TASK_TONE_COLORS.info.border, alignItems: 'center', justifyContent: 'center' },
  tagInfoText: { fontSize: 11, fontWeight: '900', color: TASK_TONE_COLORS.info.text },
  urgencyPill: { paddingHorizontal: 10, height: 24, borderRadius: 12, borderWidth: hairline(), alignItems: 'center', justifyContent: 'center' },
  urgencyText: { fontSize: 11, fontWeight: '900' },
  urgencyUrgent: { backgroundColor: '#FEF2F2', borderColor: '#FCA5A5' },
  urgencyUrgentText: { color: '#B91C1C' },
  urgencyHigh: { backgroundColor: '#FFF7ED', borderColor: '#FDBA74' },
  urgencyHighText: { color: '#C2410C' },
  urgencyMedium: { backgroundColor: '#EFF6FF', borderColor: '#93C5FD' },
  urgencyMediumText: { color: '#1D4ED8' },
  urgencyLow: { backgroundColor: '#F3F4F6', borderColor: '#D1D5DB' },
  urgencyLowText: { color: '#4B5563' },
  tagGray: { paddingHorizontal: 10, height: 24, borderRadius: 12, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  tagGrayText: { fontSize: 11, fontWeight: '800', color: '#6B7280' },
  row: { marginTop: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  inlineTonePill: { minHeight: 28, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 14, borderWidth: hairline(), alignItems: 'center', justifyContent: 'center' },
  inlineTonePillText: { fontSize: moderateScale(13), fontWeight: '800' },
  rowText: { flex: 1, minWidth: 0, flexShrink: 1, color: '#6B7280', fontSize: moderateScale(13), fontWeight: '600', lineHeight: moderateScale(19) },
  actionsRow: { marginTop: 14, flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  actionsRowCompact: { flexDirection: 'column' },
  actionBtn: { flex: 1, flexGrow: 1, flexShrink: 1, minWidth: 128, minHeight: 44, borderRadius: 10, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 0 },
  actionBtnCompact: { width: '100%', flexBasis: '100%', flexGrow: 0 },
  actionBtnEqualWidth: { flex: 1, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  actionBtnFullWidth: { flex: 0, flexGrow: 0, flexBasis: '100%', width: '100%' },
  actionBtnDisabled: { backgroundColor: '#E5E7EB' },
  actionText: { flexShrink: 1, fontWeight: '900', color: '#FFFFFF', fontSize: 13, lineHeight: 17, textAlign: 'center' },
  actionReasonText: { marginTop: 2, color: '#6B7280', fontSize: 11, lineHeight: 14, textAlign: 'center' },
  editOfflineBtn: { alignSelf: 'flex-end', marginTop: 8, minHeight: 44, borderRadius: 9, backgroundColor: '#F5F8FF', borderWidth: hairline(), borderColor: '#BFDBFE', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 16, paddingVertical: 0 },
  editOfflineBtnDisabled: { backgroundColor: '#F3F4F6', borderColor: '#E5E7EB' },
  editOfflineText: { fontWeight: '900', color: '#2563EB', fontSize: 12 },
  editOfflineTextDisabled: { color: '#9CA3AF' },
  dangerBtn: { marginTop: 10, minHeight: 44, borderRadius: 12, backgroundColor: '#FEF2F2', borderWidth: hairline(), borderColor: '#FCA5A5', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 0 },
  dangerText: { fontWeight: '900', color: '#B91C1C', fontSize: 13 },
  line: { marginTop: 14, height: hairline(), backgroundColor: '#EEF0F6' },
  sectionTitle: { marginTop: 14, fontSize: 13, fontWeight: '900', color: '#111827' },
  summary: { marginTop: 8, color: '#374151', fontWeight: '700', lineHeight: 18 },
  linkInlineRow: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 },
  linkInlineText: { flexShrink: 1, minWidth: 0, color: '#2563EB', fontSize: moderateScale(14), fontWeight: '800' },
  photoWrap: { width: '100%', height: moderateScale(220), marginTop: 10, borderRadius: 12, overflow: 'hidden', borderWidth: hairline(), borderColor: '#EEF0F6', backgroundColor: '#0B0F17' },
  photo: { width: '100%', height: '100%', backgroundColor: '#0B0F17' },
  metaText: { marginTop: 12, color: '#9CA3AF', fontWeight: '700', fontSize: 12 },
  pressed: { opacity: 0.92 },
  muted: { padding: 16, color: '#6B7280', fontWeight: '700' },
  mutedSmall: { marginTop: 8, color: '#6B7280', fontWeight: '700', fontSize: 12 },
  markWrap: { marginTop: 14 },
  repairDetailWrap: { gap: 12, marginTop: 12 },
  repairVisitSummary: { marginTop: 4, paddingBottom: 12 },
  detailPanel: { marginBottom: 4 },
  taskPhotosPanel: { marginTop: 4, marginBottom: 4 },
  label: { marginTop: 14, marginBottom: 8, color: '#111827', fontWeight: '900' },
  input: { height: 44, borderRadius: 12, borderWidth: hairline(), borderColor: '#D1D5DB', paddingHorizontal: 12, fontWeight: '700', color: '#111827' },
  deepCleaningNoteInput: { textAlignVertical: 'center', paddingVertical: 0 },
  markRow: { marginTop: 14, flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  markBtn: { marginTop: 12, minHeight: 44, borderRadius: 12, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 0 },
  markUploadRow: { marginTop: 12, flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  markUploadBtn: { flex: 1, marginTop: 0 },
  compactActionRow: { marginTop: 10, flexDirection: 'row', gap: 8 },
  compactActionBtn: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: hairline(), borderColor: '#BFDBFE', backgroundColor: '#F5F8FF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 0 },
  compactActionBtnDisabled: { borderColor: '#E5E7EB', backgroundColor: '#F3F4F6' },
  compactActionText: { color: '#2563EB', fontSize: 12, fontWeight: '900' },
  compactActionTextDisabled: { color: '#9CA3AF' },
  compactCompletionRow: { marginTop: 14, flexDirection: 'row', gap: layoutTokens.button.rowGap },
  compactPrimaryBtn: { flex: 1, minHeight: 44, borderRadius: 10, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 0 },
  compactSecondaryBtn: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: hairline(), borderColor: '#D1D5DB', backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 0 },
  compactSecondaryText: { color: '#4B5563', fontSize: 13, fontWeight: '900' },
  markPhotoList: { gap: 10, paddingTop: 12, paddingBottom: 4 },
  markPhotoCard: { width: 96, position: 'relative' },
  markPhotoThumbWrap: { borderRadius: 14, overflow: 'hidden', borderWidth: hairline(), borderColor: '#E5E7EB', backgroundColor: '#F3F4F6' },
  markPhotoThumb: { width: '100%', height: 96 },
  photoCaption: { marginTop: 6, color: '#4B5563', fontSize: 11, lineHeight: 15, fontWeight: '700' },
  markPhotoRemoveBtn: { position: 'absolute', top: 4, right: 4 },
  markPhotoRemoveVisual: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(17,24,39,0.84)' },
  maintenancePhotoRetryBtn: { alignSelf: 'flex-start', marginTop: 10, borderColor: '#BFDBFE', backgroundColor: '#F5F8FF' },
  markBtnText: { flexShrink: 1, fontWeight: '900', color: '#FFFFFF', fontSize: 13, lineHeight: 17, textAlign: 'center' },
  markPrimary: { flex: 1, flexShrink: 1, minWidth: 128, minHeight: 44, borderRadius: 12, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 0 },
  markPrimaryText: { flexShrink: 1, color: '#FFFFFF', fontWeight: '900', fontSize: 13, lineHeight: 17, textAlign: 'center' },
  completionActionButton: { flex: 1, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  maintenanceActionButton: { flex: 1, flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  repairPhotoGroup: { gap: 8 },
  repairPhotoHeading: { fontSize: layoutTokens.font.md, fontWeight: '800', color: '#111827' },
  repairCompletionRow: { marginTop: 14, flexDirection: 'row', alignItems: 'stretch', gap: layoutTokens.button.rowGap },
  repairCompletionColumn: { flexDirection: 'column' },
  maintenanceActionButtonCompact: { flex: 0, flexGrow: 0, flexShrink: 0, flexBasis: 'auto', width: '100%' },
  markBtnDisabled: { backgroundColor: '#E5E7EB' },
  editModalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.45)' },
  editModalCard: { width: '100%', maxHeight: '92%', flexShrink: 1, borderTopLeftRadius: 22, borderTopRightRadius: 22, backgroundColor: '#FFFFFF', paddingHorizontal: 16, paddingTop: 14 },
  editModalHeader: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  editModalTitle: { flex: 1, color: '#111827', fontSize: moderateScale(18), fontWeight: '900' },
  editModalCloseText: { color: '#374151', fontWeight: '900' },
  editModalScroll: { flexGrow: 0, flexShrink: 1 },
  editModalContent: { paddingBottom: 12 },
  editModalTextArea: { minHeight: 88, paddingTop: 10, textAlignVertical: 'top' },
  editModalSelect: { minHeight: 44, borderRadius: 12, borderWidth: hairline(), borderColor: '#D1D5DB', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  editModalSelectText: { flex: 1, minWidth: 0, color: '#111827', fontWeight: '800' },
  editModalPlaceholder: { color: '#9CA3AF' },
  editModalOptionList: { height: 190, marginTop: 4, borderRadius: 12, overflow: 'hidden', borderWidth: hairline(), borderColor: '#E5E7EB', backgroundColor: '#FFFFFF' },
  editModalOptionScroll: { flex: 1 },
  editModalOptionItem: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderBottomWidth: hairline(), borderBottomColor: '#F3F4F6' },
  editModalOptionItemOn: { backgroundColor: '#EFF6FF' },
  editModalOptionText: { color: '#111827', fontWeight: '900' },
  editModalSaveBtn: { minHeight: 44, marginTop: 8, borderRadius: 12, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center' },
  editModalSaveText: { color: '#FFFFFF', fontWeight: '900', fontSize: 14 },
  restockWrap: { marginTop: 10, gap: 12 },
  restockItem: { padding: 12, borderRadius: 14, backgroundColor: '#F9FAFB', borderWidth: hairline(), borderColor: '#EEF0F6' },
  restockTitle: { color: '#111827', fontWeight: '900' },
  restockNote: { marginTop: 6, color: '#6B7280', fontWeight: '700' },
  videoCard: { width: '100%', height: moderateScale(220), marginTop: 10, borderRadius: 12, overflow: 'hidden', backgroundColor: '#0B0F17' },
  videoInline: { width: '100%', height: '100%', backgroundColor: '#0B0F17' },
  previewBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.86)', padding: 12, justifyContent: 'center' },
  previewCard: { flex: 1, borderRadius: 16, overflow: 'hidden', backgroundColor: '#000000' },
  previewTopRow: { minHeight: 48, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'flex-end', paddingHorizontal: 10 },
  previewCloseBtn: { minHeight: 44, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  previewCloseText: { color: '#FFFFFF', fontWeight: '900' },
  previewScrollContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
})
