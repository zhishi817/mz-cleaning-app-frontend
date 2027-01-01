import React from 'react'
import { Alert, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import * as ImagePicker from 'expo-image-picker'
import { loadWorkerIntakeIssueBeforeImage, loadWorkerIntakeIssueDetail, loadWorkerIntakeRoomIssues, searchWorkerIntakeRooms, type WorkerDeepCleanIntakeProperty, submitWorkerDeepCleanIntake, submitWorkerIntakeIssueSupplement, uploadWorkerIntakeIssuePhoto, uploadWorkerIntakePhoto } from '../../lib/api'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from '../../lib/mediaCaptureIdentity'
import { persistDraftMedia } from '../../lib/localMediaDrafts'
import WorkerDeepCleanIntakeCard from './WorkerDeepCleanIntakeCard'

jest.mock('expo-image-picker', () => ({ requestMediaLibraryPermissionsAsync: jest.fn(), launchImageLibraryAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn(), launchCameraAsync: jest.fn() }))
jest.mock('../../lib/api', () => ({ ApiError: class extends Error {}, searchWorkerIntakeRooms: jest.fn(), loadWorkerIntakeRoomIssues: jest.fn(), loadWorkerIntakeIssueDetail: jest.fn(), loadWorkerIntakeIssueBeforeImage: jest.fn(), submitWorkerDeepCleanIntake: jest.fn(), submitWorkerIntakeIssueSupplement: jest.fn(), uploadWorkerIntakeIssuePhoto: jest.fn(), uploadWorkerIntakePhoto: jest.fn() }))
jest.mock('../../lib/localMediaDrafts', () => ({
  persistDraftMedia: jest.fn(), draftFileExists: jest.fn(() => true), draftMimeTypeFrom: jest.fn(() => 'image/jpeg'), deleteDraftMedia: jest.fn(),
}))
jest.mock('../../lib/mediaCaptureIdentity', () => ({ assertMediaCaptureSession: jest.fn(), getOwnedMediaJson: jest.fn(), setOwnedMediaJson: jest.fn(), removeOwnedMediaJson: jest.fn() }))
jest.mock('../../lib/appRestartSafety', () => ({ useAppRestartBlocker: jest.fn() }))
jest.mock('../../components/CleaningMediaImage', () => () => null)
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }) }))

// Keep room and issue fixtures together; the actual API sanitizer is covered separately.
const search = jest.mocked(searchWorkerIntakeRooms) as unknown as jest.Mock<Promise<WorkerDeepCleanIntakeProperty[]>, [string, string]>
const loadIssues = jest.mocked(loadWorkerIntakeRoomIssues)
const submit = jest.mocked(submitWorkerDeepCleanIntake)
const upload = jest.mocked(uploadWorkerIntakePhoto)
const saveSupplement = jest.mocked(submitWorkerIntakeIssueSupplement)
const uploadSupplement = jest.mocked(uploadWorkerIntakeIssuePhoto)
const selected = { id: 'property1', code: 'A123', assigned_tasks: [] }
const asset = { canceled: false, assets: [{ uri: 'file:///source/photo.jpg', fileName: 'photo.jpg', mimeType: 'image/jpeg', width: 10, height: 10 }] } as ImagePicker.ImagePickerResult

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(assertMediaCaptureSession).mockImplementation((token) => token)
  loadIssues.mockReset().mockImplementation(async (_token, roomId) => {
    const recent: WorkerDeepCleanIntakeProperty[] | undefined = await search.mock.results.at(-1)?.value
    return recent?.find(room => room.id === roomId) || { ...selected, id: roomId }
  })
  jest.mocked(loadWorkerIntakeIssueDetail).mockReset().mockImplementation(async (_token, id) => ({ id, description: '原始问题描述', before_photos: [] }))
  jest.mocked(loadWorkerIntakeIssueBeforeImage).mockResolvedValue('data:image/jpeg;base64,/9j/')
  jest.mocked(getOwnedMediaJson).mockResolvedValue(null)
  jest.mocked(setOwnedMediaJson).mockResolvedValue(undefined)
  jest.mocked(removeOwnedMediaJson).mockResolvedValue(undefined)
  jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: true } as any)
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue(asset)
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: true } as any)
  jest.mocked(ImagePicker.launchCameraAsync).mockResolvedValue(asset)
  jest.mocked(persistDraftMedia).mockImplementation(({ dirName, prefix }) => `file:///draft/${dirName}/${prefix}-a.jpg`)
  upload.mockImplementation(async (_token, _file, meta) => `ref:${meta.item_id}:${meta.stage}`)
})

function mount() {
  const onSubmitted = jest.fn()
  return { ...render(<WorkerDeepCleanIntakeCard token="tok" ownerId="u1" onSubmitted={onSubmitted} />), onSubmitted }
}

async function pick(ui: ReturnType<typeof mount>) {
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-property-query').props.editable).toBe(true))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), 'A123')
  fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
  fireEvent.press(await ui.findByTestId('worker-deep-intake-property-property1'))
  await waitFor(() => expect(ui.queryByText('正在核对这个房源的已有问题…')).toBeNull())
}

async function fill(ui: ReturnType<typeof mount>, index: number, area: string, category: 'deep_cleaning' | 'maintenance' = 'deep_cleaning') {
  fireEvent.press(ui.getByTestId(`worker-deep-intake-${category}-${index}`))
  fireEvent.changeText(ui.getByTestId(`worker-deep-intake-area-${index}`), area)
  fireEvent.changeText(ui.getByTestId(`worker-deep-intake-description-${index}`), `说明${index}`)
  fireEvent.press(ui.getByTestId(`worker-deep-intake-before-${index}`))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(2 * index + 1))
  await waitFor(() => expect(ui.getByTestId(`worker-deep-intake-after-${index}`)).toBeEnabled())
  fireEvent.press(ui.getByTestId(`worker-deep-intake-after-${index}`))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(2 * index + 2))
}

