import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getMediaCaptureUserId } from './mediaCaptureIdentity'
import { listInspectionPanelDraftRecoverySnapshots } from './inspectionPanelDraftRecovery'

export type AppRestartBlockerKind = 'unsaved' | 'uploading' | 'submitting' | 'storage_error' | 'state_changing'

export type AppRestartDestination =
  | { screen: 'tasks' }
  | { screen: 'settlement' }
  | { screen: 'inspection'; ownerId: string; taskId: string }

export type AppRestartBlocker = {
  kind: AppRestartBlockerKind
  message: string
  destination?: AppRestartDestination
}

export type AppRestartSafetyResult = {
  safe: boolean
  generation: number
  blockers: AppRestartBlocker[]
}

const runtimeBlockers = new Map<string | symbol, AppRestartBlocker>()
const listeners = new Set<() => void>()
let generation = 0
let reservation: symbol | null = null

const QUEUE_KEYS = new Set([
  'mzstay.inspection_media_queue.v1',
  'mzstay.inspection_panel_submit_queue.v1',
  'mzstay.key_upload_queue.v2',
  'mzstay.day_end_handover_queue.v2',
  'mzstay.cleaning_consumables_submit_queue.v1',
  'mzstay.cleaning_consumables_submit_queue.v2',
])

const DRAFT_SECTIONS = [
  ['mzstay.inspection_panel_draft.v2:', '检查与补充', 'tasks'],
  ['mzstay.inspection_panel_feedback_draft.v1:', '检查问题反馈', 'tasks'],
  ['mzstay.inspection_post_submit_issue_draft.v1:', '检查后补充问题', 'tasks'],
  ['mzstay.cleaning_consumables_draft.v1:', '补品填报', 'tasks'],
  ['mzstay.cleaning_consumables_draft.v2:', '补品填报', 'tasks'],
  ['mzstay.maintenance_completion_photo_draft.v1:', '维修完工照片', 'tasks'],
  ['mzstay.work_task_completion_photo_pending.v1:', '任务完工照片', 'tasks'],
  ['personnel-claim-draft:v1:', '费用结算', 'settlement'],
  ['feedback_form_draft_v2_', '问题反馈', 'tasks'],
  ['worker-deep-clean-intake.v1', '新增工作', 'tasks'],
  ['worker-intake-issue-supplement.v1:', '维修或深度清洁补充', 'tasks'],
] as const

const OWNER_PREFIX = 'mzstay.media_owner.v1:'
const INSPECTION_DRAFT_PREFIX = DRAFT_SECTIONS[0][0]
const INSPECTION_METADATA = new Set([
  'captured_by_user_id', 'task_id', 'updated_at', 'property_code',
  'room_photo_requirement', 'restock', 'restock_confirmed_sufficient', 'room_photos', 'cleaning_issue',
])
const ROOM_AREAS = new Set(['living', 'sofa', 'bedroom', 'kitchen', 'bathroom', 'balcony'])

function storageScope(key: string) {
  if (!key.startsWith(OWNER_PREFIX)) return { key, ownerEncoded: null }
  const tail = key.slice(OWNER_PREFIX.length)
  const separator = tail.indexOf(':')
  return separator > 0
    ? { key: tail.slice(separator + 1), ownerEncoded: tail.slice(0, separator) }
    : { key, ownerEncoded: null }
}

function draftSection(key: string) {
  return DRAFT_SECTIONS.find(([prefix]) => prefix.endsWith(':') || prefix.endsWith('_')
    ? key.startsWith(prefix) : key === prefix)
}

export function beginAppRestartStorageMutation(rawKey: string) {
  const { key } = storageScope(rawKey)
  if (!QUEUE_KEYS.has(key) && !draftSection(key)) return () => undefined
  return beginAppRestartUnsafeOperation('local-draft-storage', { kind: 'state_changing', message: '正在写入本地草稿或上传队列' })
}

function emit() {
  generation += 1
  for (const listener of listeners) {
    try {
      listener()
    } catch {}
  }
}

function cleanText(value: unknown) {
  return String(value || '').trim()
}

