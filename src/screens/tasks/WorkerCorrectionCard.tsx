import React, { useEffect, useRef, useState } from 'react'
import { Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { WorkerCorrection, WorkerCorrectionPatch } from '../../lib/api'
import { uploadWorkerCorrectionPhoto, workerCorrection } from '../../lib/api'
import { deleteDraftMedia, draftFileExists, draftMimeTypeFrom, persistDraftMedia } from '../../lib/localMediaDrafts'
import { assertMediaCaptureSession } from '../../lib/mediaCaptureIdentity'
import { trustedCameraShutterTime, workerCameraCaptureEvidence } from '../../lib/trustedCameraCapture'
import { loadCorrectionDraft, removeCorrectionDraft, saveCorrectionDraft, validCameraCaptureWindow, type CorrectionDraft, type CorrectionForm as Form, type CorrectionPhoto as Photo, type CorrectionSide as PhotoSide, type CorrectionPickerIntent } from '../../lib/workerCorrectionDraft'
import { useAppRestartBlocker } from '../../lib/appRestartSafety'
import AppButton from '../../components/ui/AppButton'
import CleaningMediaImage from '../../components/CleaningMediaImage'
import AppIconButton from '../../components/ui/AppIconButton'
import RepairPhotoSourceButtons from './RepairPhotoSourceButtons'

export type InlineWorkerCorrection = {
  editing: boolean
  entry?: React.ReactNode
  openEdit?: () => void
  description?: React.ReactNode
  before?: React.ReactNode
  after?: React.ReactNode
  note?: React.ReactNode
  footer?: React.ReactNode
}

type Props = {
  token: string
  taskId: string
  userId: string
  deepCleaning?: boolean
  accessWorkTaskId?: string | null
  onSaved: (receipt: WorkerCorrection) => void
  renderInline?: (correction: InlineWorkerCorrection) => React.ReactNode
}
const limit = 16
const maxPhotoBytes = 12 * 1024 * 1024
const maxDescriptionLength = 2500

function photoIdentifier() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (segment) => {
    const random = Math.floor(Math.random() * 16)
    return (segment === 'x' ? random : (random & 3) | 8).toString(16)
  })
}

function initialForm(data: WorkerCorrection): Form {
  return {
    description: data.description,
    note: data.note,
    before: data.before_photo_urls.map((reference) => ({ reference })),
    after: data.after_photo_urls.map((reference) => ({ reference })),
  }
}

function isDifferent(photos: Photo[], originals: string[]) {
  return photos.length !== originals.length || photos.some((photo, index) => photo.reference !== originals[index] || 'localUri' in photo)
}

function failureText(error: unknown) {
  const status = (error as { status?: number } | null)?.status
  if ((error as { code?: string } | null)?.code === 'worker_correction_shutter_time_unverified') {
    return '后台无法核实这张现场照片的实际拍摄时间。请更换照片后重试，或从相册补传（不加水印）。原记录未更改。'
  }
  if (status === 413) return '所选照片超过 12 MB，请选择较小的照片。已填写的内容保留。'
  if (status === 422) return '照片未能保存。请确认更正后仍有至少一张维修后照片，再试一次。'
  if (status === 409) return '这条记录已被更新。请先核对最新内容，当前更正尚未保存。'
  if (status === 403 || status === 404) return '当前记录已不能由师傅修改，现有记录未被覆盖。请联系管理员。'
  return '未能保存；已填写的内容和照片仍在表单中，可以重试。'
}