test('shows other workers and unassigned records without exposing private details; appends a note only', async () => {
  const colleague = 'property_maintenance:colleague'
  const unassigned = 'property_deep_cleaning:unassigned'
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { id: colleague, title: '维修问题', category: 'maintenance', area: '阳台', date: '2026-11-22', status: 'assigned', action: 'supplement', ownership: 'colleague' },
    { id: unassigned, title: '深清记录', category: 'deep_cleaning', area: null, date: null, status: 'pending_assignment', action: 'supplement', ownership: 'colleague' },
    { id: 'property_maintenance:closed', title: '已完工记录', category: 'maintenance', area: null, date: null, status: 'approved', action: 'supplement', ownership: 'mine' },
    { id: 'property_maintenance:legacy', title: '旧投影', category: 'maintenance', area: null, date: null, status: 'assigned', action: 'complete' },
  ] }])
  saveSupplement.mockImplementationOnce(async (_token, id, payload) => ({ supplement_id: payload.supplement_id, task_id: id, status: 'saved' }))
  const ui = mount()
  await pick(ui)
  expect(ui.queryByTestId('worker-deep-intake-submit')).toBeNull()
  expect(ui.getByText('阳台 · 2026-11-22 · 未完成')).toBeTruthy()
  expect(ui.getByTestId(`worker-deep-intake-supplement-${unassigned}`)).toBeTruthy()
  expect(ui.queryByTestId('worker-deep-intake-supplement-property_maintenance:closed')).toBeNull()
  expect(ui.queryByTestId('worker-deep-intake-assigned-property_maintenance:legacy')).toBeNull()
  expect(ui.getAllByText('只读')).toHaveLength(1)
  expect(ui.queryByText('已完工记录')).toBeNull()
  expect(ui.queryByText('补后照/备注')).toBeNull()
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${colleague}`))
  const note = await ui.findByTestId('worker-intake-supplement-note')
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-note').props.editable).toBe(true))
  fireEvent.changeText(note, '我刚检查过门锁')
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('已保存到原问题。不会新增任务或改变状态。')
  expect(saveSupplement).toHaveBeenCalledWith('tok', colleague, { property_id: 'property1', supplement_id: expect.any(String), note: '我刚检查过门锁' })
  expect(ui.onSubmitted).toHaveBeenCalledTimes(1)
  expect(uploadSupplement).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

test('opens group rows to exact read-only original, preserves a draft via Back, and supports trusted camera on another issue', async () => {
  const first = 'property_maintenance:first'
  const second = 'property_deep_cleaning:second'
  const review = 'property_maintenance:pending-review'
  const closed = 'property_maintenance:closed'
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { id: first, title: '门锁', category: 'maintenance', area: '前门', date: null, status: 'assigned', action: 'supplement' },
    { id: second, title: '地毯', category: 'deep_cleaning', area: '客厅', date: null, status: 'in_progress', action: 'supplement' },
    { id: review, title: '评审', category: 'maintenance', area: '', date: null, status: 'pending_review', action: 'supplement' },
    { id: closed, title: '已处理水龙头', category: 'maintenance', area: '', date: null, status: 'closed', action: 'view' },
  ] }])
  const firstPhoto = { id: 'a'.repeat(64), url: '/validated-by-api-fixture' }
  jest.mocked(loadWorkerIntakeIssueDetail).mockImplementation(async (_token, id) => ({
    id, description: `原描述-${id}`, before_photos: id === first ? [firstPhoto] : [],
  }))
  const drafts = new Map<string, unknown>()
  jest.mocked(setOwnedMediaJson).mockImplementation(async (key, value) => { drafts.set(key, value) })
  jest.mocked(getOwnedMediaJson).mockImplementation(async (key) => (drafts.get(key) || null) as any)
  uploadSupplement.mockResolvedValueOnce('exact-camera-ref')
  saveSupplement.mockImplementationOnce(async (_token, task, body) => ({ task_id: task, supplement_id: body.supplement_id, status: 'saved' }))
  const ui = mount()
  await pick(ui)
  expect(ui.getByText('待维修')).toBeTruthy()
  expect(ui.getByText('待深度清洁')).toBeTruthy()
  expect(ui.queryByText('评审')).toBeNull()
  expect(ui.queryByText('已处理水龙头')).toBeNull()
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${first}`))
  await ui.findByText(`原描述-${first}`)
  await ui.findByLabelText('原照片第 1 张')
  expect(loadWorkerIntakeIssueBeforeImage).toHaveBeenCalledWith('tok', first, 'property1', firstPhoto)
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-note').props.editable).toBe(true))
  fireEvent.changeText(ui.getByTestId('worker-intake-supplement-note'), '第一条草稿')
  fireEvent.press(ui.getByTestId('worker-intake-back-to-issues'))
  fireEvent.press(await ui.findByTestId(`worker-deep-intake-supplement-${second}`))
  await ui.findByText(`原描述-${second}`)
  expect(ui.queryByText(`原描述-${first}`)).toBeNull()
  expect(ui.getByTestId('worker-intake-supplement-note').props.value).toBe('')
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-camera')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-camera'))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('已保存到原问题。不会新增任务或改变状态。')
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({ exif: true, quality: 1 }))
  expect(uploadSupplement).toHaveBeenCalledWith('tok', second, expect.anything(), expect.objectContaining({
    origin: 'camera', captured_by_user_id: 'u1', camera_launched_at: expect.any(String), camera_returned_at: expect.any(String),
  }))
  expect(saveSupplement).toHaveBeenCalledWith('tok', second, { property_id: 'property1', supplement_id: expect.any(String), after_photo_urls: ['exact-camera-ref'] })
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${first}`))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-note').props.value).toBe('第一条草稿'))
  fireEvent.press(ui.getByLabelText('关闭问题详情'))
  await ui.findByText('待维修')
  fireEvent.press(ui.getByLabelText('已结案，1条'))
  fireEvent.press(ui.getByTestId(`worker-deep-intake-view-${closed}`))
  await ui.findByText(`原描述-${closed}`)
  expect(ui.queryByTestId('worker-intake-supplement-camera')).toBeNull()
  expect(ui.queryByTestId('worker-intake-supplement-save')).toBeNull()
})

test.each(['note-only', 'gallery'] as const)('camera permission denied keeps the original draft and permits %s save', async (fallback) => {
  const task = 'property_maintenance:camera-denied'
  const existing = { owner: 'u1', task, property: 'property1', id: '84eda895-6837-430d-823e-6a2746ece825',
    note: '已有的现场备注', locked: false, photos: [] }
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { id: task, title: '门锁维修', category: 'maintenance', area: '前门', date: null, status: 'assigned', action: 'supplement' },
  ] }])
  jest.mocked(getOwnedMediaJson).mockImplementation(async (key) => key.startsWith('worker-intake-issue-supplement') ? existing : null)
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValueOnce({ granted: false, canAskAgain: false } as any)
  if (fallback === 'gallery') uploadSupplement.mockResolvedValueOnce('gallery-after-camera-denied')
  saveSupplement.mockImplementationOnce(async (_token, id, body) => ({ task_id: id, supplement_id: body.supplement_id, status: 'saved' }))

  const ui = mount()
  await pick(ui)
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${task}`))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-camera')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-camera'))
  await ui.findByText('请允许相机权限，或从相册选择。')
  expect(ImagePicker.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1)
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled()
  expect(persistDraftMedia).not.toHaveBeenCalled()
  expect(removeOwnedMediaJson).not.toHaveBeenCalled()
  expect(uploadSupplement).not.toHaveBeenCalled()
  expect(saveSupplement).not.toHaveBeenCalled()
  expect(ui.getByTestId('worker-intake-supplement-note').props.value).toBe(existing.note)

  if (fallback === 'gallery') {
    await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-gallery')).toBeEnabled())
    fireEvent.press(ui.getByTestId('worker-intake-supplement-gallery'))
    await ui.findByText('维修后照片（1）')
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1)
  }
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('已保存到原问题。不会新增任务或改变状态。')
  if (fallback === 'gallery') {
    expect(uploadSupplement).toHaveBeenCalledTimes(1)
    expect(uploadSupplement).toHaveBeenCalledWith('tok', task, expect.anything(), {
      property_id: 'property1', supplement_id: existing.id, media_id: expect.any(String), origin: 'gallery',
    })
  } else expect(uploadSupplement).not.toHaveBeenCalled()
  expect(saveSupplement).toHaveBeenCalledTimes(1)
  expect(saveSupplement).toHaveBeenCalledWith('tok', task, {
    property_id: 'property1', supplement_id: existing.id, note: existing.note,
    ...(fallback === 'gallery' ? { after_photo_urls: ['gallery-after-camera-denied'] } : {}),
  })
  expect(submit).not.toHaveBeenCalled()
})

