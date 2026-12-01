import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import * as ImagePicker from 'expo-image-picker'
import { uploadWorkerCorrectionPhoto, workerCorrection, type WorkerCorrection } from '../../lib/api'
import { draftFileExists, draftMimeTypeFrom, persistDraftMedia } from '../../lib/localMediaDrafts'
import WorkerCorrectionCard from './WorkerCorrectionCard'

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  getPendingResultAsync: jest.fn(),
}))
jest.mock('../../lib/api', () => ({ workerCorrection: jest.fn(), uploadWorkerCorrectionPhoto: jest.fn() }))
jest.mock('../../lib/localMediaDrafts', () => ({
  persistDraftMedia: jest.fn(), draftFileExists: jest.fn(), draftMimeTypeFrom: jest.fn(() => 'image/jpeg'), deleteDraftMedia: jest.fn(),
}))
const mockDrafts = new Map<string, unknown>()
let mockActor = 'u1'
const mockRead = jest.fn()
jest.mock('../../lib/mediaCaptureIdentity', () => ({
  assertMediaCaptureSession(token: string, actor: string) {
    if (token !== 'test-token' || actor !== mockActor) throw new Error('session changed')
  },
  async getOwnedMediaJson(key: string) {
    mockRead(key)
    return mockDrafts.get(`${mockActor}:${key}`) || null
  },
  async setOwnedMediaJson(key: string, value: unknown) { mockDrafts.set(`${mockActor}:${key}`, JSON.parse(JSON.stringify(value))) },
  async removeOwnedMediaJson(key: string) { mockDrafts.delete(`${mockActor}:${key}`) },
}))
jest.mock('../../lib/appRestartSafety', () => ({ useAppRestartBlocker: jest.fn() }))
jest.mock('../../components/CleaningMediaImage', () => () => null)
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}))

const call = jest.mocked(workerCorrection)
const upload = jest.mocked(uploadWorkerCorrectionPhoto)
const base: WorkerCorrection = {
  revision: 'r1', description: '原来描述', note: '维修说明', before_photo_urls: ['before1', 'before2'], after_photo_urls: ['after1'],
}
const granted = { granted: true } as Awaited<ReturnType<typeof ImagePicker.requestCameraPermissionsAsync>>
const picked = { canceled: false, assets: [{ uri: 'file:///original.jpg', fileName: 'original.jpg', mimeType: 'image/jpeg', width: 10, height: 10 }] } as const

beforeEach(() => {
  jest.resetAllMocks()
  mockDrafts.clear()
  mockActor = 'u1'
  jest.mocked(draftFileExists).mockReturnValue(true)
  jest.mocked(draftMimeTypeFrom).mockReturnValue("image/jpeg")
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue(granted)
  jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue(granted)
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue(picked as unknown as ImagePicker.ImagePickerResult)
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue(picked as unknown as ImagePicker.ImagePickerResult)
  jest.mocked(persistDraftMedia).mockImplementation(({ prefix }) => `file:///private/mzstay-worker-correction/${prefix}-draft.jpg`)
})

function setup(userId = 'u1', taskId = 'task1', deepCleaning = false) {
  const onSaved = jest.fn()
  return { ...render(<WorkerCorrectionCard taskId={taskId} userId={userId} token="test-token" onSaved={onSaved} deepCleaning={deepCleaning} />), onSaved }
}

test('displays no edit affordance without server capability', async () => {
  call.mockResolvedValueOnce(null)
  const ui = setup()
  await waitFor(() => expect(call).toHaveBeenCalledWith('test-token', 'task1'))
  expect(ui.queryByTestId('worker-correction-open')).toBeNull()
})

test('updates only modified description and never sends status or existing media', async () => {
  call.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, revision: 'r2', description: '更正描述' })
  const ui = setup()
  fireEvent.press(await ui.findByTestId('worker-correction-open'))
  fireEvent.changeText(ui.getByTestId('worker-correction-description'), '更正描述')
  fireEvent.press(ui.getByTestId('worker-correction-save'))
  await waitFor(() => expect(ui.onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 'r2', description: '更正描述' })))
  expect(call).toHaveBeenLastCalledWith('test-token', 'task1', { revision: 'r1', description: '更正描述' })
  expect(upload).not.toHaveBeenCalled()
})