function addBlocker(target: AppRestartBlocker[], blocker: AppRestartBlocker) {
  if (!target.some((item) => sameBlocker(item, blocker))) target.push(blocker)
}

function parseStoredValue(raw: string | null) {
  if (raw === null) return null
  return JSON.parse(raw)
}

function hasArrayItem(value: unknown, predicate: (item: any) => boolean) {
  return Array.isArray(value) && value.some(predicate)
}

function queueBlocker(key: string, value: any): AppRestartBlocker | null {
  if (key === 'mzstay.inspection_media_queue.v1') {
    return hasArrayItem(value, (item) => item && item.upload_status !== 'expired_local_cleaned' && item.business_saved !== true)
      ? { kind: 'uploading', message: '有照片或视频尚未上传并保存完成' }
      : null
  }
  if (key === 'mzstay.inspection_panel_submit_queue.v1') {
    return hasArrayItem(value, (item) => cleanText(item?.status) !== 'synced')
      ? { kind: 'submitting', message: '有检查记录仍在提交队列中' }
      : null
  }
  if (key === 'mzstay.key_upload_queue.v2') {
    return hasArrayItem(value, (item) => cleanText(item?.status) !== 'synced')
      ? { kind: 'uploading', message: '有钥匙照片仍在上传或等待保存' }
      : null
  }
  if (key === 'mzstay.cleaning_consumables_submit_queue.v1') {
    return Array.isArray(value) && value.length
      ? { kind: 'submitting', message: '有补品记录仍在提交队列中' }
      : null
  }
  if (key === 'mzstay.cleaning_consumables_submit_queue.v2') {
    return hasArrayItem(value, (item) => cleanText(item?.status) !== 'synced')
      ? { kind: 'submitting', message: '有补品记录仍在提交队列中' }
      : null
  }
  if (key === 'mzstay.day_end_handover_queue.v2') {
    const entries = value && typeof value === 'object' ? Object.values(value) : []
    return entries.some((item: any) => {
      if (!item || typeof item !== 'object') return false
      if (item.pending_submit === true || cleanText(item.status) === 'syncing') return true
      const groups = ['key_items', 'warehouse_key_items', 'return_wash_items', 'reject_items', 'consumable_items']
      return groups.some((name) => hasArrayItem(item[name], (entry) => {
        const status = cleanText(entry?.status || entry?.upload_status)
        return status !== 'synced' && status !== 'uploaded' && status !== 'succeeded'
      }))
    })
      ? { kind: 'submitting', message: '有日结照片或记录尚未提交完成' }
      : null
  }
  return null
}

function sameBlocker(item: AppRestartBlocker | undefined, other: AppRestartBlocker) {
  return item?.kind === other.kind && item.message === other.message
    && JSON.stringify(item.destination) === JSON.stringify(other.destination)
}

function isEmptyArray(value: unknown) {
  return Array.isArray(value) && value.length === 0
}

function isEmptyInspectionEnvelope(value: any, taskId: string): boolean {
  // InspectionPanel writes this exact normalized envelope after opening even
  // when no work was entered. Unknown fields/shapes and any proof, restock or
  // confirmation remain protected. Do not remove the envelope from storage.
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  if (Object.keys(value).some(key => !INSPECTION_METADATA.has(key))) return false
  if ((value.captured_by_user_id != null && typeof value.captured_by_user_id !== 'string')
    || (value.property_code != null && typeof value.property_code !== 'string')
    || typeof value.task_id !== 'string' || !taskId || value.task_id !== taskId
    || typeof value.updated_at !== 'string' || !value.updated_at.trim()
    || typeof value.room_photo_requirement !== 'string'
    // The guest-arrival checkbox is an unsaved decision even without photos.
    || !['required', 'password_only'].includes(value.room_photo_requirement)
    || value.restock_confirmed_sufficient !== false
    || !isEmptyArray(value.restock) || !isEmptyArray(value.cleaning_issue)) return false
  const photos = value.room_photos
  return !!photos && typeof photos === 'object' && !Array.isArray(photos)
    && Object.keys(photos).length === ROOM_AREAS.size
    && Object.keys(photos).every(key => ROOM_AREAS.has(key) && isEmptyArray(photos[key]))
}