test('shows specific descriptions for open, review and closed rows without opening issue details', async () => {
  const m = { category: 'maintenance' as const, area: '浴室', date: '2026-11-22', action: 'supplement' as const, title: '维修问题' }
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { ...m, id: 'property_maintenance:open', status: 'in_progress', description_preview: '花洒切换器漏水' },
    { ...m, id: 'property_deep_cleaning:open', category: 'deep_cleaning', status: 'pending_assignment', description_preview: '烤箱内壁有油渍' },
    { ...m, id: 'property_maintenance:review', status: 'pending_review', description_preview: '浴室地漏堵塞' },
    { ...m, id: 'property_maintenance:closed', action: 'view', status: 'closed', description_preview: '窗帘链条断了' },
    { ...m, id: 'property_maintenance:empty', status: 'assigned', description_preview: null },
  ] }])
  const ui = mount()
  await pick(ui)
  expect(ui.getByText('花洒切换器漏水')).toBeTruthy()
  expect(ui.getByText('烤箱内壁有油渍')).toBeTruthy()
  expect(ui.getByText('暂无可显示的描述')).toBeTruthy()
  fireEvent.press(ui.getByLabelText('待审核，1条'))
  expect(ui.getByText('浴室地漏堵塞')).toBeTruthy()
  fireEvent.press(ui.getByLabelText('已结案，1条'))
  expect(ui.getByText('窗帘链条断了')).toBeTruthy()
  expect(loadWorkerIntakeIssueDetail).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