test('replaces just one before photo, preserves others, and reuses upload when saving fails', async () => {
  call.mockResolvedValueOnce(base).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...base, revision: 'r2', before_photo_urls: ['new-before', 'before2'] })
  upload.mockResolvedValueOnce('new-before')
  const ui = setup()
  fireEvent.press(await ui.findByTestId('worker-correction-open'))
  fireEvent.press(ui.getByTestId('worker-correction-before-select-0'))
  fireEvent.press(ui.getByTestId('worker-correction-before-library'))
  expect((await ui.findByTestId('worker-correction-before-origin-0')).props.children).toBe('相册补传')
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalled())
  fireEvent.press(ui.getByTestId('worker-correction-save'))
  await ui.findByRole('alert')
  expect(upload).toHaveBeenCalledWith('test-token', 'task1', expect.anything(), {
    stage: 'before', origin: 'gallery', media_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
  })
  expect(call).toHaveBeenLastCalledWith('test-token', 'task1', { revision: 'r1', before_photo_urls: ['new-before', 'before2'] })
  fireEvent.press(ui.getByTestId('worker-correction-save'))
  await waitFor(() => expect(ui.onSaved).toHaveBeenCalled())
  expect(upload).toHaveBeenCalledTimes(1)
})

test('uses the same two source labels in both groups and removes before photos through the thumbnail corner icon', async () => {
  call.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, revision: 'r2', before_photo_urls: ['before2'] })
  const ui = setup()
  fireEvent.press(await ui.findByTestId('worker-correction-open'))
  expect(ui.getAllByText('拍照')).toHaveLength(2)
  expect(ui.getAllByText('相册')).toHaveLength(2)
  expect(ui.queryByText('移除第 1 张')).toBeNull()
  expect(ui.queryByTestId('worker-correction-after-remove-0')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-correction-before-select-1'))
  expect(ui.getByText('已选第 2 张，拍照或相册可替换。')).toBeTruthy()
  fireEvent.press(ui.getByLabelText('移除维修前照片第 1 张'))
  expect(ui.queryByText('已选第 2 张，拍照或相册可替换。')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-correction-save'))
  await waitFor(() => expect(ui.onSaved).toHaveBeenCalled())
  expect(call).toHaveBeenLastCalledWith('test-token', 'task1', { revision: 'r1', before_photo_urls: ['before2'] })
})

test('replaces the last required after photo in place without any dedicated replacement button', async () => {
  call.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, revision: 'r2', after_photo_urls: ['new-after'] })
  upload.mockResolvedValueOnce('new-after')
  const ui = setup()
  fireEvent.press(await ui.findByTestId('worker-correction-open'))
  expect(ui.queryByTestId('worker-correction-after-remove-0')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-correction-after-select-0'))
  expect(ui.getByTestId('worker-correction-after-select-0').props.accessibilityState.selected).toBe(true)
  expect(ui.getByText('已选第 1 张，拍照或相册可替换。')).toBeTruthy()
  fireEvent.press(ui.getByLabelText('相册替换维修后照片第 1 张'))
  await ui.findByTestId('worker-correction-after-origin-0')
  expect(ui.queryByText('已选第 1 张，拍照或相册可替换。')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-correction-save'))
  await waitFor(() => expect(ui.onSaved).toHaveBeenCalled())
  expect(call).toHaveBeenLastCalledWith('test-token', 'task1', { revision: 'r1', after_photo_urls: ['new-after'] })
})

test('keeps deep-clean labels and protects the last photo in both required stages', async () => {
  call.mockResolvedValueOnce({ ...base, before_photo_urls: ['before1'] })
  const ui = setup('u1', 'task1', true)
  fireEvent.press(await ui.findByTestId('worker-correction-open'))
  expect(ui.getByText('清洁前照片（1）')).toBeTruthy()
  expect(ui.getByText('清洁后照片（1）')).toBeTruthy()
  expect(ui.queryByTestId('worker-correction-before-remove-0')).toBeNull()
  expect(ui.queryByTestId('worker-correction-after-remove-0')).toBeNull()
  expect(ui.getByLabelText('拍照添加清洁前照片')).toBeTruthy()
  expect(ui.getByLabelText('相册添加清洁后照片')).toBeTruthy()
})

