import React, { useEffect, useRef, useState } from 'react'
import { Image, StyleSheet, Text, View } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import AppButton from '../../components/ui/AppButton'
import AppTextInput from '../../components/ui/AppTextInput'
import { createFieldReplenishment, getFieldReplenishmentAccess } from '../../lib/api'
import { createDeepCleaningRecordId } from '../../lib/deepCleaningCompletion'
import { draftFileExists, draftMimeTypeFrom, persistDraftMedia } from '../../lib/localMediaDrafts'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from '../../lib/mediaCaptureIdentity'

type Draft = {
  operationId: string
  itemName: string
  quantity: string
  note: string
  frozen?: boolean
  photo?: { uri: string; name: string; mimeType: string; captured_by_user_id: string }
}
type Props = {
  token: string
  actorId: string
  propertyId: string
  sourceTaskId: string
  onOpenOriginal: (workTaskId: string) => void
  onSaved?: () => void
}
const fresh = (): Draft => ({ operationId: createDeepCleaningRecordId(), itemName: '', quantity: '', note: '' })

/** An extra replenishment report only; never change existing dispatched proof or expense routes. */
export default function FieldReplenishmentCard(props: Props) {
  const key = JSON.stringify([props.actorId, props.propertyId, props.sourceTaskId])
  return <ReportForm key={key} {...props} />
}

