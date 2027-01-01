import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Keyboard, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { Ionicons } from '@expo/vector-icons'
import AppButton from '../../components/ui/AppButton'
import AppIconButton from '../../components/ui/AppIconButton'
import CleaningMediaImage from '../../components/CleaningMediaImage'
import { ApiError, submitWorkerIntakeIssueSupplement, uploadWorkerIntakeIssuePhoto, type WorkerIntakeIssue } from '../../lib/api'
import { useAppRestartBlocker } from '../../lib/appRestartSafety'
import { deleteDraftMedia, draftFileExists, draftMimeTypeFrom, persistDraftMedia } from '../../lib/localMediaDrafts'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from '../../lib/mediaCaptureIdentity'
import WorkerIntakeFormHeader from './WorkerIntakeFormHeader'
import WorkerIntakeOriginalIssue from './WorkerIntakeOriginalIssue'
import RepairPhotoSourceButtons from './RepairPhotoSourceButtons'
import { validCameraCaptureWindow, type CameraCaptureWindow } from '../../lib/workerCorrectionDraft'

type Photo = { id: string; localUri: string; name: string; mimeType: string; reference?: string; origin?: 'gallery' | 'camera'; cameraWindow?: CameraCaptureWindow }
type Draft = { owner: string; task: string; property: string; id: string; note: string; photos: Photo[]; locked: boolean }
type Props = { ownerId: string; token: string; propertyId: string; room: string; issue: WorkerIntakeIssue; writable: boolean; onClose: () => void; onSaved: () => void }
const folder = 'mzstay-worker-intake-supplement'
const limit = 6
const requestUuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const n = Math.floor(Math.random() * 16)
    return (char === 'x' ? n : (n & 3) | 8).toString(16)
  })
}
function validDraft(value: unknown, scope: Pick<Draft, 'owner' | 'task' | 'property'>): value is Draft {
  const draft = value as Draft | null
  const text = (s: unknown, max: number) => typeof s === 'string' && s.length <= max
  return !!draft && draft.owner === scope.owner && draft.task === scope.task && draft.property === scope.property
    && requestUuid.test(draft.id) && text(draft.note, 2500) && typeof draft.locked === 'boolean'
    && Array.isArray(draft.photos) && draft.photos.length <= limit && draft.photos.every(photo => !!photo
      && requestUuid.test(photo.id) && /^file:\/\/[^?#]*\/mzstay-worker-intake-supplement\/after-[^/?#]+$/.test(photo.localUri)
      && text(photo.name, 255) && text(photo.mimeType, 100)
      && (photo.origin === 'camera' ? validCameraCaptureWindow(photo.cameraWindow)
        : (photo.origin === 'gallery' || photo.origin === undefined) && photo.cameraWindow === undefined)
      && (photo.reference === undefined || text(photo.reference, 2400)))
}

export type WorkerIntakeIssueSupplementHandle = { close: () => void }
export default forwardRef<WorkerIntakeIssueSupplementHandle, Props>(function WorkerIntakeIssueSupplement(
  { ownerId, token, propertyId, room, issue, writable, onClose, onSaved }, ref,
) {
  const key = `worker-intake-issue-supplement.v1:${encodeURIComponent(propertyId)}:${encodeURIComponent(issue.id)}`
  const empty = () => ({ owner: ownerId, task: issue.id, property: propertyId, id: uuid(), note: '', photos: [], locked: false })
  const [draft, setDraft] = useState<Draft>(empty)
  const current = useRef(draft)
  const epoch = useRef(0)
  const operation = useRef(false)
  const storage = useRef<Promise<unknown>>(Promise.resolve())
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [originalReady, setOriginalReady] = useState(false)
  const [originalDenied, setOriginalDenied] = useState(false)
  const onOriginalStatus = useCallback((ready: boolean, denied: boolean) => { setOriginalReady(ready); setOriginalDenied(denied) }, [])
  const [message, setMessage] = useState('')
  const dirty = !!(draft.note.trim() || draft.photos.length || draft.locked)
  useAppRestartBlocker(`${ownerId}:${key}`, dirty, { kind: busy ? 'submitting' : 'unsaved', message: '补充内容尚未保存' })

  function assertCurrent(run: number) {
    if (epoch.current !== run) throw new Error('WORKER_INTAKE_SUPPLEMENT_CHANGED')
    assertMediaCaptureSession(token, ownerId)
  }
  function store(value: Draft | null, run: number) {
    const next = storage.current.catch(() => undefined).then(async () => {
      assertCurrent(run)
      if (value) await setOwnedMediaJson(key, value)
      else await removeOwnedMediaJson(key)
    })
    storage.current = next
    return next
  }
  function update(value: Draft) {
    current.current = value
    setDraft(value)
  }
  function updateAndStore(next: Draft) {
    const run = epoch.current
    update(next)
    void store(next, run).catch(() => { if (epoch.current === run) setMessage('草稿暂未保存在本机，请不要直接关闭。') })
  }

  useEffect(() => {
    const run = ++epoch.current
    setReady(false)
    setUnavailable(false)
    setMessage('')
    update(empty())
    operation.current = false
    setBusy(false)
    if (!writable) return () => { epoch.current += 1 }
    void (async () => {
      try {
        assertCurrent(run)
        const saved = await getOwnedMediaJson<unknown>(key)
        assertCurrent(run)
        if (validDraft(saved, { owner: ownerId, task: issue.id, property: propertyId })) update(saved)
        setReady(true)
      } catch {
        if (epoch.current === run) setMessage('无法读取本机补充草稿，请返回后重试。')
      }
    })()
    return () => { epoch.current += 1 }
    // Context identities fully define the storage and authorization scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, token, issue.id, propertyId, key, writable])

  function close() {
    if (operation.current) return
    Keyboard.dismiss()
    if (!writable || !ready) { onClose(); return }
    const run = epoch.current
    operation.current = true
    setBusy(true)
    const value = current.current
    void store(value.note.trim() || value.photos.length || value.locked ? value : null, run).then(() => {
      assertCurrent(run)
      onClose()
    }).catch(() => { if (epoch.current === run) setMessage('草稿未能保留，请重试返回。') }).finally(() => {
      if (epoch.current === run) { operation.current = false; setBusy(false) }
    })
  }
  useImperativeHandle(ref, () => ({ close }))

  async function pick(origin: 'camera' | 'gallery') {
    const base = current.current
    if (operation.current || !writable || !ready || !originalReady || unavailable || base.locked || base.photos.length >= limit) return
    const run = epoch.current
    operation.current = true
    setBusy(true)
    setMessage('')
    const fresh: Photo[] = []
    try {
      assertCurrent(run)
      const allowed = origin === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
      assertCurrent(run)
      if (!allowed.granted) { setMessage(origin === 'camera' ? '请允许相机权限，或从相册选择。' : '请先开启相册权限。'); return }
      const launchedAt = new Date().toISOString()
      const result = origin === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', allowsEditing: false, quality: 1, exif: true })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', allowsEditing: false, quality: 1, allowsMultipleSelection: true, selectionLimit: limit - base.photos.length })
      const cameraWindow = origin === 'camera' ? { launchedAt, returnedAt: new Date().toISOString() } : undefined
      assertCurrent(run)
      if (result.canceled) return
      if (origin === 'camera' && !validCameraCaptureWindow(cameraWindow)) {
        setMessage('无法确认现场拍摄的时间范围，请重拍，或从相册上传。')
        return
      }
      for (const asset of result.assets.slice(0, limit - base.photos.length)) {
        if (asset.fileSize && asset.fileSize > 12 * 1024 * 1024) { setMessage('已跳过大于 12 MB 的照片。'); continue }
        const name = asset.fileName || asset.uri.split('/').pop() || 'photo.jpg'
        const mimeType = draftMimeTypeFrom(name, asset.mimeType || '', asset.uri)
        const localUri = persistDraftMedia({ dirName: folder, prefix: 'after', sourceUri: asset.uri, name, mimeType })
        fresh.push({ id: uuid(), name, mimeType, localUri, origin, ...(cameraWindow ? { cameraWindow } : {}) })
      }
      if (fresh.length) {
        const next = { ...base, photos: [...base.photos, ...fresh] }
        update(next)
        await store(next, run)
      }
    } catch {
      if (epoch.current === run) {
        if (fresh.length && !current.current.photos.some(photo => photo === fresh[0])) updateAndStore({ ...base, photos: [...base.photos, ...fresh] })
        setMessage('未能保留全部照片。可重试，已选内容不会覆盖原记录。')
      }
    } finally {
      if (epoch.current === run) { operation.current = false; setBusy(false) }
    }
  }

  async function save() {
    if (operation.current || !writable || !ready || !originalReady || unavailable || issue.action !== 'supplement') return
    const initial = current.current
    if (!initial.note.trim() && !initial.photos.length) return
    const run = epoch.current
    operation.current = true
    setBusy(true)
    setMessage('')
    Keyboard.dismiss()
    let didSend = initial.locked
    try {
      await store(initial, run)
      let pending = { ...initial, photos: [...initial.photos] }
      for (let index = 0; index < pending.photos.length; index += 1) {
        assertCurrent(run)
        const photo = pending.photos[index]
        if (photo.reference) continue
        if (!draftFileExists(photo.localUri)) {
          setMessage('本机找不到待上传照片，请移除该张后重新选择。')
          return
        }
        const evidence = photo.origin === 'camera' && photo.cameraWindow
          ? { origin: 'camera' as const, captured_by_user_id: ownerId, camera_launched_at: photo.cameraWindow.launchedAt, camera_returned_at: photo.cameraWindow.returnedAt }
          : { origin: 'gallery' as const }
        const reference = await uploadWorkerIntakeIssuePhoto(token, issue.id, { uri: photo.localUri, name: photo.name, mimeType: photo.mimeType }, {
          property_id: propertyId, supplement_id: pending.id, media_id: photo.id, ...evidence,
        })
        assertCurrent(run)
        pending = { ...pending, photos: pending.photos.map((value, at) => at === index ? { ...value, reference } : value) }
        update(pending)
        await store(pending, run)
      }
      const body = { property_id: propertyId, supplement_id: pending.id,
        ...(pending.note.trim() ? { note: pending.note.trim() } : {}),
        ...(pending.photos.length ? { after_photo_urls: pending.photos.map(photo => photo.reference!) } : {}),
      }
      pending = { ...pending, locked: true }
      await store(pending, run)
      assertCurrent(run)
      update(pending)
      didSend = true
      await submitWorkerIntakeIssueSupplement(token, issue.id, body)
      assertCurrent(run)
      // Once the server receipt is verified, cleanup is best effort; if not completed,
      // the same immutable operation can only append once on a later retry.
      try {
        await store(null, run)
        assertCurrent(run)
        for (const file of pending.photos) deleteDraftMedia(file.localUri)
      } catch { /* existing immutable receipt remains safe */ }
      assertCurrent(run)
      onSaved()
    } catch (error) {
      if (epoch.current !== run) return
      if (error instanceof ApiError && ['worker_issue_shutter_time_unverified', 'worker_issue_capture_metadata_invalid', 'worker_issue_photo_invalid'].includes(error.code || '')
        && current.current.photos.some(photo => photo.origin === 'camera' && !photo.reference)) {
        setMessage('现场照片的实际拍摄时间未能核实。请移除该张后重拍，或从相册重新选择；未改写原记录。')
      } else if (error instanceof ApiError && error.code === 'worker_issue_supplement_conflict') {
        setUnavailable(true)
        setMessage('这份补充与已保存的请求不一致，已停止重试。请返回核对。')
      } else if (error instanceof ApiError && ([401, 403, 404, 412].includes(error.status) || error.code === 'worker_issue_read_only')) {
        setUnavailable(true)
        setMessage('此记录现在不能继续补充。本机草稿已保留，请返回核对状态。')
      } else setMessage(didSend ? '暂时无法确认是否保存。请重试同一份补充，不会重复新增。' : '照片暂未上传完成，内容已保留。')
    } finally {
      if (epoch.current === run) { operation.current = false; setBusy(false) }
    }
  }

  return <>
    <WorkerIntakeFormHeader title={writable ? "问题详情" : "原问题"} disabled={busy} onClose={close} onBack={close} />
    <ScrollView style={styles.scroll} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
      <View style={styles.summary}>
        <Text style={styles.title}>{issue.title || '已有问题'}</Text>
        <Text style={styles.hint}>{[room, issue.area, issue.date].filter(Boolean).join(' · ')}</Text>
      </View>
      <WorkerIntakeOriginalIssue token={token} ownerId={ownerId} propertyId={propertyId} taskId={issue.id}
        deepCleaning={issue.category === 'deep_cleaning'} onStatus={onOriginalStatus} />
      {writable && !originalDenied ? <>
      <Text style={styles.hint}>新增补充人和记录时间，不会覆盖原内容或改变任务状态。</Text>
      <View style={styles.field}>
        <Text style={styles.label}>补充备注</Text>
        <TextInput testID="worker-intake-supplement-note" accessibilityLabel="补充备注" value={draft.note}
          placeholder="填写这次发现或处理的情况" placeholderTextColor="#9CA3AF"
          onChangeText={(note) => { if (originalReady && !operation.current && !current.current.locked) updateAndStore({ ...current.current, note }) }}
          multiline maxLength={2500} editable={ready && originalReady && !busy && !draft.locked && !unavailable} style={styles.input} />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>{issue.category === 'deep_cleaning' ? '清洁后照片' : '维修后照片'}（{draft.photos.length}）</Text>
        {draft.photos.length > 0 ? <View style={styles.photos}>
          {draft.photos.map((photo, index) => <View style={styles.thumb} key={photo.id}>
            <CleaningMediaImage localUri={photo.localUri} style={styles.image} resizeMode="cover" accessibilityLabel={`补充照片第 ${index + 1} 张`} />
            {!draft.locked && !unavailable ? <AppIconButton style={styles.photoCorner} visualStyle={styles.removeVisual} disabled={busy}
              accessibilityLabel={`移除补充照片第 ${index + 1} 张`} onPress={() => {
                if (operation.current || current.current.locked) return
                const run = epoch.current, next = { ...current.current, photos: current.current.photos.filter(item => item.id !== photo.id) }
                update(next)
                void store(next, run).then(() => { assertCurrent(run); deleteDraftMedia(photo.localUri) }).catch(() => {
                  if (epoch.current === run) setMessage('草稿暂未保存在本机，请不要直接关闭。')
                })
              }}><Ionicons name="close" size={14} color="#FFFFFF" /></AppIconButton> : null}
          </View>)}
        </View> : null}
        <RepairPhotoSourceButtons cameraId="worker-intake-supplement-camera" libraryId="worker-intake-supplement-gallery"
          cameraLabel="拍摄后照" libraryLabel="从相册添加后照"
          cameraDisabled={!ready || !originalReady || busy || draft.locked || unavailable || draft.photos.length >= limit}
          libraryDisabled={!ready || !originalReady || busy || draft.locked || unavailable || draft.photos.length >= limit}
          onCamera={() => { void pick('camera') }} onLibrary={() => { void pick('gallery') }} />
        <Text style={styles.hint}>备注或后照至少填写一项。现场拍照加账号和拍摄时间；相册不加水印。</Text>
      </View>
      </> : null}
      {message ? <Text style={styles.error} accessibilityRole="alert">{message}</Text> : null}
    </ScrollView>
    {writable && !originalDenied ? <View style={styles.footer}>
      <AppButton testID="worker-intake-supplement-save" label={draft.locked ? '重试同一份补充' : '保存补充'} fullWidth loading={busy}
        disabled={!ready || !originalReady || !dirty || unavailable || (!draft.note.trim() && !draft.photos.length)} onPress={() => { void save() }} />
    </View> : null}
  </>
})

const styles = StyleSheet.create({
  scroll: { marginTop: 12, minHeight: 0, flexShrink: 1 },
  body: { gap: 12, paddingBottom: 10 },
  summary: { borderRadius: 12, padding: 10, gap: 3, backgroundColor: '#F9FAFB' },
  title: { color: '#111827', fontWeight: '800', fontSize: 15 },
  hint: { color: '#4B5563', fontSize: 13 },
  field: { gap: 7 },
  label: { color: '#374151', fontWeight: '800', fontSize: 13 },
  input: { minHeight: 72, backgroundColor: '#F9FAFB', borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB', borderRadius: 12, padding: 10, color: '#111827', textAlignVertical: 'top' },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 88, height: 76, borderRadius: 8, overflow: 'hidden', backgroundColor: '#F3F4F6' },
  image: { width: '100%', height: '100%' },
  photoCorner: { position: 'absolute', top: 0, right: 0 },
  removeVisual: { borderRadius: 20, backgroundColor: 'rgba(17,24,39,0.84)' },
  error: { color: '#991B1B', fontWeight: '600' },
  footer: { paddingTop: 10 },
})