test('denied original hides append controls and has no retry or arbitrary media fetch', async () => {
  const id = 'property_maintenance:private'
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [{ id, title: '检查', area: null, date: null,
    status: 'assigned', action: 'supplement', category: 'maintenance' }] }])
  const ErrorType = jest.requireMock('../../lib/api').ApiError
  jest.mocked(loadWorkerIntakeIssueDetail).mockRejectedValueOnce(Object.assign(new ErrorType('forbidden'), { status: 403 }))
  const ui = mount()
  await pick(ui)
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${id}`))
  await ui.findByText('这条原记录现在不可查看。')
  expect(ui.queryByText('重试读取原问题')).toBeNull()
  expect(ui.queryByTestId('worker-intake-supplement-save')).toBeNull()
  expect(loadWorkerIntakeIssueBeforeImage).not.toHaveBeenCalled()
  expect(saveSupplement).not.toHaveBeenCalled()
})

test('photo-only supplement replays the original payload after a lost receipt without reupload', async () => {
  const task = 'property_maintenance:existing'
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { id: task, title: '待维修问题', category: 'maintenance', area: '阳台', date: null, status: 'in_progress', action: 'supplement', ownership: 'colleague' },
  ] }])
  uploadSupplement.mockResolvedValueOnce('private-supplement-reference')
  saveSupplement.mockRejectedValueOnce(new Error('lost response')).mockImplementationOnce(async (_token, id, payload) => ({
    supplement_id: payload.supplement_id, task_id: id, status: 'saved',
  }))
  const ui = mount()
  await pick(ui)
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${task}`))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-gallery')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-gallery'))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('暂时无法确认是否保存。请重试同一份补充，不会重复新增。')
  expect(ui.getByTestId('worker-intake-supplement-note').props.editable).toBe(false)
  expect(ui.getByTestId('worker-intake-supplement-gallery')).toBeDisabled()
  const first = saveSupplement.mock.calls[0][2]
  expect(first).toEqual({ property_id: 'property1', supplement_id: expect.any(String), after_photo_urls: ['private-supplement-reference'] })
  expect(uploadSupplement).toHaveBeenCalledWith('tok', task, expect.anything(), {
    property_id: 'property1', supplement_id: first.supplement_id, media_id: expect.any(String), origin: 'gallery',
  })
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('已保存到原问题。不会新增任务或改变状态。')
  expect(saveSupplement).toHaveBeenLastCalledWith('tok', task, first)
  expect(uploadSupplement).toHaveBeenCalledTimes(1)
  expect(submit).not.toHaveBeenCalled()
})

test('restores an exact account-bound deep-clean supplement and marks readonly if the server rejects a new write', async () => {
  const task = 'property_deep_cleaning:prior-issue'
  const supplementId = '84eda895-6837-430d-823e-6a2746ece825'
  search.mockResolvedValueOnce([{ ...selected, issues_truncated: true, assigned_tasks: [
    { id: task, title: '深清记录', category: 'deep_cleaning', area: '阳台', date: null, status: 'pending_assignment', action: 'supplement', ownership: 'colleague' },
  ] }])
  jest.mocked(getOwnedMediaJson).mockImplementation(async (key) => key.startsWith('worker-intake-issue-supplement') ? ({
    owner: 'u1', task, property: 'property1', id: supplementId, note: '同一份补充', locked: true, photos: [],
  }) as any : null)
  const SupplementApiError = jest.requireMock('../../lib/api').ApiError
  saveSupplement.mockRejectedValueOnce(Object.assign(new SupplementApiError('closed'), { status: 409, code: 'worker_issue_read_only' }))
  const ui = mount()
  await pick(ui)
  expect(ui.getByText('仅显示部分问题，新增前请先核对现有问题。')).toBeTruthy()
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${task}`))
  await ui.findByText('清洁后照片（0）')
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  expect(ui.getByTestId('worker-intake-supplement-note').props.value).toBe('同一份补充')
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('此记录现在不能继续补充。本机草稿已保留，请返回核对状态。')
  expect(saveSupplement).toHaveBeenCalledWith('tok', task, { property_id: 'property1', supplement_id: supplementId, note: '同一份补充' })
  expect(ui.getByTestId('worker-intake-supplement-save')).toBeDisabled()
  expect(ui.onSubmitted).not.toHaveBeenCalled()
  expect(uploadSupplement).not.toHaveBeenCalled()
})

test('keeps a newly staged coworker supplement local if the issue closes before commit', async () => {
  const task = 'property_maintenance:active-then-closed'
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { id: task, title: '门锁维修', category: 'maintenance', area: '前门', date: null, status: 'assigned', action: 'supplement', ownership: 'colleague' },
  ] }])
  const SupplementApiError = jest.requireMock('../../lib/api').ApiError
  let rejectCommit: (error: Error) => void = () => {}
  uploadSupplement.mockResolvedValueOnce('staged-photo')
  saveSupplement.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectCommit = reject }))
  const ui = mount()
  await pick(ui)
  fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${task}`))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-note').props.editable).toBe(true))
  fireEvent.changeText(ui.getByTestId('worker-intake-supplement-note'), '同事问题的现场备注')
  fireEvent.press(ui.getByTestId('worker-intake-supplement-gallery'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await waitFor(() => expect(saveSupplement).toHaveBeenCalledTimes(1))
  await act(async () => {
    rejectCommit(Object.assign(new SupplementApiError('closed'), { status: 409, code: 'worker_issue_read_only' }))
  })
  await ui.findByText('此记录现在不能继续补充。本机草稿已保留，请返回核对状态。')
  const request = saveSupplement.mock.calls[0][2]
  expect(request).toMatchObject({ property_id: 'property1', note: '同事问题的现场备注', after_photo_urls: ['staged-photo'] })
  expect(setOwnedMediaJson).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent(task)), expect.objectContaining({
    owner: 'u1', task, property: 'property1', id: request.supplement_id, note: request.note, locked: true,
    photos: [expect.objectContaining({ reference: 'staged-photo' })],
  }))
  expect(ui.getByTestId('worker-intake-supplement-note').props.editable).toBe(false)
  expect(ui.getByTestId('worker-intake-supplement-gallery')).toBeDisabled()
  expect(ui.getByTestId('worker-intake-supplement-camera')).toBeDisabled()
  const save = ui.getByTestId('worker-intake-supplement-save')
  expect(save).toBeDisabled()
  fireEvent.press(save)
  expect(saveSupplement).toHaveBeenCalledTimes(1)
  expect(uploadSupplement).toHaveBeenCalledTimes(1)
  expect(removeOwnedMediaJson).not.toHaveBeenCalled()
  expect(ui.onSubmitted).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
})

