import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import RepairPhotoSourceButtons from './RepairPhotoSourceButtons'
import { appendRepairBeforePhoto, canAppendRepairBeforePhoto, type RepairBeforePhotoOrigin } from '../../lib/api'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from '../../lib/mediaCaptureIdentity'
import { deleteDraftMedia, draftFileExists, draftMimeTypeFrom, persistDraftMedia } from '../../lib/localMediaDrafts'
import { validCameraCaptureWindow, type CameraCaptureWindow } from '../../lib/workerCorrectionDraft'
import { useAppRestartBlocker } from '../../lib/appRestartSafety'

type Draft = { actorId: string; taskId: string; uri: string; name: string; mimeType: string; mediaId: string; origin?: 'camera' | 'gallery'; cameraWindow?: CameraCaptureWindow }
type Props = { token: string; userId: string; taskId: string; onSaved: (photos: string[]) => void }

const localFolder = 'mzstay-repair-before'
const activeRepairs = new Set<string>()
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
  const value = Math.floor(Math.random() * 16)
  return (char === 'x' ? value : (value & 3) | 8).toString(16)
})

export default function RepairBeforeGallery({ token, taskId, userId, onSaved }: Props) {
  const [allowed, setAllowed] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const generation = useRef(0)
  const key = `repair-before.v1:${encodeURIComponent(taskId)}`
  const scope = JSON.stringify([userId, taskId])
  useAppRestartBlocker(`repair-before:${taskId}:${userId}`, busy, { kind: 'submitting', message: '维修前照片正在保存' })
  useEffect(() => {
    let cancelled = false
    generation.current++
    setAllowed(false)
    setDraft(null)
    setBusy(false)
    setMessage('')
    void (async () => {
      try {
        assertMediaCaptureSession(token, userId)
        if (!await canAppendRepairBeforePhoto(token, taskId)) return
        assertMediaCaptureSession(token, userId)
        const saved = await getOwnedMediaJson<Draft>(key)
        assertMediaCaptureSession(token, userId)
        if (cancelled) return
        if (saved?.actorId === userId && saved.taskId === taskId && typeof saved.name === 'string' && typeof saved.mimeType === 'string'
          && (saved.origin === undefined || saved.origin === 'gallery' || (saved.origin === 'camera' && validCameraCaptureWindow(saved.cameraWindow)))
          && /^file:\/\/[^?#]*\/mzstay-repair-before\/before-[^/?#]+$/.test(saved.uri) && /^[0-9a-f-]{36}$/.test(saved.mediaId)) {
          setDraft(saved)
          setMessage('上次的照片尚未确认保存。')
        }
        setAllowed(true)
      } catch { /* No upload affordance without a verified active assignment. */ }
    })()
    return () => { cancelled = true; generation.current++ }
  }, [key, taskId, token, userId])

  async function selectOrRetry(origin: 'camera' | 'gallery') {
    if (activeRepairs.has(scope)) {
      setMessage('仍在处理刚才的补传，请稍后刷新。')
      return
    }
    const request = generation.current
    const isCurrent = () => generation.current === request
    activeRepairs.add(scope)
    setBusy(true)
    setMessage('')
    let current = draft
    if (current && (current.origin || 'gallery') !== origin) {
      activeRepairs.delete(scope)
      setBusy(false)
      return
    }
    try {
      assertMediaCaptureSession(token, userId)
      if (!current) {
        if (origin === 'camera') {
          const permission = await ImagePicker.requestCameraPermissionsAsync()
          if (!isCurrent()) return
          assertMediaCaptureSession(token, userId)
          if (!permission.granted) { setMessage('请允许相机权限，或从相册选择。'); return }
        }
        const launchedAt = new Date().toISOString()
        const picked = origin === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images', quality: 1, allowsEditing: false, exif: true })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1, allowsEditing: false })
        const cameraWindow = origin === 'camera' ? { launchedAt, returnedAt: new Date().toISOString() } : undefined
        if (!isCurrent() || picked.canceled || !picked.assets[0]) return
        assertMediaCaptureSession(token, userId)
        if (origin === 'camera' && !validCameraCaptureWindow(cameraWindow)) {
          setMessage('无法确认拍摄时间范围，请重新拍照或从相册选择。')
          return
        }
        const asset = picked.assets[0]
        if (asset.fileSize && asset.fileSize > 12 * 1024 * 1024) {
          setMessage('请选择小于 12 MB 的照片。')
          return
        }
        const name = asset.fileName || 'repair-before.jpg'
        const mimeType = draftMimeTypeFrom(name, asset.mimeType || '', asset.uri)
        const uri = persistDraftMedia({ dirName: localFolder, prefix: 'before', sourceUri: asset.uri, name, mimeType })
        current = { actorId: userId, taskId, uri, name, mimeType, mediaId: uuid(), origin, ...(cameraWindow ? { cameraWindow } : {}) }
        try { await setOwnedMediaJson(key, current) } catch (error) { deleteDraftMedia(uri); throw error }
        if (isCurrent()) setDraft(current)
      }
      assertMediaCaptureSession(token, userId)
      if (!isCurrent()) return
      if (!draftFileExists(current.uri)) {
        await removeOwnedMediaJson(key)
        if (!isCurrent()) return
        setDraft(null)
        setMessage('本机找不到尚未确认的照片，请先刷新任务查看已保存照片，再重新选择。')
        return
      }
      const evidence: RepairBeforePhotoOrigin = current.origin === 'camera' && current.cameraWindow
        ? { origin: 'camera', captured_by_user_id: userId, camera_launched_at: current.cameraWindow.launchedAt, camera_returned_at: current.cameraWindow.returnedAt }
        : { origin: 'gallery' }
      const photos = await appendRepairBeforePhoto(token, taskId, current, current.mediaId, evidence)
      assertMediaCaptureSession(token, userId)
      // A successful acknowledgement may arrive after the section collapses. The owner
      // guard above binds this update to the same signed-in task.
      onSaved(photos)
      await removeOwnedMediaJson(key)
      deleteDraftMedia(current.uri)
      if (!isCurrent()) return
      setDraft(null)
      setMessage('已补传维修前照片。')
    } catch (error) {
      if (isCurrent() && current?.origin === 'camera'
        && ['repair_before_shutter_time_unverified', 'repair_before_photo_invalid'].includes(String((error as any)?.code))) {
        try {
          assertMediaCaptureSession(token, userId)
          await removeOwnedMediaJson(key)
          deleteDraftMedia(current.uri)
          if (!isCurrent()) return
          setDraft(null)
          setMessage('这张照片未保存：未能确认实际拍摄时间。请重拍，或从相册上传（不加水印）。')
          return
        } catch { /* Preserve the draft when local removal is uncertain. */ }
      }
      if (isCurrent()) setMessage(current ? '暂未确认保存，照片保留，可重试。' : '未能读取照片，请重新选择。')
    } finally {
      activeRepairs.delete(scope)
      if (isCurrent()) setBusy(false)
    }
  }

  if (!allowed) return null
  return <View style={styles.row}>
    <RepairPhotoSourceButtons cameraId="repair-before-camera" libraryId="repair-before-gallery"
      cameraLabel={draft?.origin === 'camera' ? '重试拍照补传维修前照片' : '拍照补传维修前照片'}
      libraryLabel={draft && draft.origin !== 'camera' ? '重试补传维修前照片' : '从相册补传维修前照片'}
      cameraDisabled={busy || !!draft && draft.origin !== 'camera'}
      libraryDisabled={busy || draft?.origin === 'camera'}
      onCamera={() => { void selectOrRetry('camera') }}
      onLibrary={() => { void selectOrRetry('gallery') }} />
    {message ? <Text style={styles.message}>{message}</Text> : null}
  </View>
}

const styles = StyleSheet.create({
  row: { gap: 6 },
  message: { color: '#4B5563', fontSize: 13 },
})
