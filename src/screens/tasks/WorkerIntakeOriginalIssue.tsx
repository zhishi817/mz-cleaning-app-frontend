import React, { useEffect, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import AppButton from '../../components/ui/AppButton'
import { ApiError, loadWorkerIntakeIssueBeforeImage, loadWorkerIntakeIssueDetail, type WorkerIntakeIssueBeforePhoto, type WorkerIntakeIssueDetail } from '../../lib/api'
import { assertMediaCaptureSession } from '../../lib/mediaCaptureIdentity'

type Scope = { token: string; ownerId: string; propertyId: string; taskId: string }
function BeforeImage({ token, ownerId, taskId, propertyId, photo, ordinal }: Scope & { photo: WorkerIntakeIssueBeforePhoto; ordinal: number }) {
  const [uri, setUri] = useState('')
  const [failure, setFailure] = useState<'' | 'unavailable' | 'retry'>('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setUri('')
    setFailure('')
    void (async () => {
      try {
        assertMediaCaptureSession(token, ownerId)
        const next = await loadWorkerIntakeIssueBeforeImage(token, taskId, propertyId, photo)
        assertMediaCaptureSession(token, ownerId)
        if (active) setUri(next)
      } catch (error) {
        if (active) setFailure(error instanceof ApiError && [401, 403, 404].includes(error.status) ? 'unavailable' : 'retry')
      }
    })()
    return () => { active = false }
  }, [token, ownerId, taskId, propertyId, photo, retry])
  return <View style={styles.thumb}>
    {uri ? <Image source={{ uri }} style={styles.thumbImage} resizeMode="cover" accessibilityLabel={`原照片第 ${ordinal} 张`} onError={() => {
      setUri(''); setFailure('retry')
    }} /> : failure === 'retry' ? <AppButton label="重试照片" accessibilityLabel={`重试原照片第 ${ordinal} 张`} tone="ghost" size="compact"
      style={styles.retryPhoto} onPress={() => setRetry(value => value + 1)} /> : <Text style={styles.thumbText}>
      {failure === 'unavailable' ? '照片不可查看' : '载入原照…'}
    </Text>}
  </View>
}

export default function WorkerIntakeOriginalIssue({ token, ownerId, propertyId, taskId, deepCleaning, onStatus }: Scope & {
  deepCleaning: boolean; onStatus: (ready: boolean, denied: boolean) => void
}) {
  const [detail, setDetail] = useState<WorkerIntakeIssueDetail | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'denied' | 'error'>('loading')
  const [retry, setRetry] = useState(0)
  const [visiblePhotos, setVisiblePhotos] = useState(8)
  useEffect(() => {
    let active = true
    setVisiblePhotos(8)
    setDetail(null)
    setStatus('loading')
    onStatus(false, false)
    void (async () => {
      try {
        assertMediaCaptureSession(token, ownerId)
        const result = await loadWorkerIntakeIssueDetail(token, taskId, propertyId)
        assertMediaCaptureSession(token, ownerId)
        if (!active) return
        if (result?.id !== taskId) throw new Error('WORKER_INTAKE_ORIGINAL_MISMATCH')
        setDetail(result)
        setStatus('ready')
        onStatus(true, false)
      } catch (error) {
        if (!active) return
        const denied = error instanceof ApiError && [401, 403, 404].includes(error.status)
        setStatus(denied ? 'denied' : 'error')
        onStatus(false, denied)
      }
    })()
    return () => { active = false }
  }, [token, ownerId, propertyId, taskId, retry, onStatus])
  return <View style={styles.panel} testID="worker-intake-original">
    <View style={styles.titleRow}>
      <Text accessibilityRole="header" style={styles.title}>原问题</Text>
      <Text style={styles.hint}>只读</Text>
    </View>
    {status === 'loading' ? <Text style={styles.hint}>正在载入原描述和照片…</Text> : null}
    {status === 'denied' ? <Text accessibilityRole="alert" style={styles.hint}>这条原记录现在不可查看。</Text> : null}
    {status === 'error' ? <>
      <Text accessibilityRole="alert" style={styles.hint}>原问题暂时无法读取。</Text>
      <AppButton label="重试读取原问题" size="compact" tone="outline" style={styles.retryOriginal} onPress={() => setRetry(value => value + 1)} />
    </> : null}
    {detail ? <>
      <Text style={styles.label}>原问题描述</Text>
      <Text style={styles.description}>{detail.description?.trim() || '暂无原问题描述'}</Text>
      <Text style={styles.label}>{deepCleaning ? '清洁前照片' : '维修前照片'}（{detail.before_photos.length}）</Text>
      {detail.before_photos.length > 0 ? <View style={styles.thumbnails}>
        {detail.before_photos.slice(0, visiblePhotos).map((photo, index) => <BeforeImage key={photo.id} token={token} ownerId={ownerId}
          propertyId={propertyId} taskId={taskId} photo={photo} ordinal={index + 1} />)}
      </View> : <Text style={styles.hint}>无原始前照</Text>}
      {detail.before_photos.length > visiblePhotos ? <AppButton label="显示更多原照片" tone="outline" size="compact"
        style={styles.retryOriginal} onPress={() => setVisiblePhotos(value => value + 8)} /> : null}
    </> : null}
  </View>
}

const styles = StyleSheet.create({
  panel: { borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB', borderRadius: 12, padding: 10, gap: 6 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontWeight: '800', color: '#111827', fontSize: 15 },
  label: { color: '#374151', fontWeight: '800', fontSize: 13 },
  hint: { color: '#4B5563', fontSize: 13 },
  description: { color: '#111827', fontSize: 14 },
  thumbnails: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 96, height: 74, overflow: 'hidden', borderRadius: 8, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F3F4F6' },
  thumbImage: { width: '100%', height: '100%' },
  thumbText: { paddingHorizontal: 4, color: '#4B5563', fontSize: 12, textAlign: 'center' },
  retryPhoto: { minWidth: 78, paddingHorizontal: 4 },
  retryOriginal: { alignSelf: 'flex-start' },
})