test('direct camera sends matching account and explicit original shutter time', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-22T01:00:00.000Z'))
  jest.mocked(ImagePicker.launchCameraAsync).mockImplementationOnce(async () => {
    clock.mockReturnValue(Date.parse('2026-11-22T01:00:05.000Z'))
    return { canceled: false, assets: [{ ...picked.assets[0], exif: { DateTimeOriginal: '2026:11:22 12:00:02', OffsetTimeOriginal: '+11:00' } }] } as ImagePicker.ImagePickerResult
  })
  call.mockResolvedValueOnce(base).mockResolvedValueOnce({ ...base, revision: 'r2', after_photo_urls: ['after1', 'new-after'] })
  upload.mockResolvedValueOnce('new-after')
  const ui = setup()
  try {
    fireEvent.press(await ui.findByTestId('worker-correction-open'))
    fireEvent.press(ui.getByTestId('worker-correction-after-camera'))
    await ui.findByText('现场拍摄，待核验时间', { exact: true })
    fireEvent.press(ui.getByTestId('worker-correction-save'))
    await waitFor(() => expect(ui.onSaved).toHaveBeenCalled())
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({ exif: true, quality: 1 }))
    expect(upload).toHaveBeenCalledWith('test-token', 'task1', expect.anything(), {
      stage: 'after', origin: 'camera', media_id: expect.any(String), captured_at: '2026-11-22T01:00:02.000Z', captured_by_user_id: 'u1',
      camera_launched_at: '2026-11-22T01:00:00.000Z', camera_returned_at: '2026-11-22T01:00:05.000Z',
    })
    expect(call).toHaveBeenLastCalledWith('test-token', 'task1', { revision: 'r1', after_photo_urls: ['after1', 'new-after'] })
  } finally {
    clock.mockRestore()
  }
})

test('direct camera without JS offset retries as the same pending camera, never callback time or gallery', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-22T01:00:00.000Z'))
  jest.mocked(ImagePicker.launchCameraAsync).mockImplementationOnce(async () => {
    clock.mockReturnValue(Date.parse('2026-11-22T01:00:05.000Z'))
    return { canceled: false, assets: [{ ...picked.assets[0], exif: { DateTimeOriginal: '2026:11:22 12:00:02' } }] } as ImagePicker.ImagePickerResult
  })
  call.mockResolvedValueOnce(base).mockResolvedValueOnce(base)
    .mockResolvedValueOnce({ ...base, revision: 'r2', after_photo_urls: ['after1', 'verified-original'] })
  upload.mockRejectedValueOnce(new Error('lost upload reply')).mockResolvedValueOnce('verified-original')
  const ui = setup()
  try {
    fireEvent.press(await ui.findByTestId('worker-correction-open'))
    fireEvent.press(ui.getByTestId('worker-correction-after-camera'))
    expect(await ui.findByText('现场拍摄，待核验时间')).toBeTruthy()
    fireEvent.press(ui.getByTestId('worker-correction-save'))
    await ui.findByRole('alert')
    const fields = upload.mock.calls[0][3]
    expect(fields).toEqual({
      origin: 'camera', stage: 'after', media_id: expect.any(String), captured_by_user_id: 'u1',
      camera_launched_at: '2026-11-22T01:00:00.000Z', camera_returned_at: '2026-11-22T01:00:05.000Z',
    })
    ui.unmount()
    const restored = setup()
    fireEvent.press(await restored.findByTestId('worker-correction-open'))
    expect(restored.getByText('现场拍摄，待核验时间')).toBeTruthy()
    fireEvent.press(restored.getByTestId('worker-correction-save'))
    await waitFor(() => expect(restored.onSaved).toHaveBeenCalled())
    expect(upload).toHaveBeenCalledTimes(2)
    expect(upload.mock.calls[1][3]).toEqual(fields)
  } finally {
    clock.mockRestore()
  }
})