test('Android keeps one viewport-sized shell and a contained scroll view as search results change', async () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android')
  try {
    let finishSearch!: (rooms: WorkerDeepCleanIntakeProperty[]) => void
    search.mockImplementationOnce(() => new Promise(resolve => { finishSearch = resolve }))
      .mockResolvedValueOnce([])
    const ui = mount()
    fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
    await waitFor(() => expect(ui.getByTestId('worker-deep-intake-property-query').props.editable).toBe(true))
    const shell = ui.getByTestId('worker-deep-intake-modal')
    const scroll = ui.getByTestId('worker-deep-intake-scroll')
    const assertStable = () => {
      expect(ui.getByTestId('worker-deep-intake-modal')).toBe(shell)
      expect(StyleSheet.flatten(shell.props.style)).toMatchObject({ height: '90%', maxHeight: '90%' })
      expect(ui.getByTestId('worker-deep-intake-scroll')).toBe(scroll)
      expect(StyleSheet.flatten(scroll.props.style)).toMatchObject({ flexGrow: 1, flexShrink: 1, minHeight: 0 })
      expect(ui.UNSAFE_queryByType(KeyboardAvoidingView)).toBeNull()
    }
    assertStable()
    fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), 'A')
    fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
    await ui.findByText('正在搜索房源…')
    assertStable()
    await act(async () => finishSearch(Array.from({ length: 20 }, (_, i) => ({
      id: `room-${i}`, code: `A${i}`, assigned_tasks: [],
    }))))
    const lastResult = within(scroll).getByTestId('worker-deep-intake-property-room-19')
    assertStable()
    fireEvent.press(lastResult)
    const footer = await ui.findByTestId('worker-deep-intake-room-footer')
    expect(within(footer).getByTestId('worker-deep-intake-confirm-new')).toBeTruthy()
    expect(within(scroll).queryByTestId('worker-deep-intake-room-footer')).toBeNull()
    expect(loadIssues).toHaveBeenCalledWith('tok', 'room-19')
    assertStable()
    fireEvent.press(ui.getByText('更换房源'))
    fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), 'Z')
    expect(ui.queryByTestId('worker-deep-intake-property-room-19')).toBeNull()
    assertStable()
    fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
    await ui.findByText('没有找到房源，请核对房号。')
    assertStable()
  } finally {
    os.restore()
  }
})

test('iOS retains padding keyboard avoidance and a content-sized dialog', async () => {
  const os = jest.replaceProperty(Platform, 'OS', 'ios')
  try {
    const ui = mount()
    fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
    await waitFor(() => expect(ui.getByTestId('worker-deep-intake-property-query').props.editable).toBe(true))
    expect(ui.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBe('padding')
    expect(StyleSheet.flatten(ui.getByTestId('worker-deep-intake-modal').props.style)).not.toHaveProperty('height')
  } finally {
    os.restore()
  }
})

test('ignores out-of-order room results and permits any returned room with no assignment', async () => {
  let release: (value: [typeof selected]) => void = () => {}
  search.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    .mockResolvedValueOnce([{ id: 'guest2', code: 'Z777', assigned_tasks: [] }])
  const ui = mount()
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-property-query').props.editable).toBe(true))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), 'A')
  fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), 'Z777')
  fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
  await ui.findByTestId('worker-deep-intake-property-guest2')
  await act(async () => { release([selected]) })
  expect(ui.queryByTestId('worker-deep-intake-property-property1')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-deep-intake-property-guest2'))
  expect(ui.queryByTestId('worker-deep-intake-maintenance-0')).toBeNull()
  fireEvent.press(await ui.findByTestId('worker-deep-intake-confirm-new'))
  expect(await ui.findByTestId('worker-deep-intake-maintenance-0')).toBeTruthy()
})

test('a late previous-room issue list cannot redirect a supplement to an identically titled issue', async () => {
  const roomA = { id: 'room-a', code: '2602' }
  const roomB = { id: 'room-b', code: '2602A' }
  const issueA = 'property_maintenance:issue-a'
  const issueB = 'property_maintenance:issue-b'
  const roomWithIssue = (room: typeof roomA, id: string): WorkerDeepCleanIntakeProperty => ({
    ...room, assigned_tasks: [{ id, title: '门锁待维修', category: 'maintenance', area: '客厅', date: null,
      status: 'assigned', action: 'supplement', ownership: 'colleague' }],
  })
  let finishA: (value: WorkerDeepCleanIntakeProperty) => void = () => {}
  loadIssues.mockImplementationOnce(() => new Promise(resolve => { finishA = resolve }))
    .mockResolvedValueOnce(roomWithIssue(roomB, issueB))
  search.mockResolvedValueOnce([roomWithIssue(roomA, issueA), roomWithIssue(roomB, issueB)])
    .mockResolvedValueOnce([roomWithIssue(roomB, issueB)])
  uploadSupplement.mockResolvedValueOnce('authenticated-room-b-photo')
  saveSupplement.mockImplementationOnce(async (_token, id, payload) => ({
    task_id: id, supplement_id: payload.supplement_id, status: 'saved',
  }))

  const ui = mount()
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-property-query').props.editable).toBe(true))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), '2602')
  fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
  fireEvent.press(await ui.findByTestId('worker-deep-intake-property-room-a'))
  await waitFor(() => expect(loadIssues).toHaveBeenNthCalledWith(1, 'tok', roomA.id))
  fireEvent.press(ui.getByText('更换房源'))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), '2602A')
  fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
  fireEvent.press(await ui.findByTestId('worker-deep-intake-property-room-b'))
  const add = await ui.findByTestId(`worker-deep-intake-supplement-${issueB}`)
  await act(async () => { finishA(roomWithIssue(roomA, issueA)) })
  expect(loadIssues).toHaveBeenNthCalledWith(2, 'tok', roomB.id)
  expect(ui.queryByTestId(`worker-deep-intake-supplement-${issueA}`)).toBeNull()
  fireEvent.press(add)
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-note').props.editable).toBe(true))
  expect(ui.queryByText('更换房源')).toBeNull()
  fireEvent.changeText(ui.getByTestId('worker-intake-supplement-note'), '2602A 门锁补充')
  fireEvent.press(ui.getByTestId('worker-intake-supplement-gallery'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-save')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-intake-supplement-save'))
  await ui.findByText('已保存到原问题。不会新增任务或改变状态。')
  expect(uploadSupplement).toHaveBeenCalledWith('tok', issueB, expect.anything(), expect.objectContaining({ property_id: roomB.id }))
  expect(saveSupplement).toHaveBeenCalledTimes(1)
  expect(saveSupplement).toHaveBeenCalledWith('tok', issueB, expect.objectContaining({
    property_id: roomB.id, note: '2602A 门锁补充', after_photo_urls: ['authenticated-room-b-photo'],
  }))
  expect(submit).not.toHaveBeenCalled()
})

