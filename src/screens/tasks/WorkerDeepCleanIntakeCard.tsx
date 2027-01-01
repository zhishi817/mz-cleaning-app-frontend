import React, { useEffect, useRef, useState } from 'react'
import { Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import AppButton from '../../components/ui/AppButton'
import AppIconButton from '../../components/ui/AppIconButton'
import RepairPhotoSourceButtons from './RepairPhotoSourceButtons'
import { validCameraCaptureWindow, type CameraCaptureWindow } from '../../lib/workerCorrectionDraft'
import WorkerIntakeFormHeader from './WorkerIntakeFormHeader'
import WorkerIntakeIssueSupplement, { type WorkerIntakeIssueSupplementHandle } from './WorkerIntakeIssueSupplement'
import CleaningMediaImage from '../../components/CleaningMediaImage'
import { ApiError, loadWorkerIntakeRoomIssues, searchWorkerIntakeRooms, submitWorkerDeepCleanIntake, uploadWorkerIntakePhoto, type WorkerDeepCleanIntakeProperty, type WorkerIntakeIssue, type WorkerIntakeCategory, type WorkerDeepCleanIntakeItem } from '../../lib/api'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from '../../lib/mediaCaptureIdentity'
import { useAppRestartBlocker } from '../../lib/appRestartSafety'
import { deleteDraftMedia, draftMimeTypeFrom, persistDraftMedia } from '../../lib/localMediaDrafts'

type Props = { token: string; ownerId: string; onSubmitted: () => void }
type Side = 'before' | 'after'
type Room = Pick<WorkerDeepCleanIntakeProperty, 'id' | 'code'>
type Photo = { id: string; localUri: string; name: string; mimeType: string; reference?: string; origin?: 'gallery' | 'camera'; cameraWindow?: CameraCaptureWindow }
type Original = { taskId: string; title: string; area: string; date: string | null }
type Item = { id: string; category: WorkerIntakeCategory | null; original?: Original; area: string; description: string; note: string; before: Photo[]; after: Photo[] }
type IntakeDraft = { ownerId: string; property: { id: string; code: string }; visitId: string; items: Item[]; locked: boolean }
const draftKey = 'worker-deep-clean-intake.v1'
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const itemLimit = 6
const photoLimit = 6
function validOriginalId(category: WorkerIntakeCategory | null | undefined, taskId: string) {
  if (category === 'deep_cleaning') return /^property_deep_cleaning:[a-zA-Z0-9_-]{1,150}$/.test(taskId)
  if (category === 'maintenance') return /^property_maintenance:[a-zA-Z0-9_-]{1,150}$/.test(taskId)
  return false
}
const terminal = new Set(['closed', 'completed', 'approved', 'done', 'fixed', 'resolved', 'cancelled', 'canceled', 'archived', 'rejected'])
function canSupplement(issue: WorkerIntakeIssue) {
  return issue.action === 'supplement' && !!issue.category && validOriginalId(issue.category, issue.id)
    && ['pending_assignment', 'assigned', 'in_progress', 'pending_review'].includes(String(issue.status).trim().toLowerCase())
}
function statusLabel(value: string) {
  const status = String(value).trim().toLowerCase()
  if (status === 'pending_review') return '待审核'
  if (status === 'pending_assignment') return '待分配'
  if (status === 'assigned') return '未完成'
  if (status === 'in_progress') return '进行中'
  if (['closed', 'completed', 'approved', 'done', 'fixed', 'resolved'].includes(status)) return '已完成'
  if (['cancelled', 'canceled'].includes(status)) return '已取消'
  if (status === 'rejected') return '已退回'
  return '待处理'
}

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (segment) => {
    const nibble = Math.floor(Math.random() * 16)
    return (segment === 'x' ? nibble : (nibble & 3) | 8).toString(16)
  })
}
const blank = (): Item => ({ id: uuid(), category: null, area: '', description: '', note: '', before: [], after: [] })
const dirtyItem = (item: Item) => !!(item.original || item.category || item.area || item.description || item.note || item.before.length || item.after.length)
const validItem = (item: Item) => !!(item.after.length && (item.original ? validOriginalId(item.category, item.original.taskId) && (item.category !== 'maintenance' || !item.before.length) : item.category && item.area.trim() && item.description.trim() && item.before.length))
const sides = ['before', 'after'] as const
const categories = ['maintenance', 'deep_cleaning'] as const
const categoryLabel = (value: WorkerIntakeCategory | null | undefined) => value === 'maintenance' ? '维修' : '深度清洁'