const ownKey = 'u1:worker-correction.v1:task1'
test('reopen after failed save restores description, slot and acknowledged photo without reupload', async () => {
  call.mockResolvedValueOnce(base).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(base)
    .mockResolvedValueOnce({ ...base, revision: 'r2', description: '草稿文字', before_photo_urls: ['new-before', 'before2'] })
  upload.mockResolvedValueOnce('new-before')
  const original = setup()
  fireEvent.press(await original.findByTestId('worker-correction-open'))
  fireEvent.changeText(original.getByTestId('worker-correction-description'), '草稿文字')
  fireEvent.press(original.getByTestId('worker-correction-before-select-0'))
  fireEvent.press(original.getByTestId('worker-correction-before-library'))
  await original.findByTestId('worker-correction-before-origin-0')
  fireEvent.press(original.getByTestId('worker-correction-save'))
  await original.findByRole('alert')
  original.unmount()
  const reopened = setup()
  fireEvent.press(await reopened.findByTestId('worker-correction-open'))
  expect(reopened.getByTestId('worker-correction-description').props.value).toBe('草稿文字')
  expect(reopened.getByTestId('worker-correction-before-origin-0').props.children).toBe('相册补传')
  fireEvent.press(reopened.getByTestId('worker-correction-save'))
  await waitFor(() => expect(reopened.onSaved).toHaveBeenCalled())
  expect(upload).toHaveBeenCalledTimes(1)
  expect(call).toHaveBeenLastCalledWith('test-token', 'task1', { revision: 'r1', description: '草稿文字', before_photo_urls: ['new-before', 'before2'] })
  expect(mockDrafts.has(ownKey)).toBe(false)
})

test('activity destruction before gallery callback preserves exact pending slot and never consumes an unbound native result', async () => {
  let late: (value: ImagePicker.ImagePickerResult) => void = () => {}
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockImplementationOnce(() => new Promise(resolve => { late = resolve }))
  call.mockResolvedValueOnce(base).mockResolvedValueOnce(base)
  const original = setup()
  fireEvent.press(await original.findByTestId('worker-correction-open'))
  fireEvent.changeText(original.getByTestId('worker-correction-description'), '相册未返回')
  fireEvent.press(original.getByTestId('worker-correction-before-select-1'))
  fireEvent.press(original.getByTestId('worker-correction-before-library'))
  await waitFor(() => expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1))
  original.unmount()
  await act(async () => { late(picked as unknown as ImagePicker.ImagePickerResult) })
  const reopened = setup()
  fireEvent.press(await reopened.findByTestId('worker-correction-open'))
  expect(reopened.getByTestId('worker-correction-description').props.value).toBe('相册未返回')
  expect(reopened.getByRole('alert').props.children).toContain('维修前第 2 张')
  expect(ImagePicker.getPendingResultAsync).not.toHaveBeenCalled()
  expect(persistDraftMedia).not.toHaveBeenCalled()
  expect(upload).not.toHaveBeenCalled()
})

test('another actor, another task or revoked current authorization does not display a stored draft', async () => {
  mockDrafts.set(ownKey, { actorId: 'u1', taskId: 'task1', revision: 'r1', form: { description: '原账号草稿', note: '', before: [], after: [] } })
  call.mockResolvedValueOnce(base).mockResolvedValueOnce(base).mockResolvedValueOnce(null)
  mockActor = 'u2'
  const anotherActor = setup('u2')
  fireEvent.press(await anotherActor.findByTestId('worker-correction-open'))
  expect(anotherActor.getByTestId('worker-correction-description').props.value).toBe(base.description)
  anotherActor.unmount()
  mockActor = 'u1'
  const anotherTask = setup('u1', 'task2')
  fireEvent.press(await anotherTask.findByTestId('worker-correction-open'))
  expect(anotherTask.getByTestId('worker-correction-description').props.value).toBe(base.description)
  anotherTask.unmount()
  mockRead.mockClear()
  const revoked = setup()
  await waitFor(() => expect(call).toHaveBeenCalledTimes(3))
  expect(revoked.queryByTestId('worker-correction-open')).toBeNull()
  expect(mockRead).not.toHaveBeenCalled()
  expect(mockDrafts.has(ownKey)).toBe(true)
})