test('only loads issue details after exact room selection and never treats a failed issue query as no existing work', async () => {
  search.mockResolvedValueOnce([selected])
  loadIssues.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(selected)
  const ui = mount()
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-property-query').props.editable).toBe(true))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-property-query'), 'A123')
  fireEvent.press(ui.getByTestId('worker-deep-intake-search'))
  const option = await ui.findByTestId('worker-deep-intake-property-property1')
  expect(loadIssues).not.toHaveBeenCalled()
  fireEvent.press(option)
  await ui.findByText('暂时无法核对已有问题，请重试后再新增。')
  expect(ui.queryByTestId('worker-deep-intake-confirm-new')).toBeNull()
  expect(ui.queryByTestId('worker-deep-intake-submit')).toBeNull()
  fireEvent.press(ui.getByText('重新核对已有问题'))
  expect(ui.queryByTestId('worker-deep-intake-maintenance-0')).toBeNull()
  fireEvent.press(await ui.findByTestId('worker-deep-intake-confirm-new'))
  expect(await ui.findByTestId('worker-deep-intake-maintenance-0')).toBeTruthy()
  expect(loadIssues).toHaveBeenCalledTimes(2)
  expect(loadIssues).toHaveBeenLastCalledWith('tok', 'property1')
})

test('long room issue list keeps New Work in the fixed footer and opens a separate form without losing the room or draft', async () => {
  const rows: NonNullable<WorkerDeepCleanIntakeProperty['assigned_tasks']> = Array.from({ length: 75 }, (_, i) => ({
    id: `property_maintenance:existing-${i}`, title: `已有维修 ${i}`, category: 'maintenance', area: '前门',
    date: null, status: 'assigned', action: 'supplement',
  }))
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: rows }])
  const ui = mount()
  await pick(ui)

  const list = ui.getByTestId('worker-deep-intake-scroll')
  expect(within(list).getByText('已有维修 74')).toBeTruthy()
  expect(within(list).queryByTestId('worker-deep-intake-confirm-new')).toBeNull()
  expect(within(list).queryByTestId('worker-deep-intake-maintenance-0')).toBeNull()
  const footer = ui.getByTestId('worker-deep-intake-room-footer')
  expect(within(footer).getByText('新增工作')).toBeTruthy()
  fireEvent.press(within(footer).getByTestId('worker-deep-intake-confirm-new'))
  expect(ui.queryByText('已有维修 74')).toBeNull()
  expect(ui.getByText('A123')).toBeTruthy()
  expect(ui.getByText('第 1 项还需选择工作类别。')).toBeTruthy()
  fireEvent.press(ui.getByTestId('worker-deep-intake-maintenance-0'))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-area-0'), '厨房')
  fireEvent.press(ui.getByTestId('worker-intake-back-to-issues'))
  expect(ui.getByText('已有维修 74')).toBeTruthy()
  expect(ui.queryByTestId('worker-deep-intake-area-0')).toBeNull()
  expect(ui.getByText('A123')).toBeTruthy()
  expect(ui.queryByText('更换房源')).toBeNull()
  fireEvent.press(within(ui.getByTestId('worker-deep-intake-room-footer')).getByText('继续填写工作'))
  expect(ui.getByTestId('worker-deep-intake-area-0').props.value).toBe('厨房')
  expect(ui.queryByText('已有维修 74')).toBeNull()
  expect(loadIssues).toHaveBeenCalledTimes(1)
  expect(submit).not.toHaveBeenCalled()
})

test('new work uses shared before and after photo choices and sends distinct camera and gallery provenance', async () => {
  search.mockResolvedValueOnce([selected])
  submit.mockImplementationOnce(async (_token, body) => body.items.map(item => ({
    item_id: item.item_id, category: item.category, task_id: 'task', record_id: 'record', status: 'pending_review',
  })))
  const ui = mount()
  await pick(ui)
  fireEvent.press(await ui.findByTestId('worker-deep-intake-confirm-new'))
  expect(ui.getAllByText('拍照')).toHaveLength(2)
  expect(ui.getAllByText('相册')).toHaveLength(2)
  fireEvent.press(ui.getByTestId('worker-deep-intake-maintenance-0'))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-area-0'), '前门')
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-description-0'), '把手已安装')
  fireEvent.press(ui.getByTestId('worker-deep-intake-before-camera-0'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-after-0')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-after-0'))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-submit')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-submit'))
  await ui.findByText('已提交 1 项工作，等待审核。')
  expect(ImagePicker.launchCameraAsync).toHaveBeenCalledWith(expect.objectContaining({ exif: true, quality: 1, allowsEditing: false }))
  expect(upload).toHaveBeenNthCalledWith(1, 'tok', expect.anything(), expect.objectContaining({ stage: 'before',
    origin: 'camera', captured_by_user_id: 'u1', camera_launched_at: expect.any(String), camera_returned_at: expect.any(String) }))
  expect(upload).toHaveBeenNthCalledWith(2, 'tok', expect.anything(), expect.objectContaining({ stage: 'after', origin: 'gallery' }))
  expect(upload.mock.calls[1][2]).not.toHaveProperty('captured_by_user_id')
})