function hasMeaningfulDraft(key: string, value: any) {
  if (value === null || value === undefined) return false
  if (Array.isArray(value)) return value.length > 0
  if (typeof value !== 'object') return cleanText(value).length > 0
  if (key.startsWith(INSPECTION_DRAFT_PREFIX) && isEmptyInspectionEnvelope(value, key.slice(INSPECTION_DRAFT_PREFIX.length))) return false
  const isPhotoIndex = key.startsWith('mzstay.maintenance_completion_photo_draft.v1:')
    || key.startsWith('mzstay.work_task_completion_photo_pending.v1:')
  if (isPhotoIndex && Object.keys(value).every(field => ['task_id', 'work_task_id', 'owner_id', 'updated_at', 'photos', 'photo_references'].includes(field))) {
    if (isEmptyArray(value.photos) && !('photo_references' in value)) return false
    if (isEmptyArray(value.photo_references) && !('photos' in value)) return false
  }
  return Object.keys(value).length > 0
}

function draftBlocker(key: string, ownerEncoded: string | null, value: any, ownerId: string): AppRestartBlocker {
  const section = draftSection(key)
  const own = !!ownerId && encodeURIComponent(ownerId) === ownerEncoded
  // Never show unverified account IDs, task IDs, text, paths or another
  // owner's property. Only owner-bound inspection drafts get exact routing.
  if (ownerEncoded && !own) return { kind: 'unsaved', message: '本机有其他账号的未完成草稿，请使用原账号处理' }
  if (own && key.startsWith(INSPECTION_DRAFT_PREFIX)
    && value?.captured_by_user_id === ownerId
    && typeof value.task_id === 'string' && /^[A-Za-z0-9:_-]{1,160}$/.test(value.task_id)
    && key === INSPECTION_DRAFT_PREFIX + value.task_id) {
    const room = typeof value.property_code === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(value.property_code) ? value.property_code : ''
    return {
      kind: 'unsaved',
      message: room ? `检查与补充 · 房号 ${room}：有未提交草稿` : '检查与补充：有未提交草稿',
      destination: { screen: 'inspection', ownerId, taskId: value.task_id },
    }
  }
  const destination = ownerId && section ? { screen: section[2] } as const : undefined
  const workerRoom = own && value?.ownerId === ownerId && key === 'worker-deep-clean-intake.v1'
    && typeof value.property?.code === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(value.property.code) ? value.property.code : ''
  return { kind: 'unsaved', message: section ? `${section[1]}${workerRoom ? ` · 房号 ${workerRoom}` : ''}：有未完成的本地草稿` : '有尚未恢复或提交的检查照片草稿', destination }
}

function runtimeSnapshot() {
  return Array.from(runtimeBlockers.values())
}

async function scanPersistentBlockers(ownerId: string) {
  const blockers: AppRestartBlocker[] = []
  const getAllKeys = (AsyncStorage as any).getAllKeys
  if (typeof getAllKeys !== 'function') throw new Error('APP_RESTART_STORAGE_ENUMERATION_UNAVAILABLE')
  const keys = await getAllKeys()
  if (!Array.isArray(keys)) throw new Error('APP_RESTART_STORAGE_ENUMERATION_INVALID')
  for (const key0 of keys) {
    const rawKey = cleanText(key0)
    const { key, ownerEncoded } = storageScope(rawKey)
    const isQueue = QUEUE_KEYS.has(key)
    if (!isQueue && !draftSection(key)) continue
    const value = parseStoredValue(await AsyncStorage.getItem(rawKey))
    if (isQueue) {
      if (value !== null && (key === 'mzstay.day_end_handover_queue.v2'
        ? typeof value !== 'object' || Array.isArray(value)
        : !Array.isArray(value))) throw new Error('APP_RESTART_QUEUE_SHAPE_INVALID')
      const blocker = queueBlocker(key, value)
      if (blocker) {
        if (ownerEncoded && encodeURIComponent(ownerId) !== ownerEncoded) {
          addBlocker(blockers, { kind: blocker.kind, message: '本机有其他账号未完成的上传或提交，请使用原账号处理' })
        } else {
          addBlocker(blockers, ownerId ? { ...blocker, destination: { screen: 'tasks' } } : blocker)
        }
      }
    } else if (hasMeaningfulDraft(key, value)) {
      addBlocker(blockers, draftBlocker(key, ownerEncoded, value, ownerId))
    }
  }
  for (const snapshot of await listInspectionPanelDraftRecoverySnapshots()) {
    const { key, ownerEncoded } = storageScope(snapshot.task_id)
    const namespacedKey = INSPECTION_DRAFT_PREFIX + key
    if (!isEmptyInspectionEnvelope(snapshot.draft, key)) {
      addBlocker(blockers, draftBlocker(namespacedKey, ownerEncoded, snapshot.draft, ownerId))
    }
  }
  return blockers
}