function ReportForm({ token, actorId, propertyId, sourceTaskId, onOpenOriginal, onSaved }: Props) {
  const storageKey = `field-replenishment:${JSON.stringify([propertyId, sourceTaskId])}`
  const [opened, setOpened] = useState(false)
  const [ready, setReady] = useState(false)
  const [draft, setDraft] = useState<Draft>(fresh)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [originalId, setOriginalId] = useState('')
  const ongoing = useRef(false)

  useEffect(() => {
    if (!opened) return
    let active = true
    setReady(false)
    try {
      assertMediaCaptureSession(token, actorId)
      void getOwnedMediaJson<Draft>(storageKey).then(saved => {
        assertMediaCaptureSession(token, actorId)
        if (!active) return
        if (saved?.operationId && (!saved.photo || saved.photo.captured_by_user_id === actorId)) setDraft(saved)
        setReady(true)
      }).catch(() => { if (active) setMessage('暂时无法读取本机草稿。请使用原账号重新打开。') })
    } catch { setMessage('请使用原账号重新打开。') }
    return () => { active = false }
  }, [actorId, opened, storageKey, token])

  async function exclusive(fn: () => Promise<void>) {
    if (ongoing.current || !ready) return
    ongoing.current = true
    setBusy(true)
    setMessage('')
    try {
      assertMediaCaptureSession(token, actorId)
      await fn()
    } catch (error: any) {
      const status = Number(error?.status || 0)
      setMessage(status === 403 || status === 401 ? '当前账号无法从这张任务登记。草稿和照片已保留。'
        : status === 409 ? '原任务或提交内容已变化。草稿和照片已保留，请先核对。'
          : '暂时未能完成操作，已保留现有资料，请重试。')
    } finally {
      ongoing.current = false
      setBusy(false)
    }
  }

  async function restoreOriginal() {
    const existing = await getFieldReplenishmentAccess(token, { propertyId, sourceTaskId, itemName: draft.itemName })
    assertMediaCaptureSession(token, actorId)
    setOriginalId(existing.existing_work_task_id || '')
    if (existing.existing_work_task_id) {
      setMessage(`已匹配到原补货任务${existing.existing_quantity ? `（原数量 ${existing.existing_quantity}）` : ''}。请在原任务登记，避免重复新增。`)
      return true
    }
    if (existing.blocked_by_existing) {
      setMessage('已有同品项待补记录，但不能确认是你的原任务。资料已保留，请先核对。')
      return true
    }
    return false
  }

  function capture(kind: 'camera' | 'gallery') {
    void exclusive(async () => {
      const permission = kind === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!permission.granted && permission.status !== 'granted') { setMessage('未获得照片权限，可改用拍照或相册。'); return }
      const options = { mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 1, allowsEditing: false }
      const image = kind === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
      if (image.canceled || !image.assets?.length) return
      assertMediaCaptureSession(token, actorId)
      const asset = image.assets[0]
      const name = asset.fileName || 'replenishment.jpg'
      const mimeType = draftMimeTypeFrom(name, asset.mimeType || '', asset.uri)
      const uri = persistDraftMedia({ dirName: 'mzstay-field-replenishment', prefix: 'proof', sourceUri: asset.uri, name, mimeType })
      const next = { ...draft, photo: { uri, name, mimeType, captured_by_user_id: actorId } }
      await setOwnedMediaJson(storageKey, next)
      setDraft(next)
    })
  }

  function submit() {
    void exclusive(async () => {
      if (!draft.itemName.trim() || !/^[1-9][0-9]{0,3}$/.test(draft.quantity.trim())) {
        setMessage('请填写品项和实际补充的整数数量。'); return
      }
      await setOwnedMediaJson(storageKey, draft)
      if (!draft.frozen && await restoreOriginal()) return
      if (!draft.photo || !draftFileExists(draft.photo.uri) || draft.photo.captured_by_user_id !== actorId) {
        setMessage('请补一张现场凭证照片。'); return
      }
      const next = { ...draft, frozen: true }
      await setOwnedMediaJson(storageKey, next)
      setDraft(next)
      assertMediaCaptureSession(token, actorId)
      let receipt: Awaited<ReturnType<typeof createFieldReplenishment>>
      try {
        receipt = await createFieldReplenishment(token, {
          propertyId, sourceTaskId, itemName: draft.itemName,
          quantity: Number(draft.quantity), note: draft.note, operationId: draft.operationId,
        }, draft.photo)
      } catch (error: any) {
        // A known original conflict is returned before photo storage or record creation.
        // Reveal the original instead of keeping an impossible same-request retry locked.
        if (error?.code !== 'field_replenishment_original_required') throw error
        assertMediaCaptureSession(token, actorId)
        const unsubmitted = { ...draft, frozen: false }
        await setOwnedMediaJson(storageKey, unsubmitted)
        setDraft(unsubmitted)
        if (!await restoreOriginal()) setMessage('原任务刚刚变化了，资料已保留，请核对后再登记。')
        return
      }
      assertMediaCaptureSession(token, actorId)
      if (receipt.status !== 'replaced') throw new Error('invalid receipt')
      await removeOwnedMediaJson(storageKey)
      setDraft(fresh())
      setOpened(false)
      setMessage('日用品补充已登记。')
      onSaved?.()
    })
  }

  function change(field: 'itemName' | 'quantity' | 'note', value: string) {
    setDraft(previous => ({ ...previous, [field]: value }))
    setOriginalId('')
  }

  return (
    <View style={styles.card}>
      <AppButton tone="outline" fullWidth label={opened ? '收起补充登记' : '登记已补日用品'} disabled={busy}
        onPress={() => {
          if (!opened) { setOpened(true); setMessage(''); return }
          void exclusive(async () => { await setOwnedMediaJson(storageKey, draft); setOpened(false) })
        }} />
      {opened && ready ? <>
        <Text style={styles.hint}>只登记这次由你本人补充的品项。已有单就补回原任务，不重复建单。</Text>
        <AppTextInput accessibilityLabel="补充品项" placeholder="例如：洗手液" value={draft.itemName} maxLength={160}
          editable={!busy && !draft.frozen} onChangeText={value => change('itemName', value)} />
        <AppTextInput accessibilityLabel="实际数量" placeholder="实际补充数量" value={draft.quantity} maxLength={4} keyboardType="number-pad"
          editable={!busy && !draft.frozen} onChangeText={value => change('quantity', value)} />
        <AppTextInput accessibilityLabel="补充备注" placeholder="备注（选填）" value={draft.note} maxLength={2000}
          editable={!busy && !draft.frozen} onChangeText={value => change('note', value)} />
        {draft.photo ? <Image accessible accessibilityLabel="凭证照片已保留" source={{ uri: draft.photo.uri }} style={styles.thumbnail} /> : null}
        {!draft.frozen ? <View style={styles.photoActions}>
          <AppButton label="拍照" tone="outline" size="compact" disabled={busy} onPress={() => capture('camera')} />
          <AppButton label="相册" tone="outline" size="compact" disabled={busy} onPress={() => capture('gallery')} />
        </View> : <Text style={styles.hint}>继续重试同一次登记，避免重复新增。</Text>}
        {originalId ? <AppButton fullWidth label="打开原补货任务" disabled={busy} onPress={() => onOpenOriginal(originalId)} /> :
          <AppButton fullWidth label={draft.frozen ? '重试同一登记' : '核对并登记'} loading={busy} onPress={submit} />}
      </> : null}
      {message ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{message}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { gap: 10 },
  hint: { color: '#4B5563', fontSize: 14, lineHeight: 20 },
  thumbnail: { width: 80, height: 80, borderRadius: 7 },
  photoActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
})