test('cancel confirms and discards only the new-work draft while preserving the selected issue list', async () => {
  const task = 'property_maintenance:original'
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [
    { id: task, title: '原门锁问题', category: 'maintenance', area: '前门', date: null, status: 'assigned', action: 'supplement' },
  ] }])
  const originalDraft = { owner: 'u1', task, property: 'property1', id: '84eda895-6837-430d-823e-6a2746ece825', note: '不能丢弃的原问题草稿', locked: false, photos: [] }
  jest.mocked(getOwnedMediaJson).mockImplementation(async (key) => key.startsWith('worker-intake-issue-supplement') ? originalDraft : null)
  const confirm = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  try {
    const ui = mount()
    await pick(ui)
    fireEvent.press(await ui.findByTestId('worker-deep-intake-confirm-new'))
    fireEvent.changeText(ui.getByTestId('worker-deep-intake-area-0'), '厨房')
    fireEvent.press(ui.getByTestId('worker-deep-intake-cancel'))
    expect(confirm).toHaveBeenCalledWith('取消新增工作？', expect.any(String), expect.any(Array))
    expect(ui.getByTestId('worker-deep-intake-area-0').props.value).toBe('厨房')
    expect(removeOwnedMediaJson).not.toHaveBeenCalled()
    await act(async () => { confirm.mock.calls[0][2]?.find(choice => choice.text === '放弃填写')?.onPress?.() })
    await ui.findByText('原门锁问题')
    expect(ui.getByText('A123')).toBeTruthy()
    expect(jest.mocked(removeOwnedMediaJson).mock.calls).toEqual([['worker-deep-clean-intake.v1']])
    fireEvent.press(ui.getByTestId(`worker-deep-intake-supplement-${task}`))
    await waitFor(() => expect(ui.getByTestId('worker-intake-supplement-note').props.value).toBe(originalDraft.note))
    expect(submit).not.toHaveBeenCalled()
    expect(saveSupplement).not.toHaveBeenCalled()
  } finally { confirm.mockRestore() }
})

test('related approved history does not forbid explicitly different work, and lost receipt retries exact body', async () => {
  search.mockResolvedValueOnce([{ ...selected, assigned_tasks: [{ id: 'done1', title: '历史深清', area: '厨房', date: '2026-11-20', status: 'approved', action: 'view' }] }])
  submit.mockRejectedValueOnce(new Error('network response lost')).mockImplementationOnce(async (_token, body) => body.items.map((item) => ({
    item_id: item.item_id, category: item.category, task_id: `task-${item.item_id}`, record_id: `rec-${item.item_id}`, status: 'pending_review' as const,
  })))
  const ui = mount()
  await pick(ui)
  expect(ui.queryByTestId('worker-deep-intake-submit')).toBeNull()
  expect(ui.queryByTestId('worker-deep-intake-property-query')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-deep-intake-confirm-new'))
  expect(ui.getByText('第 1 项还需选择工作类别。')).toBeTruthy()
  await fill(ui, 0, '阳台')
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-add-item')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-add-item'))
  await fill(ui, 1, '客厅', 'maintenance')
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-submit')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-submit'))
  await ui.findByText('暂时无法确认是否提交成功。请重试同一份填报，不会重复建单。')
  expect(ui.getByTestId('worker-deep-intake-description-0').props.editable).toBe(false)
  expect(upload).toHaveBeenCalledTimes(4)
  expect(upload).toHaveBeenCalledWith('tok', expect.anything(), expect.objectContaining({ origin: 'gallery', stage: 'before', property_id: 'property1' }))
  const first = submit.mock.calls[0][1]
  expect(first.items.map((item) => [item.related_decision === 'new_work' ? item.area : '', item.category, item.related_decision])).toEqual([['阳台', 'deep_cleaning', 'new_work'], ['客厅', 'maintenance', 'new_work']])
  expect(setOwnedMediaJson).toHaveBeenCalledWith('worker-deep-clean-intake.v1', expect.objectContaining({ visitId: first.visit_id, locked: true }))
  fireEvent.press(ui.getByTestId('worker-deep-intake-submit'))
  await waitFor(() => expect(ui.onSubmitted).toHaveBeenCalledTimes(1))
  expect(submit).toHaveBeenLastCalledWith('tok', first)
  expect(upload).toHaveBeenCalledTimes(4)
})

test('reopen restores an owner-bound locked visit and resubmits without uploading again', async () => {
  const visitId = '2bfb5c58-623f-4219-b77c-93ef87c5291a'
  const itemId = '73b4cff6-6006-4be6-a1f6-a41ed867160e'
  const photo = { id: 'a6d35938-2b3a-4cb8-98c1-cd88343ec035', name: 'photo.jpg', mimeType: 'image/jpeg' }
  jest.mocked(getOwnedMediaJson).mockResolvedValueOnce({
    ownerId: 'u1', property: { id: 'property1', code: 'A123' }, visitId, locked: true,
    items: [{
      id: itemId, area: '阳台', description: '冲洗', note: '',
      before: [{ ...photo, localUri: 'file:///root/mzstay-worker-deep-intake/before-43.jpg', reference: 'existing-before' }],
      after: [{ ...photo, localUri: 'file:///root/mzstay-worker-deep-intake/after-12.jpg', reference: 'existing-after' }],
    }],
  })
  submit.mockResolvedValueOnce([{ item_id: itemId, category: 'deep_cleaning', task_id: 'task1', record_id: 'record1', status: 'pending_review' }])
  const ui = mount()
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  fireEvent.press(await ui.findByText('重试同一份填报'))
  await waitFor(() => expect(ui.onSubmitted).toHaveBeenCalledTimes(1))
  expect(submit).toHaveBeenCalledWith('tok', { property_id: 'property1', visit_id: visitId, items: [{
    item_id: itemId, category: 'deep_cleaning', related_decision: 'new_work', area: '阳台', description: '冲洗', note: '', before_photo_urls: ['existing-before'], after_photo_urls: ['existing-after'],
  }] })
  expect(upload).not.toHaveBeenCalled()
})