export default function WorkerCorrectionCard({ token, taskId, userId, accessWorkTaskId, deepCleaning = false, onSaved, renderInline }: Props) {
  const insets = useSafeAreaInsets()
  const active = useRef(true)
  const requestGeneration = useRef(0)
  const busyRef = useRef(false)
  const localFiles = useRef(new Set<string>())
  const [snapshot, setSnapshot] = useState<WorkerCorrection | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)
  const [selectedPhoto, setSelectedPhoto] = useState<{ side: PhotoSide; index: number } | null>(null)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [restored, setRestored] = useState<CorrectionDraft | null>(null)
  const [storageBlocked, setStorageBlocked] = useState(false)
  const scope = { token, actorId: userId, taskId }

  function persist(value: Form, revision: string, pending?: CorrectionPickerIntent) {
    return saveCorrectionDraft(scope, { actorId: userId, taskId, revision, form: value, pending })
  }

  function changeForm(value: Form) {
    if (!snapshot) return
    setForm(value)
    const generation = requestGeneration.current
    void persist(value, snapshot.revision).catch(() => {
      if (active.current && generation === requestGeneration.current) setError('草稿未能写入，离开前请重试保存。')
    })
  }

  useAppRestartBlocker(`worker-correction:${taskId}:${userId}`, !!form, { kind: busy ? 'submitting' : 'unsaved', message: '维修更正尚未保存' })

  useEffect(() => {
    let cancelled = false
    requestGeneration.current += 1
    active.current = true
    setBusy(false)
    setForm(null)
    setSelectedPhoto(null)
    setSnapshot(null)
    setRestored(null)
    setError('')
    setUnavailable(false)
    setStorageBlocked(false)
    localFiles.current.clear()
    async function restore() {
      try {
        assertMediaCaptureSession(token, userId)
        const record = await workerCorrection(token, taskId)
        assertMediaCaptureSession(token, userId)
        if (cancelled || !record) return
        setSnapshot(record)
        try {
          const draft = await loadCorrectionDraft({ token, actorId: userId, taskId })
          if (!cancelled) setRestored(draft)
        } catch {
          if (!cancelled) setUnavailable(true)
        }
      } catch {
        if (!cancelled) setUnavailable(true)
      } finally {
        if (!cancelled) setStorageBlocked(false)
      }
    }
    setStorageBlocked(true)
    void restore()
    return () => { cancelled = true; active.current = false; requestGeneration.current += 1; busyRef.current = false }
  }, [taskId, token, userId])

  function start() {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError('')
    return true
  }

  function finish() {
    busyRef.current = false
    if (active.current) setBusy(false)
  }

  function discard() {
    if (!start()) return
    const generation = requestGeneration.current
    const files = new Set(localFiles.current)
    for (const entry of [...(restored?.form.before || []), ...(restored?.form.after || [])]) {
      if ('localUri' in entry) files.add(entry.localUri)
    }
    void removeCorrectionDraft(scope).then(() => {
      if (!active.current || generation !== requestGeneration.current) return
      for (const uri of files) deleteDraftMedia(uri)
      localFiles.current.clear()
      setRestored(null)
      setForm(null)
      setSelectedPhoto(null)
      setError('')
    }).catch(() => {
      if (active.current && generation === requestGeneration.current) setError('草稿未能清除，尚未删除照片。')
    }).finally(() => {
      if (active.current && generation === requestGeneration.current) finish()
    })
  }

  function open() {
    if (!snapshot || storageBlocked || unavailable || busyRef.current) return
    if (restored && restored.revision !== snapshot.revision) {
      Alert.alert('服务器记录已更新', '已保留原草稿。开始新更正前请先查看最新记录；旧草稿不会自动覆盖新版本。', [
        { text: '保留旧草稿', style: 'cancel' },
        { text: '放弃旧草稿', style: 'destructive', onPress: discard },
      ])
      return
    }
    const formToOpen = restored?.form || initialForm(snapshot)
    let message = ''
    if (restored?.pending) {
      const { stage, slot } = restored.pending
      message = `选择照片时页面已关闭，请重新选择维修${stage === 'before' ? '前' : '后'}第 ${slot + 1} 张。未关联其他照片。`
    }
    for (const entry of [...formToOpen.before, ...formToOpen.after]) {
      if ('localUri' in entry) {
        localFiles.current.add(entry.localUri)
        if (!entry.reference && !draftFileExists(entry.localUri)) {
          message = '草稿中有照片文件已不可用。请更换提示中的照片，再保存。'
        }
      }
    }
    setError(message)
    setSelectedPhoto(null)
    setForm(formToOpen)
  }

  function close() {
    if (busyRef.current) return
    if (renderInline) Keyboard.dismiss()
    if (form && snapshot && (form.description !== snapshot.description || form.note !== snapshot.note
      || isDifferent(form.before, snapshot.before_photo_urls) || isDifferent(form.after, snapshot.after_photo_urls))) {
      Alert.alert('放弃这次更正？', '已经提交的原记录不会改变。', [
        { text: '继续编辑', style: 'cancel' }, { text: '放弃更正', style: 'destructive', onPress: discard },
      ])
      return
    }
    discard()
  }

  async function add(side: PhotoSide, source: 'camera' | 'library', replaceIndex?: number) {
    if (!form || !snapshot || (replaceIndex === undefined && form[side].length >= limit) || !start()) return
    const generation = requestGeneration.current
    const intent: CorrectionPickerIntent = { stage: side, slot: replaceIndex ?? form[side].length, origin: source, mediaId: photoIdentifier() }
    let intentWritten = false
    try {
      assertMediaCaptureSession(token, userId)
      const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!active.current || generation !== requestGeneration.current) return
      if (!permission.granted) {
        setError(source === 'camera' ? '请先打开相机权限' : '请先打开相册权限')
        return
      }
      // Expo's cached Android result is shared across callers and carries no
      // task/actor/slot proof. Persist the intent, but never consume that result
      // after remount; restore the form and ask to reselect the exact slot.
      await persist(form, snapshot.revision, intent)
      intentWritten = true
      assertMediaCaptureSession(token, userId)
      if (!active.current || generation !== requestGeneration.current) return
      const launchedAt = Date.now()
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 1, allowsEditing: false, exif: true })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1, allowsEditing: false })
      const returnedAt = Date.now()
      if (!active.current || generation !== requestGeneration.current) return
      assertMediaCaptureSession(token, userId)
      const clearIntent = async () => {
        await persist(form, snapshot.revision)
        intentWritten = false
      }
      if (result.canceled || !result.assets[0]) { await clearIntent(); return }
      const asset = result.assets[0]
      if (asset.fileSize && asset.fileSize > maxPhotoBytes) {
        await clearIntent()
        setError('所选照片超过 12 MB，请选择较小的照片。已填写的内容保留。')
        return
      }
      const name = asset.fileName || asset.uri.split('/').pop() || 'photo.jpg'
      const mimeType = draftMimeTypeFrom(name, asset.mimeType || '', asset.uri)
      const capturedAt = source === 'camera' ? trustedCameraShutterTime(asset.exif, launchedAt, returnedAt) : null
      const cameraWindow = source === 'camera' ? { launchedAt: new Date(launchedAt).toISOString(), returnedAt: new Date(returnedAt).toISOString() } : undefined
      if (source === 'camera' && !validCameraCaptureWindow(cameraWindow)) {
        await clearIntent()
        setError('无法确认这次相机的拍摄时间范围。请重新拍摄，或从相册补传（不加水印）。')
        return
      }
      const localUri = persistDraftMedia({ dirName: 'mzstay-worker-correction', prefix: side, sourceUri: asset.uri, name, mimeType })
      localFiles.current.add(localUri)
      const photo: Photo = { localUri, name, mimeType, capturedAt, ...(cameraWindow ? { cameraWindow } : {}), ...(capturedAt ? { captureEvidence: workerCameraCaptureEvidence } : {}), mediaId: intent.mediaId, stage: side }
      const photos = [...form[side]]
      if (replaceIndex !== undefined) photos[replaceIndex] = photo
      else photos.push(photo)
      const next = { ...form, [side]: photos }
      // Persist the file URI plus stage before exposing it as a recoverable photo.
      await persist(next, snapshot.revision)
      intentWritten = false
      if (active.current && generation === requestGeneration.current) {
        setSelectedPhoto(null)
        setForm(next)
      }
    } catch {
      if (active.current && generation === requestGeneration.current) setError(intentWritten ? '这张照片未关联，已保留输入。请重选同一位置。' : '未能打开照片选择器，已保留输入。')
    } finally {
      if (generation === requestGeneration.current) finish()
    }
  }

  async function save() {
    if (!snapshot || !form || (!!snapshot.description && !form.description.trim()) || !start()) return
    if (renderInline) Keyboard.dismiss()
    const generation = requestGeneration.current
    const current = { ...form, before: [...form.before], after: [...form.after] }
    const patch: WorkerCorrectionPatch = { revision: snapshot.revision }
    try {
      assertMediaCaptureSession(token, userId)
      await persist(current, snapshot.revision)
      if ([...current.before, ...current.after].some((photo) => 'localUri' in photo && photo.capturedAt && !photo.cameraWindow && photo.captureEvidence !== workerCameraCaptureEvidence)) {
        setError('草稿中有旧的现场照片无法核实实际拍摄时间。请更换该照片，或从相册补传（不加水印）。原记录未更改。')
        return
      }
      if (current.description.trim() !== snapshot.description) patch.description = current.description.trim()
      if (current.note.trim() !== snapshot.note) patch.note = current.note.trim()
      for (const side of ['before', 'after'] as const) {
        const key = side === 'before' ? 'before_photo_urls' : 'after_photo_urls'
        if (!isDifferent(current[side], snapshot[key])) continue
        const refs: string[] = []
        for (let index = 0; index < current[side].length; index += 1) {
          if (!active.current || generation !== requestGeneration.current) return
          const photo = current[side][index]
          let reference = photo.reference
          if (!reference && 'localUri' in photo) {
            assertMediaCaptureSession(token, userId)
            if (photo.stage !== side || !draftFileExists(photo.localUri)) {
              setError(`维修${side === 'before' ? '前' : '后'}第 ${index + 1} 张照片已不可读，请更换后再保存。`)
              return
            }
            const metadata = photo.cameraWindow
              ? { origin: 'camera' as const, captured_by_user_id: userId,
                  camera_launched_at: photo.cameraWindow.launchedAt, camera_returned_at: photo.cameraWindow.returnedAt,
                  ...(photo.capturedAt ? { captured_at: photo.capturedAt } : {}) }
              : photo.capturedAt
                ? { origin: 'camera' as const, captured_at: photo.capturedAt, captured_by_user_id: userId }
                : { origin: 'gallery' as const }
            reference = await uploadWorkerCorrectionPhoto(token, taskId, { uri: photo.localUri, name: photo.name, mimeType: photo.mimeType }, {
              stage: side, media_id: photo.mediaId, ...metadata,
            })
            if (!active.current || generation !== requestGeneration.current) return
            assertMediaCaptureSession(token, userId)
            if (reference) {
              current[side][index] = { ...photo, reference }
              // Cache only the acknowledged upload. A failed business save reuses it.
              const acknowledged = { ...current, before: [...current.before], after: [...current.after] }
              setForm(acknowledged)
              await persist(acknowledged, snapshot.revision)
            }
          }
          if (!reference) throw new Error('照片上传未返回可用引用')
          refs.push(reference)
        }
        patch[key] = refs
      }
      if (Object.keys(patch).length === 1) {
        await removeCorrectionDraft(scope)
        setRestored(null)
        setForm(null)
        return
      }
      if (!active.current || generation !== requestGeneration.current) return
      assertMediaCaptureSession(token, userId)
      const receipt = await workerCorrection(token, taskId, patch)
      assertMediaCaptureSession(token, userId)
      if (!active.current || generation !== requestGeneration.current || !receipt) return
      let cleared = false
      try { await removeCorrectionDraft(scope); cleared = true } catch { /* upload and business save already received an acknowledgement */ }
      if (!active.current || generation !== requestGeneration.current) return
      assertMediaCaptureSession(token, userId)
      if (cleared) {
        for (const uri of localFiles.current) deleteDraftMedia(uri)
        localFiles.current.clear()
      }
      setSnapshot(receipt)
      setRestored(cleared ? null : { actorId: userId, taskId, revision: snapshot.revision, form: current })
      setForm(null)
      if (!cleared) setError('更正已保存，本机旧草稿尚未清除。')
      onSaved(receipt)
    } catch (failure) {
      if (active.current && generation === requestGeneration.current) {
        const status = (failure as { status?: number } | null)?.status
        if (status === 401 || status === 403 || status === 404) {
          setSnapshot(null)
          setForm(null)
          setUnavailable(true)
        }
        setError(failureText(failure))
      }
    } finally {
      if (generation === requestGeneration.current) finish()
    }
  }

  function renderPhotos(side: PhotoSide, form: Form) {
    const label = deepCleaning ? (side === 'before' ? '清洁前照片' : '清洁后照片') : (side === 'before' ? '维修前照片' : '维修后照片')
    const photos = form[side]
    const replaceIndex = selectedPhoto?.side === side && selectedPhoto.index < photos.length ? selectedPhoto.index : undefined
    const sourceDisabled = busy || (replaceIndex === undefined && photos.length >= limit)
    const canRemove = !((side === 'after' || deepCleaning) && photos.length === 1)
    return <View key={side} style={renderInline ? styles.inlinePhotos : styles.section}>
      <View style={styles.sectionTitle}>
        {!renderInline ? <Ionicons name="images-outline" size={18} color="#2563EB" /> : null}
        <Text accessibilityRole="header" style={styles.heading}>{label}（{photos.length}）</Text>
      </View>
      {photos.length ? <View style={styles.imageGrid}>
        {photos.map((photo, index) => {
          const selected = replaceIndex === index
          return <View style={styles.photoItem} key={`${photo.reference || ('localUri' in photo ? photo.localUri : '')}:${index}`}>
            <View style={styles.thumbnail}>
              <Pressable testID={`worker-correction-${side}-select-${index}`}
                accessibilityRole="button" accessibilityState={{ selected, disabled: busy }}
                accessibilityLabel={`${label}第 ${index + 1} 张`}
                accessibilityHint={selected ? '再次点按取消选中' : '点按后可用拍照或相册替换'}
                disabled={busy}
                onPress={() => { if (!busyRef.current) setSelectedPhoto(selected ? null : { side, index }) }}
                style={[styles.imageFrame, selected && styles.selectedImage]}>
                <CleaningMediaImage token={token} accessWorkTaskId={accessWorkTaskId || taskId} remoteReference={photo.reference} localUri={'localUri' in photo ? photo.localUri : undefined} style={styles.image} resizeMode="cover" />
                {selected ? <View pointerEvents="none" style={styles.selectionMark}>
                  <Ionicons name="checkmark" size={13} color="#FFFFFF" />
                </View> : null}
              </Pressable>
              {canRemove ? <AppIconButton testID={`worker-correction-${side}-remove-${index}`}
                accessibilityLabel={`移除${label}第 ${index + 1} 张`} disabled={busy}
                onPress={() => {
                  if (busyRef.current) return
                  if (selectedPhoto?.side === side) setSelectedPhoto(null)
                  changeForm({ ...form, [side]: photos.filter((_, i) => i !== index) })
                }} style={styles.removeIcon} visualStyle={styles.removeVisual}>
                <Ionicons name="close" size={14} color="#FFFFFF" />
              </AppIconButton> : null}
            </View>
            {'localUri' in photo ? <Text testID={`worker-correction-${side}-origin-${index}`} style={styles.hint}>{photo.cameraWindow ? (photo.reference ? '现场拍摄' : '现场拍摄，待核验时间') : photo.capturedAt ? (photo.captureEvidence === workerCameraCaptureEvidence ? '现场拍摄' : '拍摄时间无法核实，请重选') : '相册补传'}</Text> : null}
          </View>
        })}
      </View> : null}
      {replaceIndex !== undefined ? <Text accessibilityLiveRegion="polite" style={styles.selectedHint}>已选第 {replaceIndex + 1} 张，拍照或相册可替换。</Text>
        : photos.length ? <Text style={styles.hint}>点选照片后可替换。</Text> : <Text style={styles.hint}>暂无{label}</Text>}
      <RepairPhotoSourceButtons
        cameraId={`worker-correction-${side}-camera`} libraryId={`worker-correction-${side}-library`}
        cameraLabel={replaceIndex === undefined ? `拍照添加${label}` : `拍照替换${label}第 ${replaceIndex + 1} 张`}
        libraryLabel={replaceIndex === undefined ? `相册添加${label}` : `相册替换${label}第 ${replaceIndex + 1} 张`}
        cameraDisabled={sourceDisabled} libraryDisabled={sourceDisabled}
        onCamera={() => { void add(side, 'camera', replaceIndex) }} onLibrary={() => { void add(side, 'library', replaceIndex) }} />
    </View>
  }

  function renderFooter(form: Form, snapshot: WorkerCorrection) {
    return <>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <View style={styles.actionSlot}><AppButton testID="worker-correction-cancel" label="取消" tone="outline" fullWidth disabled={busy} onPress={close} /></View>
        <View style={styles.actionSlot}><AppButton testID="worker-correction-save" label="保存更正" fullWidth loading={busy} disabled={!!snapshot.description && !form.description.trim()} onPress={() => { void save() }} /></View>
      </View>
    </>
  }

  const unavailableMessage = unavailable ? <Text style={styles.hint}>暂时无法核实是否可更正，重新打开任务可重试。</Text> : null
  if (!snapshot || storageBlocked || unavailable) {
    return renderInline ? renderInline({ editing: false, entry: unavailableMessage }) : unavailableMessage
  }

  if (renderInline) {
    if (!form) return renderInline({
      editing: false,
      openEdit: busy ? undefined : open,
      entry: error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : undefined,
    })
    return renderInline({
      editing: true,
      entry: <Text style={styles.hint}>只更正当前记录，不改变审核状态。</Text>,
      description: <TextInput testID="worker-correction-description" accessibilityLabel="维修内容" style={styles.input}
        maxLength={maxDescriptionLength} multiline editable={!busy} value={form.description}
        onChangeText={(description) => changeForm({ ...form, description })} />,
      before: renderPhotos('before', form), after: renderPhotos('after', form),
      note: <View style={styles.field}>
        <Text style={styles.caption}>备注（可选）</Text>
        <TextInput testID="worker-correction-note" accessibilityLabel="备注" placeholder="备注" placeholderTextColor="#9CA3AF"
          style={styles.input} maxLength={maxDescriptionLength} multiline editable={!busy} value={form.note}
          onChangeText={(note) => changeForm({ ...form, note })} />
      </View>,
      footer: renderFooter(form, snapshot),
    })
  }

  return (
    <View style={styles.card}>
      {!form && error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <AppButton testID="worker-correction-open" label="更正提交内容" tone="outline" onPress={open} />
      <Modal visible={!!form} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
        {form ? <KeyboardAvoidingView style={[styles.page, { paddingTop: Math.max(16, insets.top) }]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[styles.content, { paddingBottom: Math.max(16, insets.bottom) }]}>
            <View style={styles.intro}>
              <Text accessibilityRole="header" style={styles.title}>更正提交内容</Text>
              <Text style={styles.hint}>只更正当前记录，不改变审核状态。</Text>
            </View>
            <View style={styles.section}>
              <View style={styles.sectionTitle}>
                <Ionicons name="document-text-outline" size={18} color="#2563EB" />
                <Text accessibilityRole="header" style={styles.heading}>文字说明</Text>
              </View>
              <View style={styles.field}>
                <Text style={styles.caption}>问题描述</Text>
                <TextInput testID="worker-correction-description" accessibilityLabel="问题描述" style={styles.input} maxLength={maxDescriptionLength} multiline editable={!busy} value={form.description} onChangeText={(description) => changeForm({ ...form, description })} />
              </View>
              <View style={styles.field}>
                <Text style={styles.caption}>处理说明</Text>
                <TextInput testID="worker-correction-note" accessibilityLabel="处理说明" style={styles.input} maxLength={maxDescriptionLength} multiline editable={!busy} value={form.note} onChangeText={(note) => changeForm({ ...form, note })} />
              </View>
            </View>
            {renderPhotos('before', form)}
            {renderPhotos('after', form)}
            {renderFooter(form, snapshot)}
          </ScrollView>
        </KeyboardAvoidingView> : null}
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12 },
  page: { flex: 1, backgroundColor: '#F3F4F6' },
  content: { paddingHorizontal: 16, gap: 12 },
  intro: { gap: 4, paddingVertical: 4 },
  title: { fontSize: 20, color: '#111827', fontWeight: '800' },
  caption: { color: '#374151', fontSize: 13, fontWeight: '600' },
  section: { backgroundColor: '#FFFFFF', gap: 8, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { flex: 1, color: '#111827', fontWeight: '700', fontSize: 15 },
  field: { gap: 5 },
  inlinePhotos: { gap: 8 },
  hint: { color: '#4B5563', fontSize: 13 },
  selectedHint: { color: '#1D4ED8', fontWeight: '600', fontSize: 13 },
  input: { minHeight: 64, borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 8, padding: 10, textAlignVertical: 'top', color: '#111827' },
  imageGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 },
  photoItem: { width: 104, gap: 4 },
  thumbnail: { position: 'relative' },
  imageFrame: { width: 104, height: 85, borderRadius: 8, borderWidth: 2, borderColor: 'transparent', overflow: 'hidden', backgroundColor: '#F3F4F6' },
  image: { width: '100%', height: '100%' },
  selectedImage: { borderColor: '#2563EB' },
  selectionMark: { position: 'absolute', bottom: 5, left: 5, width: 21, height: 21, borderRadius: 11, backgroundColor: '#2563EB', alignItems: 'center', justifyContent: 'center' },
  removeIcon: { position: 'absolute', top: 0, right: 0 },
  removeVisual: { borderRadius: 20, backgroundColor: 'rgba(17,24,39,0.84)' },
  actions: { flexDirection: 'row', gap: 8 },
  actionSlot: { flex: 1 },
  error: { color: '#991B1B', fontWeight: '600' },
})