test('stale draft or invalid photo stage cannot be applied to current record', async () => {
  const stale = { actorId: 'u1', taskId: 'task1', revision: 'r0', form: { description: '旧描述', note: '', before: [], after: [] } }
  mockDrafts.set(ownKey, stale)
  call.mockResolvedValueOnce(base).mockResolvedValueOnce(base)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const first = setup()
  fireEvent.press(await first.findByTestId('worker-correction-open'))
  expect(alert).toHaveBeenCalledWith('服务器记录已更新', expect.any(String), expect.any(Array))
  expect(first.queryByTestId('worker-correction-description')).toBeNull()
  expect(mockDrafts.get(ownKey)).toBe(stale)
  first.unmount()
  alert.mockRestore()
  mockDrafts.set(ownKey, { ...stale, revision: 'r1', form: { ...stale.form,
    before: [{ localUri: 'file:///private/mzstay-worker-correction/after-wrong.jpg', name: 'wrong.jpg', mimeType: 'image/jpeg', capturedAt: null,
      mediaId: '00000000-0000-0000-0000-000000000000', stage: 'after' }] } })
  const second = setup()
  fireEvent.press(await second.findByTestId('worker-correction-open'))
  expect(second.getByTestId('worker-correction-description').props.value).toBe(base.description)
  expect(upload).not.toHaveBeenCalled()
})

test('logout while upload is in flight prevents business save and preserves the original draft', async () => {
  let finishUpload: (value: string) => void = () => {}
  call.mockResolvedValueOnce(base)
  upload.mockImplementationOnce(() => new Promise(resolve => { finishUpload = resolve }))
  const screen = setup()
  fireEvent.press(await screen.findByTestId('worker-correction-open'))
  fireEvent.press(screen.getByTestId('worker-correction-before-select-0'))
  fireEvent.press(screen.getByTestId('worker-correction-before-library'))
  await screen.findByTestId('worker-correction-before-origin-0')
  fireEvent.press(screen.getByTestId('worker-correction-save'))
  await waitFor(() => expect(upload).toHaveBeenCalledTimes(1))
  mockActor = ''
  await act(async () => { finishUpload('upload-receipt') })
  expect(call).toHaveBeenCalledTimes(1)
  expect(mockDrafts.has(ownKey)).toBe(true)
})

test('legacy callback-time photo cannot be submitted, even with an acknowledged old upload', async () => {
  mockDrafts.set(ownKey, { actorId: 'u1', taskId: 'task1', revision: 'r1', form: {
    description: '保留旧草稿', note: '',
    before: [{ reference: 'before1' }, { reference: 'before2' }],
    after: [{ reference: 'after1' }, {
      localUri: 'file:///private/mzstay-worker-correction/after-legacy.jpg', name: 'legacy.jpg', mimeType: 'image/jpeg',
      capturedAt: '2026-11-22T01:00:05.000Z', mediaId: '00000000-0000-0000-0000-000000000000', stage: 'after', reference: 'old-camera-upload',
    }],
  } })
  call.mockResolvedValueOnce(base)
  const ui = setup()
  fireEvent.press(await ui.findByTestId('worker-correction-open'))
  expect(ui.getByText('拍摄时间无法核实，请重选')).toBeTruthy()
  fireEvent.press(ui.getByTestId('worker-correction-save'))
  await ui.findByText('草稿中有旧的现场照片无法核实实际拍摄时间。请更换该照片，或从相册补传（不加水印）。原记录未更改。')
  expect(call).toHaveBeenCalledTimes(1)
  expect(upload).not.toHaveBeenCalled()
})

test('server shutter verification rejection asks for camera retry or unstamped album', async () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-22T01:00:00.000Z'))
  jest.mocked(ImagePicker.launchCameraAsync).mockImplementationOnce(async () => {
    clock.mockReturnValue(Date.parse('2026-11-22T01:00:03.000Z'))
    return { canceled: false, assets: [{ ...picked.assets[0], exif: { DateTimeOriginal: '2026:11:22 12:00:02', OffsetTimeOriginal: '+11:00' } }] } as ImagePicker.ImagePickerResult
  })
  call.mockResolvedValueOnce(base)
  upload.mockRejectedValueOnce(Object.assign(new Error('proof rejected'), { status: 422, code: 'worker_correction_shutter_time_unverified' }))
  const ui = setup()
  try {
    fireEvent.press(await ui.findByTestId('worker-correction-open'))
    fireEvent.press(ui.getByTestId('worker-correction-after-camera'))
    await ui.findByText('现场拍摄，待核验时间', { exact: true })
    fireEvent.press(ui.getByTestId('worker-correction-save'))
    await ui.findByText('后台无法核实这张现场照片的实际拍摄时间。请更换照片后重试，或从相册补传（不加水印）。原记录未更改。')
    expect(call).toHaveBeenCalledTimes(1)
    expect(ui.onSaved).not.toHaveBeenCalled()
  } finally {
    clock.mockRestore()
  }
})