test('auth session ending during first upload cannot upload the next photo or send business POST', async () => {
  let signedOut = false
  jest.mocked(assertMediaCaptureSession).mockImplementation((token) => {
    if (signedOut) throw new Error('session ended before React rerendered')
    return token
  })
  upload.mockImplementationOnce(async () => { signedOut = true; return 'old-account-reference' })
  search.mockResolvedValueOnce([selected])
  const ui = mount()
  await pick(ui)
  fireEvent.press(await ui.findByTestId('worker-deep-intake-confirm-new'))
  await fill(ui, 0, '阳台')
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-submit')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-submit'))
  await ui.findByText('照片暂时未传完，填写内容已保留，可重新提交。')
  expect(upload).toHaveBeenCalledTimes(1)
  expect(submit).not.toHaveBeenCalled()
})

test('restored old original deep clean draft plus new repair preserve the old supported contract', async () => {
  const taskId = 'property_deep_cleaning:d-original'
  jest.mocked(getOwnedMediaJson).mockResolvedValueOnce({
    ownerId: 'u1', property: { id: 'property1', code: 'A123' },
    visitId: '2bfb5c58-623f-4219-b77c-93ef87c5291a', locked: false, items: [
      { id: '73b4cff6-6006-4be6-a1f6-a41ed867160e', category: 'deep_cleaning',
        original: { taskId, title: '原深清', area: '阳台', date: null },
        area: '', description: '', note: '', before: [], after: [] },
    ],
  })
  submit.mockImplementationOnce(async (_token, body) => body.items.map((item) => ({
    item_id: item.item_id, category: item.category, task_id: item.related_decision === 'complete_original' ? item.work_task_id : 'new-task',
    record_id: 'record', status: 'pending_review' as const,
  })))
  const ui = mount()
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  await ui.findByTestId('worker-deep-intake-after-0')
  expect(ui.queryByTestId('worker-deep-intake-area-0')).toBeNull()
  expect(ui.queryByTestId('worker-deep-intake-description-0')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-deep-intake-after-0'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-add-item')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-add-item'))
  fireEvent.press(ui.getByTestId('worker-deep-intake-maintenance-1'))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-area-1'), '客厅')
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-description-1'), '修门')
  fireEvent.press(ui.getByTestId('worker-deep-intake-before-1'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-after-1')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-after-1'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-submit')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-submit'))
  await waitFor(() => expect(ui.onSubmitted).toHaveBeenCalledTimes(1))
  expect(submit).toHaveBeenCalledTimes(1)
  const [original, repair] = submit.mock.calls[0][1].items
  expect(original).toEqual({
    item_id: original.item_id, category: 'deep_cleaning', related_decision: 'complete_original',
    work_task_id: taskId, after_photo_urls: [`ref:${original.item_id}:after`],
  })
  expect(repair).toEqual(expect.objectContaining({ category: 'maintenance', related_decision: 'new_work', area: '客厅', description: '修门' }))
})

test('restored old original maintenance draft does not upload or override any before photo', async () => {
  const taskId = 'property_maintenance:m-original'
  jest.mocked(getOwnedMediaJson).mockResolvedValueOnce({
    ownerId: 'u1', property: { id: 'property1', code: 'A123' },
    visitId: '2bfb5c58-623f-4219-b77c-93ef87c5291a', locked: false, items: [
      { id: '73b4cff6-6006-4be6-a1f6-a41ed867160e', category: 'maintenance',
        original: { taskId, title: '原维修', area: '厨房', date: null },
        area: '', description: '', note: '', before: [], after: [] },
    ],
  })
  submit.mockImplementationOnce(async (_token, body) => body.items.map((item) => ({
    item_id: item.item_id, category: item.category, task_id: item.related_decision === 'complete_original' ? item.work_task_id : 'new-task',
    record_id: 'record', status: 'pending_review' as const,
  })))
  const ui = mount()
  fireEvent.press(ui.getByTestId('worker-deep-intake-open'))
  await ui.findByTestId('worker-deep-intake-after-0')
  expect(ui.getByText('维修前照片沿用原任务，不在这里补传或覆盖。')).toBeTruthy()
  expect(ui.queryByTestId('worker-deep-intake-area-0')).toBeNull()
  expect(ui.queryByTestId('worker-deep-intake-description-0')).toBeNull()
  expect(ui.queryByTestId('worker-deep-intake-before-0')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-deep-intake-after-0'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-add-item')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-add-item'))
  fireEvent.press(ui.getByTestId('worker-deep-intake-deep_cleaning-1'))
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-area-1'), '阳台')
  fireEvent.changeText(ui.getByTestId('worker-deep-intake-description-1'), '做深度清洁')
  fireEvent.press(ui.getByTestId('worker-deep-intake-before-1'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-after-1')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-after-1'))
  await waitFor(() => expect(persistDraftMedia).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(ui.getByTestId('worker-deep-intake-submit')).toBeEnabled())
  fireEvent.press(ui.getByTestId('worker-deep-intake-submit'))
  await waitFor(() => expect(ui.onSubmitted).toHaveBeenCalledTimes(1))
  expect(submit).toHaveBeenCalledTimes(1)
  const [original, fresh] = submit.mock.calls[0][1].items
  expect(original).toEqual({ item_id: original.item_id, category: 'maintenance', related_decision: 'complete_original',
    work_task_id: taskId, after_photo_urls: [`ref:${original.item_id}:after`] })
  expect(upload).not.toHaveBeenCalledWith('tok', expect.anything(), expect.objectContaining({ item_id: original.item_id, stage: 'before' }))
  expect(fresh).toEqual(expect.objectContaining({ category: 'deep_cleaning', related_decision: 'new_work' }))
})