function safeDraft(value: unknown, ownerId: string): value is IntakeDraft {
  const data = value as IntakeDraft | null
  const text = (part: unknown, maximum: number) => typeof part === 'string' && part.length <= maximum
  if (!data || data.ownerId !== ownerId || typeof data.locked !== 'boolean' || !idPattern.test(data.visitId)
    || !data.property?.id || !text(data.property.id, 240) || !text(data.property.code, 240)
    || !Array.isArray(data.items) || data.items.length < 1 || data.items.length > itemLimit) return false
  return data.items.every((item) => item && (item.category === null || item.category === undefined || categories.includes(item.category))
    && (!item.original || (validOriginalId(item.category, item.original.taskId) && (item.category !== 'maintenance' || (Array.isArray(item.before) && !item.before.length)) && text(item.original.title, 120)
      && text(item.original.area, 120) && (item.original.date === null || /^\d{4}-\d{2}-\d{2}$/.test(item.original.date))))
    && idPattern.test(item.id) && text(item.area, 120)
    && text(item.description, 2500) && text(item.note, 2500) && sides.every((side) =>
      Array.isArray(item[side]) && item[side].length <= photoLimit && item[side].every((photo) => photo
        && idPattern.test(photo.id) && /^file:\/\/[^?#]*\/mzstay-worker-deep-intake\/(before|after)-[^/?#]+$/.test(photo.localUri)
        && photo.localUri.includes(`/mzstay-worker-deep-intake/${side}-`)
        && text(photo.name, 255) && text(photo.mimeType, 100)
        && (photo.origin === 'camera' ? !item.original && validCameraCaptureWindow(photo.cameraWindow)
          : (photo.origin === undefined || photo.origin === 'gallery') && photo.cameraWindow === undefined)
        && (photo.reference === undefined || text(photo.reference, 2400)))))
}

export default function WorkerDeepCleanIntakeCard({ token, ownerId, onSubmitted }: Props) {
  const insets = useSafeAreaInsets()
  const android = Platform.OS === 'android'
  // The Android Modal window already uses adjustResize. A second height
  // adjustment based on keyboard events can resize the already resized window.
  const Backdrop = android ? View : KeyboardAvoidingView
  const avoidanceProps = android ? {} : { behavior: Platform.OS === 'ios' ? 'padding' as const : 'height' as const }
  const generation = useRef(0)
  const inFlight = useRef(false)
  const localFiles = useRef(new Set<string>())
  const payloadLocked = useRef(false)
  const storageTail = useRef<Promise<unknown>>(Promise.resolve())
  const storageTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [hydrated, setHydrated] = useState(false)
  const [visible, setVisible] = useState(false)
  const [visitId, setVisitId] = useState(uuid)
  const [query, setQuery] = useState('')
  const searchSequence = useRef(0)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [searchState, setSearchState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [lookupIssue, setLookupIssue] = useState<WorkerIntakeIssue | null>(null)
  const [reviewExpanded, setReviewExpanded] = useState(false)
  const [closedExpanded, setClosedExpanded] = useState(false)
  const [supplementReceipt, setSupplementReceipt] = useState('')
  const issueForm = useRef<WorkerIntakeIssueSupplementHandle>(null)
  const [options, setOptions] = useState<Room[]>([])
  const lookupSequence = useRef(0)
  const [roomState, setRoomState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [property, setProperty] = useState<WorkerDeepCleanIntakeProperty | null>(null)
  const [items, setItems] = useState<Item[]>(() => [blank()])
  const [busy, setBusy] = useState(false)
  const [locked, setLocked] = useState(false)
  const [confirmedNew, setConfirmedNew] = useState(false)
  const [newWorkView, setNewWorkView] = useState(false)
  const [message, setMessage] = useState('')
  const [receipt, setReceipt] = useState<number | null>(null)

  useEffect(() => {
    const gen = ++generation.current
    inFlight.current = false
    setBusy(false)
    setHydrated(false)
    searchSequence.current += 1
    lookupSequence.current += 1
    setRoomState('idle')
    if (searchTimer.current) clearTimeout(searchTimer.current)
    setSearchState('idle')
    setQuery('')
    setOptions([])
    setProperty(null)
    setItems([blank()])
    setVisitId(uuid())
    setLocked(false)
    setConfirmedNew(false)
    setNewWorkView(false)
    setLookupIssue(null)
    setReviewExpanded(false)
    setClosedExpanded(false)
    setSupplementReceipt('')
    setReceipt(null)
    payloadLocked.current = false
    localFiles.current.clear()
    void getOwnedMediaJson<unknown>(draftKey).then((draft) => {
      if (generation.current !== gen) return
      assertMediaCaptureSession(token, ownerId)
      if (safeDraft(draft, ownerId)) {
        setProperty({ ...draft.property, assigned_tasks: [] })
        setQuery(draft.property.code)
        setVisitId(draft.visitId)
        setItems(draft.items.map((item) => ({ ...item, category: item.category === undefined ? 'deep_cleaning' : item.category })))
        setLocked(draft.locked)
        setConfirmedNew(draft.locked || draft.items.some(dirtyItem))
        setNewWorkView(draft.locked || draft.items.some(dirtyItem))
        payloadLocked.current = draft.locked
        for (const item of draft.items) for (const side of sides) for (const photo of item[side]) localFiles.current.add(photo.localUri)
      }
      setHydrated(true)
    }).catch(() => { if (generation.current === gen) setMessage('暂时无法读取本机填报草稿，请重新登录后重试。') })
    return () => {
      generation.current += 1
      searchSequence.current += 1
      lookupSequence.current += 1
      if (searchTimer.current) clearTimeout(searchTimer.current)
    }
  }, [ownerId, token])
  const hasDraft = items.some(dirtyItem)
  useAppRestartBlocker(`worker-deep-intake:${ownerId}`, hasDraft && !receipt, { kind: busy ? 'submitting' : 'unsaved', message: '工作填报尚未保存' })

  const persistSnapshot = React.useCallback((draft: IntakeDraft | null) => {
    const next = storageTail.current.catch(() => undefined).then(async () => {
      assertMediaCaptureSession(token, ownerId)
      if (draft) await setOwnedMediaJson(draftKey, draft)
      else await removeOwnedMediaJson(draftKey)
    })
    storageTail.current = next
    return next
  }, [ownerId, token])
  const buildDraft = React.useCallback((draftItems = items, lock = locked): IntakeDraft | null => property ? ({
    ownerId, property: { id: property.id, code: property.code }, visitId, items: draftItems, locked: lock,
  }) : null, [items, locked, ownerId, property, visitId])
  useEffect(() => {
    if (!hydrated || busy || !property || (!hasDraft && !locked)) return
    const draft = buildDraft()
    storageTimer.current = setTimeout(() => {
      if (!inFlight.current) void persistSnapshot(draft).catch(() => setMessage('无法写入本机草稿。请先保留当前页面，恢复存储后再试。'))
    }, 250)
    return () => { if (storageTimer.current) clearTimeout(storageTimer.current) }
  }, [buildDraft, busy, hasDraft, hydrated, locked, persistSnapshot, property])

  const start = () => {
    if (inFlight.current) return null
    inFlight.current = true
    setBusy(true)
    setMessage('')
    return generation.current
  }
  const finish = (startGeneration: number) => {
    if (generation.current !== startGeneration) return
    inFlight.current = false
    setBusy(false)
  }

  function assertCurrent(gen: number) {
    if (generation.current !== gen) throw new Error('WORKER_INTAKE_SESSION_CHANGED')
    assertMediaCaptureSession(token, ownerId)
  }

  function clearSaved(keepRoom = false, alreadyRemoved = false) {
    if (storageTimer.current) clearTimeout(storageTimer.current)
    if (!alreadyRemoved) void persistSnapshot(null).catch(() => undefined)
    for (const uri of localFiles.current) deleteDraftMedia(uri)
    localFiles.current.clear()
    setVisitId(uuid())
    setItems([blank()])
    if (!keepRoom) {
      setProperty(null)
      lookupSequence.current += 1
      setRoomState('idle')
      setQuery('')
      setOptions([])
      setSearchState('idle')
    }
    setMessage('')
    setLocked(false)
    setConfirmedNew(false)
    setNewWorkView(false)
    payloadLocked.current = false
  }

  async function search(raw = query) {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const value = raw.trim()
    const seq = ++searchSequence.current
    const gen = generation.current
    if (!value.length || value.length > 80 || !hydrated || inFlight.current) return
    setSearchState('loading')
    try {
      assertCurrent(gen)
      const results = await searchWorkerIntakeRooms(token, value)
      assertCurrent(gen)
      if (seq !== searchSequence.current) return
      setOptions(results)
      setSearchState('ready')
    } catch {
      if (generation.current === gen && seq === searchSequence.current) setSearchState('error')
    }
  }

  function changeQuery(value: string) {
    setQuery(value)
    setOptions([])
    setSearchState('idle')
    searchSequence.current += 1
    if (searchTimer.current) clearTimeout(searchTimer.current)
    if (value.trim()) searchTimer.current = setTimeout(() => { void search(value) }, 260)
  }

  function choose(option: Room) {
    if (hasDraft || locked) return
    searchSequence.current += 1
    if (searchTimer.current) clearTimeout(searchTimer.current)
    Keyboard.dismiss()
    lookupSequence.current += 1
    setRoomState('idle')
    setReviewExpanded(false)
    setClosedExpanded(false)
    setProperty({ ...option, assigned_tasks: [] })
    setQuery(option.code)
    setOptions([])
    setSearchState('idle')
    setConfirmedNew(false)
    setNewWorkView(false)
    setSupplementReceipt('')
    setMessage('')
  }

  const loadRoomIssues = React.useCallback(async (roomId: string) => {
    const seq = ++lookupSequence.current
    const gen = generation.current
    setRoomState('loading')
    try {
      assertMediaCaptureSession(token, ownerId)
      const next = await loadWorkerIntakeRoomIssues(token, roomId)
      assertMediaCaptureSession(token, ownerId)
      if (generation.current !== gen || seq !== lookupSequence.current) return
      if (next?.id !== roomId || !Array.isArray(next.assigned_tasks)) throw new Error('WORKER_INTAKE_WRONG_ROOM')
      setProperty(next)
      setRoomState('ready')
    } catch {
      if (generation.current === gen && seq === lookupSequence.current) setRoomState('error')
    }
  }, [ownerId, token])
  const selectedRoomId = property?.id
  useEffect(() => {
    if (visible && hydrated && selectedRoomId && roomState === 'idle') void loadRoomIssues(selectedRoomId)
  }, [visible, hydrated, selectedRoomId, roomState, loadRoomIssues])

  function updateItem(id: string, next: Partial<Item>) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...next } : item))
  }

  async function addPhoto(item: Item, side: Side, origin: 'gallery' | 'camera') {
    if ((item.original && origin === 'camera') || locked || item[side].length >= photoLimit || (side === 'before' && item.original && item.category === 'maintenance')) return
    const gen = start()
    if (gen === null) return
    try {
      assertCurrent(gen)
      setMessage('')
      const permission = origin === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
      assertCurrent(gen)
      if (!permission.granted) {
        setMessage(origin === 'camera' ? '请允许相机权限，或从相册选择。' : '请先开启相册权限。')
        return
      }
      const launchedAt = new Date().toISOString()
      const result = origin === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 1, allowsEditing: false, exif: true })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1, allowsEditing: false, allowsMultipleSelection: true, selectionLimit: photoLimit - item[side].length })
      const cameraWindow = origin === 'camera' ? { launchedAt, returnedAt: new Date().toISOString() } : undefined
      assertCurrent(gen)
      if (result.canceled) return
      if (origin === 'camera' && !validCameraCaptureWindow(cameraWindow)) {
        setMessage('无法确认现场拍摄的时间范围，请重拍，或从相册上传。')
        return
      }
      const photos: Photo[] = []
      for (const asset of result.assets.slice(0, photoLimit - item[side].length)) {
        assertCurrent(gen)
        if (asset.fileSize && asset.fileSize > 12 * 1024 * 1024) { setMessage('已跳过超过 12 MB 的照片，请改用较小的照片。'); continue }
        const name = asset.fileName || asset.uri.split('/').pop() || 'photo.jpg'
        const mimeType = draftMimeTypeFrom(name, asset.mimeType || '', asset.uri)
        const localUri = persistDraftMedia({ dirName: 'mzstay-worker-deep-intake', prefix: side, sourceUri: asset.uri, name, mimeType })
        localFiles.current.add(localUri)
        photos.push({ id: uuid(), localUri, name, mimeType, origin, ...(cameraWindow ? { cameraWindow } : {}) })
        updateItem(item.id, { [side]: [...item[side], ...photos] })
      }
    } catch {
      if (generation.current === gen) setMessage('未能读取全部照片，已留住已添加的内容。')
    } finally {
      finish(gen)
    }
  }

  async function submit() {
    if (!hydrated || !property || (roomState !== 'ready' && !locked) || (!confirmedNew && property.assigned_tasks.length > 0 && items.some((item) => !item.original)) || !items.length || items.some((item) => !validItem(item))) return
    const gen = start()
    if (gen === null) return
    // Once the business request is sent, the exact payload and IDs must be
    // replayed on ambiguous failures rather than creating a second visit.
    try {
      const pending = items.map((item) => ({ ...item, before: [...item.before], after: [...item.after] }))
      await persistSnapshot(buildDraft(pending, payloadLocked.current))
      assertCurrent(gen)
      const body: WorkerDeepCleanIntakeItem[] = []
      for (const item of pending) {
        if (!item.category) throw new Error('请先选择工作类别')
        const refs: Record<Side, string[]> = { before: [], after: [] }
        for (const side of sides) {
          for (let index = 0; index < item[side].length; index += 1) {
            assertCurrent(gen)
            const file = item[side][index]
            const reference = file.reference || await uploadWorkerIntakePhoto(token, { uri: file.localUri, name: file.name, mimeType: file.mimeType }, {
              property_id: property.id, visit_id: visitId, item_id: item.id, media_id: file.id, stage: side,
              ...(file.origin === 'camera' && file.cameraWindow ? {
                origin: 'camera' as const, captured_by_user_id: ownerId,
                camera_launched_at: file.cameraWindow.launchedAt, camera_returned_at: file.cameraWindow.returnedAt,
              } : { origin: 'gallery' as const }),
            })
            assertCurrent(gen)
            item[side][index] = { ...file, reference }
            updateItem(item.id, { [side]: [...item[side]] })
            await persistSnapshot(buildDraft(pending, payloadLocked.current))
            refs[side].push(reference)
          }
        }
        if (item.original && item.category === 'maintenance') body.push({
          item_id: item.id, category: 'maintenance', related_decision: 'complete_original', work_task_id: item.original.taskId,
          ...(item.note.trim() ? { note: item.note.trim() } : {}), after_photo_urls: refs.after,
        })
        else if (item.original) body.push({
          item_id: item.id, category: 'deep_cleaning', related_decision: 'complete_original', work_task_id: item.original.taskId,
          ...(item.note.trim() ? { note: item.note.trim() } : {}),
          ...(refs.before.length ? { before_photo_urls: refs.before } : {}), after_photo_urls: refs.after,
        })
        else body.push({ item_id: item.id, category: item.category, related_decision: 'new_work' as const, area: item.area.trim(), description: item.description.trim(), note: item.note.trim(), before_photo_urls: refs.before, after_photo_urls: refs.after })
      }
      // Persist exact fully uploaded payload before the possibly ambiguous POST.
      await persistSnapshot(buildDraft(pending, true))
      assertCurrent(gen)
      payloadLocked.current = true
      setLocked(true)
      const results = await submitWorkerDeepCleanIntake(token, { property_id: property.id, visit_id: visitId, items: body })
      assertCurrent(gen)
      clearSaved()
      setReceipt(results.length)
      onSubmitted()
    } catch (err) {
      if (generation.current !== gen) return
      if (err instanceof ApiError && ['worker_deep_clean_shutter_time_unverified', 'worker_deep_clean_capture_metadata_invalid', 'worker_deep_clean_photo_invalid'].includes(err.code || '')
        && items.some(item => sides.some(side => item[side].some(photo => photo.origin === 'camera' && !photo.reference)))) {
        setMessage('现场照片的实际拍摄时间未能核实。请移除该张后重拍，或从相册重新选择；填报已保留。')
      } else if (err instanceof ApiError && err.status === 413) {
        setMessage('有照片超过 12 MB。已保留填报，请调整照片后重试。')
      } else {
        setMessage(payloadLocked.current ? '暂时无法确认是否提交成功。请重试同一份填报，不会重复建单。' : '照片暂时未传完，填写内容已保留，可重新提交。')
      }
    } finally {
      finish(gen)
    }
  }

  function close() {
    if (inFlight.current) return
    if (lookupIssue) { issueForm.current?.close(); return }
    if (hasDraft || locked) void persistSnapshot(buildDraft()).catch(() => undefined)
    searchSequence.current += 1
    if (searchTimer.current) clearTimeout(searchTimer.current)
    if (searchState === 'loading') setSearchState('idle')
    lookupSequence.current += 1
    setRoomState('idle')
    Keyboard.dismiss()
    setVisible(false)
    setReceipt(null)
    setSupplementReceipt('')
  }

  const nextIncompleteItem = items.findIndex((item) => !validItem(item))
  function completionHint(item: Item) {
    if (!item.original && !item.category) return '选择工作类别'
    if (!item.original && !item.area.trim()) return '填写工作位置'
    if (!item.original && !item.description.trim()) return '填写工作内容'
    if (!item.original && !item.before.length) return '添加至少一张工作前照片'
    if (!item.after.length) return '添加至少一张工作后照片'
    return '检查原任务是否可提交'
  }

  const issues = roomState === 'ready' ? property?.assigned_tasks || [] : []
  const pendingWork = (category: WorkerIntakeCategory) => issues.filter(issue => issue.category === category
    && ['pending_assignment', 'assigned', 'in_progress'].includes(String(issue.status).trim().toLowerCase()))
  const pendingReview = issues.filter(issue => issue.status === 'pending_review')
  const closed = issues.filter(issue => terminal.has(String(issue.status).trim().toLowerCase()))
  function renderIssues(rows: WorkerIntakeIssue[], includeCategory = false) {
    return rows.map(task => {
      const writable = canSupplement(task)
      const readable = !!task.category && validOriginalId(task.category, task.id) && (writable || task.action === 'view')
      const fallback = task.title || (task.category ? categoryLabel(task.category) : '原问题')
      const description = readable && typeof task.description_preview === 'string' ? task.description_preview.trim() : ''
      const label = description || (task.description_preview === null && ['维修问题', '深度清洁问题', '原问题'].includes(fallback)
        ? '暂无可显示的描述' : fallback)
      const metadata = [includeCategory && task.category ? categoryLabel(task.category) : '', task.area, task.date, statusLabel(task.status)]
        .filter(Boolean).join(' · ')
      const contents = <>
        <View style={styles.relatedText}>
          <Text style={styles.issueTitle} numberOfLines={2}>{label}</Text>
          {metadata ? <Text style={styles.hint}>{metadata}</Text> : null}
        </View>
        {readable ? <Ionicons name="chevron-forward" size={16} color="#6B7280" /> : <Text style={styles.readOnly}>只读</Text>}
      </>
      return readable ? <Pressable key={task.id} testID={`worker-deep-intake-${writable ? 'supplement' : 'view'}-${task.id}`}
        accessibilityRole="button" accessibilityLabel={[label, metadata, writable ? '查看问题' : '查看原问题（只读）'].filter(Boolean).join('，')}
        disabled={busy || locked} onPress={() => { Keyboard.dismiss(); setSupplementReceipt(''); setLookupIssue(task) }}
        style={({ pressed }) => [styles.relatedRow, pressed ? styles.pressed : null]}>
        {contents}
      </Pressable> : <View key={task.id} style={styles.relatedRow}>{contents}</View>
    })
  }
  function renderHistory(title: string, rows: WorkerIntakeIssue[], expanded: boolean, toggle: () => void) {
    if (!rows.length) return null
    return <View style={styles.panel}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={`${title}，${rows.length}条`}
        onPress={toggle} style={styles.historyRow}>
        <Text style={styles.header}>{title}（{rows.length}）</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color="#6B7280" size={16} />
      </Pressable>
      {expanded ? renderIssues(rows, true) : null}
    </View>
  }

  const showsItems = !!property && (newWorkView || locked)
  function openNewWork() {
    if (!property || roomState !== 'ready' || busy || locked) return
    Keyboard.dismiss()
    setConfirmedNew(true)
    setNewWorkView(true)
    if (items.length < itemLimit && items.every((item) => !!item.original)) setItems((previous) => [...previous, blank()])
  }
  function backToIssues() {
    if (inFlight.current || locked) return
    if (hasDraft) void persistSnapshot(buildDraft()).catch(() => undefined)
    Keyboard.dismiss()
    setNewWorkView(false)
  }
  function cancelNewWork() {
    if (inFlight.current || locked) return
    Keyboard.dismiss()
    if (!hasDraft) { clearSaved(true); return }
    const cancelGeneration = generation.current
    const discard = async () => {
      if (generation.current !== cancelGeneration || payloadLocked.current) return
      const run = start()
      if (run === null) return
      try {
        if (storageTimer.current) clearTimeout(storageTimer.current)
        await persistSnapshot(null)
        assertCurrent(run)
        clearSaved(true, true)
      } catch { if (generation.current === run) setMessage('暂时无法丢弃本机草稿，请重试。') }
      finally { finish(run) }
    }
    Alert.alert('取消新增工作？', '只会丢弃这次未提交的工作，不影响房源原问题或补充草稿。', [
      { text: '继续填写', style: 'cancel' },
      { text: '放弃填写', style: 'destructive', onPress: () => { void discard() } },
    ])
  }
  return <>
    <AppButton testID="worker-deep-intake-open" label="新增任务" size="compact" onPress={() => setVisible(true)} />
    <Modal visible={visible} transparent animationType="fade" onRequestClose={showsItems && !locked && receipt === null ? backToIssues : close}>
      <Backdrop {...avoidanceProps} style={[styles.backdrop, {
        paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12,
      }]}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={Keyboard.dismiss} />
        <View testID="worker-deep-intake-modal" style={[styles.modal, android && styles.androidModal]} accessibilityViewIsModal>
        {lookupIssue && property ? <WorkerIntakeIssueSupplement
          key={JSON.stringify([ownerId, property.id, lookupIssue.id])} ref={issueForm} ownerId={ownerId} token={token}
          propertyId={property.id} room={property.code} issue={lookupIssue} writable={canSupplement(lookupIssue)}
          onClose={() => setLookupIssue(null)} onSaved={() => {
            setLookupIssue(null)
            setSupplementReceipt('已保存到原问题。不会新增任务或改变状态。')
            onSubmitted()
          }} /> : <>
        <WorkerIntakeFormHeader title={showsItems && receipt === null ? "新增工作" : "新增任务"} disabled={busy} onClose={showsItems && !locked && receipt === null ? cancelNewWork : close}
          onBack={showsItems && !locked && receipt === null ? backToIssues : undefined} />
        <ScrollView key={showsItems ? "new-work" : "issues"} testID="worker-deep-intake-scroll" style={[styles.scroll, android && styles.androidScroll]} keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} contentContainerStyle={styles.content}>
          {receipt !== null ? <Text accessibilityRole="alert" style={styles.success}>已提交 {receipt} 项工作，等待审核。</Text> : <>
            {!hydrated ? <Text style={styles.hint}>正在检查本机草稿…</Text> : null}
            {property ? <View style={styles.selectedRoom}>
              <View style={styles.roomText}>
                <Text style={styles.hint}>房号</Text>
                <Text style={styles.header}>{property.code}</Text>
              </View>
              {!showsItems && !hasDraft && !locked ? <AppButton label="更换房源" size="compact" tone="outline" style={styles.compact} disabled={busy}
                onPress={() => {
                  lookupSequence.current += 1; setRoomState('idle'); setProperty(null); setConfirmedNew(false); setNewWorkView(false); setMessage(''); setSupplementReceipt(''); changeQuery('')
                }} /> : null}
            </View> : <View style={styles.field}>
              <Text accessibilityRole="header" style={styles.header}>房号</Text>
              <View style={styles.searchRow}>
                <TextInput testID="worker-deep-intake-property-query" accessibilityLabel="搜索房号" placeholder="输入房号" placeholderTextColor="#9CA3AF"
                  value={query} onChangeText={changeQuery} editable={!busy && hydrated} maxLength={80} returnKeyType="search"
                  onSubmitEditing={() => { void search() }} style={[styles.input, styles.searchField]} />
                <AppIconButton testID="worker-deep-intake-search" accessibilityLabel="搜索房号" disabled={!hydrated || busy || !query.trim()}
                  onPress={() => { void search() }} visualStyle={styles.searchIcon}><Ionicons name="search" size={18} color="#2563EB" /></AppIconButton>
              </View>
              {searchState === 'loading' ? <Text style={styles.hint}>正在搜索房源…</Text> : null}
              {searchState === 'ready' && !options.length ? <Text style={styles.hint}>没有找到房源，请核对房号。</Text> : null}
              {searchState === 'error' ? <Text accessibilityRole="alert" style={styles.error}>房源暂时无法加载，点搜索图标重试。</Text> : null}
              {options.length ? <View style={styles.suggestions}>
                {options.map(option => <Pressable key={option.id} testID={`worker-deep-intake-property-${option.id}`} accessibilityRole="button"
                  accessibilityLabel={`选择房源 ${option.code}`} disabled={busy || hasDraft || locked} onPress={() => choose(option)}
                  style={({ pressed }) => [styles.suggestion, pressed ? styles.pressed : null]}>
                  <Text style={styles.roomCode}>{option.code}</Text>
                  <Ionicons name="chevron-forward" size={16} color="#9CA3AF" />
                </Pressable>)}
              </View> : null}
            </View>}
            {!showsItems && supplementReceipt ? <Text accessibilityRole="alert" style={styles.success}>{supplementReceipt}</Text> : null}
            {property && roomState === 'loading' ? <Text style={styles.hint}>正在核对这个房源的已有问题…</Text> : null}
            {property && roomState === 'error' ? <View style={styles.field}>
              <Text accessibilityRole="alert" style={styles.error}>暂时无法核对已有问题，请重试后再新增。</Text>
              <AppButton label="重新核对已有问题" tone="outline" size="compact" onPress={() => { void loadRoomIssues(property.id) }} />
            </View> : null}
            {property && !showsItems && roomState === 'ready' ? <>
              {(['maintenance', 'deep_cleaning'] as const).map(category => {
                const rows = pendingWork(category)
                const label = category === 'maintenance' ? '待维修' : '待深度清洁'
                return <View key={category} testID={`worker-deep-intake-group-${category}`} style={styles.panel}>
                  <Text accessibilityRole="header" style={styles.header}>{label}</Text>
                  {rows.length ? renderIssues(rows) : <Text style={styles.hint}>暂无{label}问题</Text>}
                </View>
              })}
              {renderHistory('待审核', pendingReview, reviewExpanded, () => setReviewExpanded(value => !value))}
              {renderHistory('已结案', closed, closedExpanded, () => setClosedExpanded(value => !value))}
              {property.issues_truncated ? <Text style={styles.hint}>仅显示部分问题，新增前请先核对现有问题。</Text> : null}
            </> : null}
            {showsItems ? <>
              <Text accessibilityRole="header" style={styles.header}>填写工作</Text>
              <Text style={styles.hint}>同一次到场可填多项工作。现场拍照加账号与实际拍摄时间，相册不加水印。</Text>
              {items.map((item, index) => <View key={item.id} style={styles.panel}>
                <Text style={styles.header}>第 {index + 1} 项{item.category ? `：${categoryLabel(item.category)}` : ''}</Text>
                {item.original ? <>
                  <Text style={styles.header}>回报原任务：{item.original.title || categoryLabel(item.category)}</Text>
                  <Text style={styles.hint}>{[item.original.area, item.original.date].filter(Boolean).join(' · ')}（不新建任务）</Text>
                </> : <>
                <Text style={styles.header}>选择工作类别</Text>
                <View style={styles.actions}>
                  {categories.map((category) => <Pressable key={category} testID={`worker-deep-intake-${category}-${index}`}
                    accessibilityRole="button" accessibilityState={{ selected: item.category === category, disabled: busy || locked }}
                    disabled={busy || locked} onPress={() => updateItem(item.id, { category })}
                    style={({ pressed }) => [styles.categoryChip, item.category === category ? styles.categoryActive : null, pressed ? styles.pressed : null]}>
                    <Text style={[styles.categoryText, item.category === category ? styles.categoryTextActive : null]}>{categoryLabel(category)}</Text>
                  </Pressable>)}
                </View>
                <TextInput testID={`worker-deep-intake-area-${index}`} accessibilityLabel="工作位置" placeholder="工作位置，如阳台" value={item.area} maxLength={120} editable={!busy && !locked} onChangeText={(area) => updateItem(item.id, { area })} style={styles.input} />
                <TextInput testID={`worker-deep-intake-description-${index}`} accessibilityLabel="做了什么" placeholder="做了什么" value={item.description} maxLength={2500} editable={!busy && !locked} onChangeText={(description) => updateItem(item.id, { description })} multiline style={[styles.input, styles.multiline]} />
                </>}
                <TextInput accessibilityLabel="补充说明" placeholder="补充说明（选填）" value={item.note} maxLength={2500} editable={!busy && !locked} onChangeText={(note) => updateItem(item.id, { note })} multiline style={[styles.input, styles.multiline]} />
                {item.original && item.category === 'maintenance' ? <Text style={styles.hint}>维修前照片沿用原任务，不在这里补传或覆盖。</Text> : null}
                {sides.filter((side) => side !== 'before' || !item.original || item.category !== 'maintenance').map((side) => <View key={side} style={styles.panel}>
                  <Text style={styles.header}>{item.category === 'maintenance' ? '维修' : item.category === 'deep_cleaning' ? '清洁' : '工作'}{side === 'before' ? '前' : '后'}照片{item.original && side === 'before' ? '（可选，保留原图）' : '（至少一张）'}</Text>
                  {item[side].length ? <View style={styles.actions}>{item[side].map((photo, photoIndex) => <View key={photo.id} style={styles.thumb}>
                    <CleaningMediaImage localUri={photo.localUri} style={styles.image} resizeMode="cover" accessibilityLabel={`${photo.origin === 'camera' ? '现场' : '相册'}照片 ${photoIndex + 1}`} />
                    {!locked ? <AppIconButton style={styles.photoCorner} visualStyle={styles.photoClose} disabled={busy}
                      accessibilityLabel={`移除${side === 'before' ? '工作前' : '工作后'}第 ${photoIndex + 1} 张照片`}
                      onPress={() => updateItem(item.id, { [side]: item[side].filter((entry) => entry.id !== photo.id) })}>
                      <Ionicons name="close" size={14} color="#FFFFFF" />
                    </AppIconButton> : null}
                  </View>)}</View> : null}
                  {item.original ? <AppButton testID={`worker-deep-intake-${side}-${index}`} label="相册" size="compact" tone="outline"
                    disabled={busy || locked || item[side].length >= photoLimit} onPress={() => { void addPhoto(item, side, 'gallery') }} /> :
                    <RepairPhotoSourceButtons cameraId={`worker-deep-intake-${side}-camera-${index}`} libraryId={`worker-deep-intake-${side}-${index}`}
                      cameraLabel={side === 'before' ? '拍摄工作前照片' : '拍摄工作后照片'}
                      libraryLabel={side === 'before' ? '从相册添加工作前照片' : '从相册添加工作后照片'}
                      cameraDisabled={busy || locked || item[side].length >= photoLimit} libraryDisabled={busy || locked || item[side].length >= photoLimit}
                      onCamera={() => { void addPhoto(item, side, 'camera') }} onLibrary={() => { void addPhoto(item, side, 'gallery') }} />}
                </View>)}
                {items.length > 1 || item.original ? <AppButton label={`移除第 ${index + 1} 项`} tone="outline" disabled={busy || locked} onPress={() => setItems((current) => current.length === 1 ? [blank()] : current.filter((entry) => entry.id !== item.id))} /> : null}
              </View>)}
              <AppButton testID="worker-deep-intake-add-item" label="＋添加一项工作" tone="outline" disabled={busy || locked || roomState !== 'ready' || items.length >= itemLimit} onPress={() => { setConfirmedNew(true); setItems((current) => [...current, blank()]) }} />
              {nextIncompleteItem !== -1 ? <Text testID="worker-deep-intake-submit-hint" accessibilityLiveRegion="polite" style={styles.hint}>第 {nextIncompleteItem + 1} 项还需{completionHint(items[nextIncompleteItem])}。</Text> : null}

            </> : null}
            {message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}
          </>}
        </ScrollView>
        {receipt !== null ? <View style={styles.footer}><AppButton label="返回任务" fullWidth onPress={close} /></View> : showsItems ?
          <View style={[styles.footer, styles.workFooter]}>
            {!locked ? <AppButton testID="worker-deep-intake-cancel" label="取消" tone="outline" disabled={busy} onPress={cancelNewWork} /> : null}
            <AppButton testID="worker-deep-intake-submit" fullWidth label={locked ? '重试同一份填报' : '提交待审核'}
            loading={busy} disabled={(roomState !== 'ready' && !locked) || items.some((item) => !validItem(item))} onPress={() => { void submit() }} /></View> :
          (property && roomState === 'ready' ? <View testID="worker-deep-intake-room-footer" style={styles.footer}>
            <AppButton testID="worker-deep-intake-confirm-new" fullWidth label={hasDraft ? '继续填写工作' : '新增工作'}
              disabled={busy} onPress={openNewWork} />
          </View> : null)}
        </>}
        </View>
      </Backdrop>
    </Modal>
  </>
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(17,24,39,0.44)' },
  modal: { width: '100%', maxHeight: '90%', maxWidth: 540, flexShrink: 1, backgroundColor: '#FFFFFF', borderRadius: 18, padding: 14 },
  // Use the available modal viewport, not the current search result count, to
  // size the Android shell. Header/footer stay outside the scroll viewport.
  androidModal: { height: '90%' },
  scroll: { marginTop: 12, minHeight: 0, flexShrink: 1 },
  androidScroll: { flexGrow: 1 },
  content: { gap: 12, paddingBottom: 8 },
  footer: { paddingTop: 10 },
  workFooter: { gap: 8 },
  field: { gap: 6 },
  header: { fontSize: 15, color: '#111827', fontWeight: '800' },
  hint: { color: '#4B5563', fontSize: 13 },
  input: { minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB', borderRadius: 12, padding: 10, color: '#111827', backgroundColor: '#F9FAFB' },
  multiline: { minHeight: 68, textAlignVertical: 'top' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  searchField: { flex: 1, minWidth: 0 },
  searchIcon: { backgroundColor: '#EFF6FF', borderRadius: 12 },
  selectedRoom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, backgroundColor: '#F9FAFB', borderRadius: 12, padding: 10 },
  roomText: { flex: 1, minWidth: 0, gap: 2 },
  roomCode: { color: '#111827', fontWeight: '800', fontSize: 14 },
  suggestions: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB', overflow: 'hidden' },
  suggestion: { minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#F3F4F6' },
  pressed: { opacity: 0.72 },
  compact: { minWidth: 78, paddingHorizontal: 8 },
  relatedRow: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E5E7EB', minHeight: 48, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 8 },
  historyRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  relatedText: { flex: 1, minWidth: 0, gap: 3 },
  issueTitle: { color: '#111827', fontSize: 14, fontWeight: '800' },
  readOnly: { color: '#4B5563', fontSize: 12 },
  panel: { borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB', borderRadius: 12, padding: 10, gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  categoryChip: { flexGrow: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, backgroundColor: '#F3F4F6' },
  categoryActive: { backgroundColor: '#DBEAFE', borderWidth: StyleSheet.hairlineWidth, borderColor: '#93C5FD' },
  categoryText: { color: '#4B5563', fontSize: 13, fontWeight: '800' },
  categoryTextActive: { color: '#1D4ED8' },
  thumb: { width: 84, height: 72, borderRadius: 8, overflow: 'hidden', backgroundColor: '#F3F4F6' },
  image: { width: '100%', height: '100%' },
  photoCorner: { position: 'absolute', top: 0, right: 0 },
  photoClose: { borderRadius: 20, backgroundColor: 'rgba(17,24,39,0.84)' },
  success: { color: '#166534', fontWeight: '700', fontSize: 13 },
  error: { color: '#991B1B', fontWeight: '600' },
})