export function subscribeAppRestartSafety(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyAppRestartSafetyStateChanged() {
  emit()
}

export function setAppRestartBlocker(id: string | symbol, blocker: AppRestartBlocker | null) {
  const key = typeof id === 'symbol' ? id : cleanText(id)
  if (!key) return
  const previous = runtimeBlockers.get(key)
  if (!blocker) {
    if (runtimeBlockers.delete(key)) emit()
    return
  }
  if (sameBlocker(previous, blocker)) return
  runtimeBlockers.set(key, blocker)
  emit()
}

export function useAppRestartBlocker(id: string, active: boolean, blocker: AppRestartBlocker) {
  const instance = useRef(Symbol(id)).current
  const blockerRef = useRef(blocker)
  blockerRef.current = blocker
  const destination = JSON.stringify(blocker.destination)
  useLayoutEffect(() => {
    if (!active) return
    setAppRestartBlocker(instance, blockerRef.current)
    return () => setAppRestartBlocker(instance, null)
  }, [active, instance, blocker.kind, blocker.message, destination])
}

function navigationIsFocused(navigation: any) {
  try {
    return typeof navigation?.isFocused === 'function' ? navigation.isFocused() !== false : true
  } catch {
    return true
  }
}

export function useAppRestartScreenFocus(navigation: any) {
  const [focused, setFocused] = useState(() => navigationIsFocused(navigation))
  useEffect(() => {
    setFocused(navigationIsFocused(navigation))
    const unsubscribeFocus = navigation?.addListener?.('focus', () => setFocused(true))
    const unsubscribeBlur = navigation?.addListener?.('blur', () => setFocused(false))
    return () => {
      if (typeof unsubscribeFocus === 'function') unsubscribeFocus()
      if (typeof unsubscribeBlur === 'function') unsubscribeBlur()
    }
  }, [navigation])
  return focused
}

export function beginAppRestartUnsafeOperation(id: string, blocker: AppRestartBlocker) {
  const key = `${cleanText(id) || 'operation'}:${Date.now()}:${Math.random().toString(36).slice(2, 9)}`
  let active = true
  setAppRestartBlocker(key, blocker)
  return () => {
    if (!active) return
    active = false
    setAppRestartBlocker(key, null)
  }
}

export async function checkAppRestartSafety(): Promise<AppRestartSafetyResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = generation
    const ownerId = getMediaCaptureUserId()
    const blockers = runtimeSnapshot()
    try {
      for (const blocker of await scanPersistentBlockers(ownerId)) addBlocker(blockers, blocker)
    } catch {
      addBlocker(blockers, { kind: 'storage_error', message: '无法核对本地草稿和上传队列，请稍后重试' })
    }
    if (before === generation && ownerId === getMediaCaptureUserId()) {
      return { safe: blockers.length === 0, generation: before, blockers }
    }
  }
  return {
    safe: false,
    generation,
    blockers: [{ kind: 'state_changing', message: '表单或上传状态正在变化，请等待片刻后重试' }],
  }
}

export function reserveAppRestart(expectedGeneration: number) {
  if (reservation || expectedGeneration !== generation || runtimeBlockers.size > 0) return null
  const token = Symbol('app-restart')
  reservation = token
  return token
}

export function releaseAppRestartReservation(token: symbol | null) {
  if (token && reservation === token) reservation = null
}

export function __resetAppRestartSafetyForTests() {
  runtimeBlockers.clear()
  reservation = null
  generation = 0
  listeners.clear()
}
