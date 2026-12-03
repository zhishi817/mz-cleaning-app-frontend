import AsyncStorage from '@react-native-async-storage/async-storage'
import { renderHook } from '@testing-library/react-native'
import { clearMediaCaptureSession, setMediaCaptureSession } from './mediaCaptureIdentity'
import { remove, setJson } from './storage'
import { listInspectionPanelDraftRecoverySnapshots } from './inspectionPanelDraftRecovery'
import {
  __resetAppRestartSafetyForTests,
  checkAppRestartSafety,
  notifyAppRestartSafetyStateChanged,
  releaseAppRestartReservation,
  reserveAppRestart,
  setAppRestartBlocker,
  useAppRestartBlocker,
} from './appRestartSafety'

jest.mock('./inspectionPanelDraftRecovery', () => ({
  listInspectionPanelDraftRecoverySnapshots: jest.fn(async () => []),
}))

beforeEach(async () => {
  clearMediaCaptureSession()
  __resetAppRestartSafetyForTests()
  await AsyncStorage.clear()
})

test('运行时未保存输入会阻止重启，清除后重新核对即可放行', async () => {
  setAppRestartBlocker('screen:edit', { kind: 'unsaved', message: '有未保存输入' })
  const blocked = await checkAppRestartSafety()
  expect(blocked.safe).toBe(false)
  expect(blocked.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'unsaved' })]))

  setAppRestartBlocker('screen:edit', null)
  expect((await checkAppRestartSafety()).safe).toBe(true)
})

test('未完成上传队列和本地照片草稿会阻止重启，已完成队列不会误拦截', async () => {
  await AsyncStorage.setItem('mzstay.inspection_media_queue.v1', JSON.stringify([
    { upload_status: 'uploaded', business_saved: true },
    { upload_status: 'failed_retryable', business_saved: false },
  ]))
  await AsyncStorage.setItem('mzstay.maintenance_completion_photo_draft.v1:user:task', JSON.stringify({
    photos: [{ media_id: 'photo-1', local_uri: 'file:///draft.jpg' }],
  }))

  const result = await checkAppRestartSafety()
  expect(result.safe).toBe(false)
  expect(result.blockers.map((item) => item.kind)).toEqual(expect.arrayContaining(['uploading', 'unsaved']))

  await AsyncStorage.setItem('mzstay.inspection_media_queue.v1', JSON.stringify([
    { upload_status: 'uploaded', business_saved: true },
  ]))
  await AsyncStorage.removeItem('mzstay.maintenance_completion_photo_draft.v1:user:task')
  notifyAppRestartSafetyStateChanged()
  expect((await checkAppRestartSafety()).safe).toBe(true)
})

test('页面卸载后仍扫描检查提交后的问题照片草稿', async () => {
  await AsyncStorage.setItem('mzstay.inspection_post_submit_issue_draft.v1:inspection-1', JSON.stringify({
    photos: [{ local_uri: 'file:///inspection-issue.jpg' }],
    note: '浴室仍需处理',
  }))

  const result = await checkAppRestartSafety()
  expect(result.safe).toBe(false)
  expect(result.blockers).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'unsaved', message: '检查后补充问题：有未完成的本地草稿' }),
  ]))
})

test('损坏的相关队列记录会失败关闭而不是冒险重启', async () => {
  await AsyncStorage.setItem('mzstay.key_upload_queue.v2', '{bad-json')
  const result = await checkAppRestartSafety()
  expect(result.safe).toBe(false)
  expect(result.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'storage_error' })]))
})

test('最终检查后的状态变化会使重启预约失效，且预约不能重复', async () => {
  const safe = await checkAppRestartSafety()
  expect(safe.safe).toBe(true)
  setAppRestartBlocker('late-upload', { kind: 'uploading', message: '上传刚刚开始' })
  expect(reserveAppRestart(safe.generation)).toBeNull()

  setAppRestartBlocker('late-upload', null)
  const refreshed = await checkAppRestartSafety()
  const token = reserveAppRestart(refreshed.generation)
  expect(token).not.toBeNull()
  expect(reserveAppRestart(refreshed.generation)).toBeNull()
  releaseAppRestartReservation(token)
  expect(reserveAppRestart(refreshed.generation)).not.toBeNull()
})


const inspectionKey = 'mzstay.media_owner.v1:user-a:mzstay.inspection_panel_draft.v2:inspection-123'
const emptyInspection = {
  task_id: 'inspection-123', captured_by_user_id: 'user-a', updated_at: '2026-12-03T00:00:00.000Z',
  property_code: 'DEV101', room_photo_requirement: 'required', restock: [],
  restock_confirmed_sufficient: false, cleaning_issue: [],
  room_photos: { living: [], sofa: [], bedroom: [], kitchen: [], bathroom: [], balcony: [] },
}

test('opening a clean inspection and persisting only its normalized scaffold does not block', async () => {
  setMediaCaptureSession('user-a', 'test-session')
  await setJson(inspectionKey, emptyInspection)
  expect((await checkAppRestartSafety()).safe).toBe(true)
  expect(await AsyncStorage.getItem(inspectionKey)).not.toBeNull()
})

test.each(['persisted draft', 'recovery snapshot'])('guest-arrival confirmation alone is protected in the %s', async (source) => {
  setMediaCaptureSession('user-a', 'test-session')
  const confirmed = { ...emptyInspection, room_photo_requirement: 'guest_arrival_confirmed' }
  if (source === 'persisted draft') {
    await setJson(inspectionKey, confirmed)
  } else {
    jest.mocked(listInspectionPanelDraftRecoverySnapshots).mockResolvedValueOnce([{
      version: 1,
      task_id: 'mzstay.media_owner.v1:user-a:inspection-123',
      saved_at: confirmed.updated_at,
      draft: confirmed,
    }])
  }
  expect(await checkAppRestartSafety()).toMatchObject({
    safe: false,
    blockers: [{
      kind: 'unsaved', message: '检查与补充 · 房号 DEV101：有未提交草稿',
      destination: { screen: 'inspection', taskId: 'inspection-123', ownerId: 'user-a' },
    }],
  })
})

test.each([
  { room_photos: { ...emptyInspection.room_photos, kitchen: [{ id: 'photo-1', local_uri: 'file:///dev-photo.jpg' }] } },
  { restock_confirmed_sufficient: true },
  { restock: [{ item_id: 'dev-item', note: 'unfinished' }] },
  { new_version_work: { content: 'unrecognized' } },
])('an actual or unknown inspection change blocks and gives exact own task; cancel removes the blocker', async (patch) => {
  setMediaCaptureSession('user-a', 'test-session')
  await setJson(inspectionKey, { ...emptyInspection, ...patch })
  expect(await checkAppRestartSafety()).toMatchObject({
    safe: false,
    blockers: [{
      kind: 'unsaved', message: '检查与补充 · 房号 DEV101：有未提交草稿',
      destination: { screen: 'inspection', taskId: 'inspection-123', ownerId: 'user-a' },
    }],
  })
  await remove(inspectionKey)
  expect((await checkAppRestartSafety()).safe).toBe(true)
})

test('other account remains protected but room and route are never disclosed', async () => {
  setMediaCaptureSession('user-b', 'test-session')
  await setJson(inspectionKey, { ...emptyInspection, restock_confirmed_sufficient: true })
  const result = await checkAppRestartSafety()
  expect(result.blockers).toEqual([{ kind: 'unsaved', message: '本机有其他账号的未完成草稿，请使用原账号处理' }])
  expect(JSON.stringify(result)).not.toContain('DEV101')
  expect(JSON.stringify(result)).not.toContain('inspection-123')
})

test('owned media upload still blocks at transport-complete but business-not-saved; saved then permits restart', async () => {
  setMediaCaptureSession('user-a', 'test-session')
  const key = 'mzstay.media_owner.v1:user-a:mzstay.inspection_media_queue.v1'
  await setJson(key, [{ upload_status: 'uploaded', business_saved: false }])
  expect(await checkAppRestartSafety()).toMatchObject({ safe: false, blockers: [{ kind: 'uploading' }] })
  await setJson(key, [{ upload_status: 'uploaded', business_saved: true }])
  expect((await checkAppRestartSafety()).safe).toBe(true)
})

test('starting a draft write invalidates an already scanned generation before storage finishes', async () => {
  const before = await checkAppRestartSafety()
  const write = setJson(inspectionKey, { ...emptyInspection, restock_confirmed_sufficient: true })
  expect(reserveAppRestart(before.generation)).toBeNull()
  await write
  expect((await checkAppRestartSafety()).safe).toBe(false)
})

test('unknown photo index data with an empty photos array remains protected', async () => {
  await setJson('mzstay.maintenance_completion_photo_draft.v1:user:task', { photos: [], pending_request: 'unfinished' })
  expect((await checkAppRestartSafety()).safe).toBe(false)
})


test('a separate screen instance cannot clear the still-active blocker', async () => {
  const blocker = { kind: 'unsaved' as const, message: '表单仍有内容' }
  const one = renderHook(() => useAppRestartBlocker('same-screen', true, blocker))
  const two = renderHook(() => useAppRestartBlocker('same-screen', true, blocker))
  two.unmount()
  expect((await checkAppRestartSafety()).safe).toBe(false)
  one.unmount()
  expect((await checkAppRestartSafety()).safe).toBe(true)
})
