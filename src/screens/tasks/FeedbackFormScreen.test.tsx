import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert, Image, StyleSheet } from 'react-native'
import { I18nProvider } from '../../lib/i18n'

let mockUser = { id: 'inspector-1', username: 'inspector', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
let mockWorkTask: any = {
  id: 'w-feedback',
  business_identity: 'turnover:test-1',
  task_kind: 'inspection',
  source_type: 'cleaning_tasks',
  source_id: 'cleaning-1',
  title: '测试房源反馈',
  property: { id: 'property-1', code: 'TEST-1', address: '测试地址' },
}

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}))
jest.mock('../../lib/auth', () => ({ useAuth: () => {
  require('../../lib/mediaCaptureIdentity').setMediaCaptureSession(mockUser.id, 'test-token')
  return { token: 'test-token', user: mockUser }
} }))
jest.mock('../../lib/workTasksStore', () => ({
  getWorkTasksSnapshot: () => ({ items: mockWorkTask ? [mockWorkTask] : [] }),
}))
jest.mock('../../lib/storage', () => ({
  getJson: jest.fn(async () => null),
  readJsonState: jest.fn(async () => ({ status: 'missing', value: null })),
  setJson: jest.fn(async () => {}),
  remove: jest.fn(async () => {}),
}))
jest.mock('../../lib/inspectionPanelFeedbackDraft', () => ({
  clearInspectionPanelFeedbackDraft: jest.fn(async () => {}),
  getInspectionPanelFeedbackDraft: jest.fn(async () => null),
  setInspectionPanelFeedbackDraft: jest.fn(async () => {}),
}))
jest.mock('../../lib/localMediaDrafts', () => ({
  deleteDraftMedia: jest.fn(),
  draftFileExists: jest.fn(() => true),
  draftMimeTypeFrom: jest.fn(() => 'image/jpeg'),
  persistCompressedDraftMedia: jest.fn(async () => ({ localUri: 'file:///feedback.jpg', name: 'feedback.jpg', mimeType: 'image/jpeg' })),
}))
jest.mock('../../lib/cleaningMediaCache', () => ({
  loadCleaningMediaImage: jest.fn(async () => ({ uri: 'file:///cache/private-media.jpg', failure: null })),
  removeCleaningMediaCachedImage: jest.fn(async () => {}),
  getCleaningMediaCacheEpoch: jest.fn(() => 0),
  subscribeCleaningMediaCache: jest.fn(() => () => {}),
}))
jest.mock('../../lib/fieldMaintenanceCompletion', () => ({
  getFieldMaintenanceAccess: jest.fn(async () => ({can_record_completion:true,existing:[]})),
  recordFieldMaintenanceCompletion: jest.fn(async () => ({ok:true,id:'original-maint',workflow_status:'pending_review'})),
}))
jest.mock('../../lib/api', () => ({
  completePropertyFeedbackProject: jest.fn(async () => ({})),
  checkDeepCleaningRecordCompletionAccess: jest.fn(async () => undefined),
  listDeepCleaningExecutors: jest.fn(async () => [{ id: 'inspector-1', name: 'Inspector' }, { id: 'cleaner-2', name: 'Cleaner Two' }]),
  recordDeepCleaningCompletion: jest.fn(async () => ({ ok: true, id: 'fixture-deep', status: 'pending_review', workflow_status: 'pending_review' })),
  correctPropertyMaintenanceCompletion: jest.fn(async () => ({})),
  createPropertyFeedback: jest.fn(async () => ({})),
  createPropertyFeedbackBatch: jest.fn(async () => ({})),
  createPropertyFeedbackProject: jest.fn(async () => ({})),
  deletePropertyFeedback: jest.fn(async () => ({})),
  listDailyNecessityOptions: jest.fn(async () => []),
  listPropertyFeedbacks: jest.fn(async () => []),
  movePropertyFeedback: jest.fn(async () => ({})),
  updatePropertyFeedback: jest.fn(async () => ({})),
  updatePropertyFeedbackProject: jest.fn(async () => ({})),
  uploadCleaningMedia: jest.fn(async () => ({ key: 'cleaning/feedback.jpg', url: 'https://example.test/feedback.jpg' })),
}))

test('照片从本地引用切换为远程引用时保持同一渲染 key', () => {
  const { feedbackPhotoStableKey } = require('./FeedbackFormScreen') as typeof import('./FeedbackFormScreen')
  const localUri = 'file:///stable-before.jpg'
  const remoteReference = 'cleaning/stable-before.jpg'
  expect(feedbackPhotoStableKey(localUri, 0, {})).toBe(`${localUri}-0`)
  expect(feedbackPhotoStableKey(remoteReference, 0, { [remoteReference]: localUri })).toBe(`${localUri}-0`)
})

test('深清提交期间显示固定阶段并锁定编辑，且携带稳定幂等键', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; setJson: jest.Mock }
  const api = require('../../lib/api') as { createPropertyFeedback: jest.Mock; listPropertyFeedbacks: jest.Mock }
  const imagePicker = require('expo-image-picker') as { launchImageLibraryAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock }
  let resolveCreate: ((value: any) => void) | null = null
  let resolvePicker: ((value: any) => void) | null = null
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'inspector-1',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-1',
    source_binding_status: 'confirmed',
    source_binding_reason: 'exact',
    kind: 'deep_cleaning',
    maintenanceDrafts: [],
    deepCleaningDrafts: [{
      clientId: 'deep-stable-submit',
      area: '浴室',
      detail: '锁定编辑验证',
      media: ['cleaning/stable-before.jpg'],
      submitAsCompleted: false,
      completionNote: '',
      completionAfterPhotos: [],
      completionStartedAt: null,
      completionEndedAt: null,
    }],
    dailyDrafts: [],
    localPreviewByReference: { 'cleaning/stable-before.jpg': 'file:///stable-before.jpg' },
    localPhotoMetaByUri: {},
    updated_at: Date.now(),
  } })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  mockFeedbackHistory(api, () => editableMaintenanceFeedback({
    capabilities: {
      can_edit_content: false,
      can_edit_completion_content: true,
      can_correct_completion: false,
      can_delete: true,
      can_move_category: true,
    },
  }))
  api.createPropertyFeedback.mockReset().mockImplementation(() => new Promise((resolve) => { resolveCreate = resolve }))
  imagePicker.launchImageLibraryAsync.mockReset().mockImplementation(() => new Promise((resolve) => { resolvePicker = resolve }))
  localMedia.persistCompressedDraftMedia.mockClear()
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-stable-submit', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('锁定编辑验证')).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '相册选择' }))
  await waitFor(() => expect(imagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1))
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.createPropertyFeedback).toHaveBeenCalledTimes(1))
  expect(api.createPropertyFeedback).toHaveBeenCalledWith('test-token', expect.objectContaining({
    submit_id: 'feedback-submit:deep-stable-submit',
    step_key: 'deep_cleaning:create',
    client_item_id: 'deep-stable-submit',
  }))
  expect(ui.getAllByText('保存反馈 1/1')).toHaveLength(2)
  expect(ui.getByTestId('feedback-submit-progress')).toBeTruthy()
  expect(ui.getByDisplayValue('锁定编辑验证').props.editable).toBe(false)
  expect(ui.queryByRole('button', { name: '删除照片 1' })).toBeNull()
  for (const name of ['编辑反馈记录', '调整反馈类型', '删除反馈记录']) {
    let actionButton: any = ui.getByRole('button', { name })
    while (actionButton && actionButton.props?.disabled !== true) actionButton = actionButton.parent
    expect(actionButton).toBeTruthy()
  }
  const submitLabel = ui.getAllByText('保存反馈 1/1')[1]
  let submitButton: any = submitLabel
  while (submitButton && submitButton.props?.disabled !== true) submitButton = submitButton.parent
  fireEvent.press(submitButton)
  expect(api.createPropertyFeedback).toHaveBeenCalledTimes(1)
  await act(async () => { resolvePicker?.({ canceled: false, assets: [{ uri: 'file:///late-picker.jpg', fileName: 'late-picker.jpg', mimeType: 'image/jpeg' }] }) })
  expect(localMedia.persistCompressedDraftMedia).not.toHaveBeenCalled()
  await act(async () => { resolveCreate?.({ id: 'deep-stable-feedback' }) })
  await waitFor(() => expect(ui.getByText('提交完成 1 条')).toBeTruthy())

  ui.unmount()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  api.createPropertyFeedback.mockReset().mockResolvedValue({})
  imagePicker.launchImageLibraryAsync.mockReset().mockResolvedValue({ canceled: true, assets: [] })
})

test('照片上传后草稿落盘失败会停止业务保存并保留本地上下文', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; setJson: jest.Mock }
  const api = require('../../lib/api') as { createPropertyFeedback: jest.Mock; listPropertyFeedbacks: jest.Mock; uploadCleaningMedia: jest.Mock }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'inspector-1', owner_property_identity: 'property-1', source_task_id: 'cleaning-1',
    source_binding_status: 'confirmed', source_binding_reason: 'exact', kind: 'deep_cleaning', maintenanceDrafts: [],
    deepCleaningDrafts: [{ clientId: 'deep-checkpoint-fail', area: '浴室', detail: '落盘失败验证', media: ['file:///checkpoint-before.jpg'], submitAsCompleted: false, completionNote: '', completionAfterPhotos: [], completionStartedAt: null, completionEndedAt: null }],
    dailyDrafts: [], localPreviewByReference: {}, localPhotoMetaByUri: { 'file:///checkpoint-before.jpg': { name: 'checkpoint-before.jpg', mimeType: 'image/jpeg', mediaId: 'checkpoint-before.jpg', capturedAt: '2026-11-12T04:32:00Z', captured_by_user_id: 'inspector-1', watermarkText: 'TEST-1 inspector' } }, updated_at: Date.now(),
  } })
  let failResolvedReferenceWrites = true
  storage.setJson.mockReset().mockImplementation(async (_key: string, value: any) => {
    if (failResolvedReferenceWrites && value?.deepCleaningDrafts?.[0]?.media?.[0] === 'cleaning/checkpoint-before.jpg') throw new Error('storage_write_failed')
  })
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.uploadCleaningMedia.mockReset().mockResolvedValue({ key: 'cleaning/checkpoint-before.jpg' })
  api.createPropertyFeedback.mockReset().mockResolvedValue({ id: 'deep-checkpoint-feedback' })
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-checkpoint-fail', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('落盘失败验证')).toBeTruthy())
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(ui.getByText('提交已暂停')).toBeTruthy())
  expect(ui.getByText('照片已上传，但本机进度保存失败。请保持本页并安全重试；不会继续提交业务记录。')).toBeTruthy()
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(ui.getByDisplayValue('落盘失败验证')).toBeTruthy()

  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(storage.setJson.mock.calls.filter((call) => call[1]?.deepCleaningDrafts?.[0]?.media?.[0] === 'cleaning/checkpoint-before.jpg').length).toBeGreaterThanOrEqual(2))
  await waitFor(() => expect(ui.getByText('提交记录')).toBeTruthy())
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)

  failResolvedReferenceWrites = false
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.createPropertyFeedback).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(ui.getByText('提交完成 1 条')).toBeTruthy())
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)

  ui.unmount()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  api.uploadCleaningMedia.mockReset().mockResolvedValue({ key: 'cleaning/feedback.jpg', url: 'https://example.test/feedback.jpg' })
  api.createPropertyFeedback.mockReset().mockResolvedValue({})
})

test('业务保存成功但历史刷新失败时保持已保存状态且不提示重复提交', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; setJson: jest.Mock }
  const api = require('../../lib/api') as { createPropertyFeedback: jest.Mock; listPropertyFeedbacks: jest.Mock }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'inspector-1', owner_property_identity: 'property-1', source_task_id: 'cleaning-1',
    source_binding_status: 'confirmed', source_binding_reason: 'exact', kind: 'deep_cleaning', maintenanceDrafts: [],
    deepCleaningDrafts: [{ clientId: 'deep-refresh-fail', area: '浴室', detail: '刷新失败验证', media: ['cleaning/refresh-before.jpg'], submitAsCompleted: false, completionNote: '', completionAfterPhotos: [], completionStartedAt: null, completionEndedAt: null }],
    dailyDrafts: [], localPreviewByReference: { 'cleaning/refresh-before.jpg': 'file:///refresh-before.jpg' }, localPhotoMetaByUri: {}, updated_at: Date.now(),
  } })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  let listCalls = 0
  api.listPropertyFeedbacks.mockReset().mockImplementation(async () => {
    listCalls += 1
    if (listCalls <= 3) return []
    throw new Error('refresh_unavailable')
  })
  api.createPropertyFeedback.mockReset().mockResolvedValue({ id: 'deep-refresh-feedback' })
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-refresh-fail', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('刷新失败验证')).toBeTruthy())
  await waitFor(() => expect(api.listPropertyFeedbacks).toHaveBeenCalledTimes(5))
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(ui.getByText('业务已保存 1 条')).toBeTruthy())
  expect(ui.getByText(/历史列表刷新失败.*不要重复提交/)).toBeTruthy()
  expect(api.createPropertyFeedback).toHaveBeenCalledTimes(1)
  expect(alert.mock.calls.some((call) => String(call[1] || '').includes('已成功保存 1 条，但历史列表刷新失败'))).toBe(true)

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.createPropertyFeedback.mockReset().mockResolvedValue({})
})

test('检查人员可进入房源反馈并选择维修类型', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={navigation} route={{ key: 'feedback', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => {
    expect(ui.getByText('选择反馈类型')).toBeTruthy()
    expect(ui.getByText('请先选择反馈类型')).toBeTruthy()
  })

  fireEvent.press(ui.getAllByText('房源维修')[0])
  await waitFor(() => {
    expect(ui.getByText('维修记录 1')).toBeTruthy()
    expect(ui.getByText('问题区域')).toBeTruthy()
  })

  const cameraButton = ui.getByRole('button', { name: '拍照上传' })
  const libraryButton = ui.getByRole('button', { name: '相册选择' })
  const resolvePressableStyle = (node: any) => StyleSheet.flatten(typeof node.props.style === 'function' ? node.props.style({ pressed: false }) : node.props.style)
  expect(resolvePressableStyle(cameraButton)).toMatchObject({ flex: 1, minWidth: 0, minHeight: 44 })
  expect(resolvePressableStyle(libraryButton)).toMatchObject({ flex: 1, minWidth: 0, minHeight: 44 })
})

test('清洁和检查人员都能查看同一任务房源已报问题', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'feedback-1',
    property_id: 'property-1',
    kind: 'maintenance',
    area: '客厅',
    detail: '水龙头漏水',
    media_urls: [],
    created_at: '2026-08-04T00:00:00.000Z',
    status: 'open',
  }])

  const renderForRole = async (role: string) => {
    mockUser = { id: `${role}-1`, username: role, role, roles: [role] }
    const ui = render(
      <I18nProvider>
        <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: `feedback-${role}`, name: 'FeedbackForm', params: { taskId: 'w-feedback', source: 'inspection_panel_batch' } }} />
      </I18nProvider>,
    )
    await waitFor(() => {
      expect(ui.getByText('房源历史反馈')).toBeTruthy()
      expect(ui.getByText('客厅：水龙头漏水')).toBeTruthy()
    })
    expect(listPropertyFeedbacks).toHaveBeenCalledWith('test-token', expect.objectContaining({ property_id: 'property-1', source_task_id: 'cleaning-1' }))
    ui.unmount()
  }

  await renderForRole('cleaner')
  listPropertyFeedbacks.mockClear()
  await renderForRole('cleaning_inspector')
  mockUser = { id: 'inspector-1', username: 'inspector', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
})

test('仅查看反馈权限隐藏新增和记录编辑入口', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'feedback-read-only-1',
    property_id: 'property-1',
    source_task_id: 'cleaning-1',
    kind: 'maintenance',
    area: '客厅',
    detail: '墙面划痕',
    media_urls: [],
    created_at: '2026-08-04T00:00:00.000Z',
    status: 'open',
    capabilities: { can_edit_content: true, can_delete: true, can_move_category: true },
  }])
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-read-only', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1', readOnly: true } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByTestId('feedback-history-read-only-banner')).toBeTruthy())
  expect(ui.queryByText('选择反馈类型')).toBeNull()
  expect(ui.queryByRole('button', { name: '编辑反馈记录' })).toBeNull()
  expect(ui.queryByRole('button', { name: '删除反馈记录' })).toBeNull()
})

test('房源历史不水合旧授权缓存，等待当前服务器确认后才显示', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { getJson: jest.Mock }
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  storage.getJson.mockImplementation(async (key: string) => String(key).startsWith('feedback_property_history_v2_')
    ? {
        pending: [{
          id: 'cached-editable-feedback',
          property_id: 'property-1',
          source_task_id: 'cleaning-1',
          kind: 'maintenance',
          area: '客厅',
          detail: '缓存中的旧报修',
          media_urls: [],
          created_at: '2026-08-04T00:00:00.000Z',
          status: 'open',
          capabilities: { can_edit_content: true, can_delete: true, can_move_category: true },
        }],
        resolved: [],
        updated_at: Date.now(),
      }
    : null)
  listPropertyFeedbacks.mockImplementation(() => new Promise(() => {}))

  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-read-only-cache', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1', readOnly: true } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(listPropertyFeedbacks).toHaveBeenCalled())
  expect(ui.queryByText('客厅：缓存中的旧报修')).toBeNull()
  expect(ui.queryByRole('button', { name: '编辑反馈记录' })).toBeNull()
  expect(ui.queryByRole('button', { name: '调整反馈类型' })).toBeNull()
  expect(ui.queryByRole('button', { name: '删除反馈记录' })).toBeNull()
  ui.unmount()
  storage.getJson.mockImplementation(async () => null)
  listPropertyFeedbacks.mockResolvedValue([])
})

test('只读历史入口不发现、迁移、重绑或清理旧任务草稿', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as {
    getJson: jest.Mock
    remove: jest.Mock
    setJson: jest.Mock
  }
  const api = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  const oldKey = 'feedback_form_draft_v1_inspector-1_property-1-active-projection'
  storage.getJson.mockReset().mockImplementation(async (key: string) => key === oldKey ? {
    version: 1,
    kind: 'deep_cleaning',
    maintenanceDrafts: [],
    deepCleaningDrafts: [{
      clientId: 'read-only-must-not-touch',
      area: '浴室',
      detail: '活动任务七图草稿',
      media: Array.from({ length: 4 }, (_, index) => `file:///readonly-before-${index + 1}.jpg`),
      submitAsCompleted: true,
      completionNote: '已完成',
      completionAfterPhotos: Array.from({ length: 3 }, (_, index) => `file:///readonly-after-${index + 1}.jpg`),
      completionStartedAt: '2026-11-02T09:00:00.000Z',
      completionEndedAt: '2026-11-02T10:00:00.000Z',
    }],
    dailyDrafts: [],
    updated_at: Date.now(),
  } : null)
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  api.listPropertyFeedbacks.mockReset().mockImplementation(() => new Promise(() => {}))
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-read-only-no-draft-migration', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1', readOnly: true } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByTestId('feedback-history-read-only-banner')).toBeTruthy())
  await waitFor(() => expect(api.listPropertyFeedbacks).toHaveBeenCalled())
  expect(storage.getJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v'))).toBe(false)
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v'))).toBe(false)
  expect(alert.mock.calls.some((call) => call[0] === '发现旧任务草稿')).toBe(false)
  expect(ui.queryByDisplayValue('活动任务七图草稿')).toBeNull()

  ui.unmount()
  alert.mockRestore()
  storage.getJson.mockReset().mockResolvedValue(null)
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
})

test('检查批次反馈照片会持久化稳定 media id 供提交队列续传', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const imagePicker = require('expo-image-picker') as { launchCameraAsync: jest.Mock }
  const panelDraft = require('../../lib/inspectionPanelFeedbackDraft') as { setInspectionPanelFeedbackDraft: jest.Mock }
  imagePicker.launchCameraAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///inspection-feedback-picked.jpg', fileName: 'inspection-feedback.jpg', mimeType: 'image/jpeg' }],
  })
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'inspection-feedback-media-id', name: 'FeedbackForm', params: { taskId: 'w-feedback', source: 'inspection_panel_batch' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('房源维修')[0])
  fireEvent.press(ui.getByText('客厅'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述问题'), '水龙头松动')
  fireEvent.press(ui.getByRole('button', { name: '拍照上传' }))

  await waitFor(() => expect(panelDraft.setInspectionPanelFeedbackDraft).toHaveBeenCalledWith(
    'w-feedback',
    expect.objectContaining({
      photo_meta: expect.objectContaining({
        'file:///feedback.jpg': expect.objectContaining({ media_id: expect.stringMatching(/^feedback-/) }),
      }),
    }),
  ))
})

test('历史反馈操作入口只按服务端 capability 显示', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'feedback-capability-1',
    property_id: 'property-1',
    kind: 'daily_necessities',
    item_name: '纸巾',
    quantity: 1,
    detail: '纸巾不足',
    media_urls: [],
    created_at: '2026-08-06T00:00:00.000Z',
    status: 'need_replace',
    capabilities: { can_edit_content: true, can_delete: false, can_move_category: false },
  }])
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-capability', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  expect(ui.queryByRole('button', { name: '调整反馈类型' })).toBeNull()
  expect(ui.queryByRole('button', { name: '删除反馈记录' })).toBeNull()
})

test('历史反馈加载失败时隐藏后端细节并允许重试', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  const rawError = 'property_feedbacks_failed: maintenance:column m.feedback_source does not exist'
  listPropertyFeedbacks.mockRejectedValueOnce(new Error(rawError))
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-error', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => {
    expect(ui.getByText('历史反馈暂时无法加载，请稍后重试。')).toBeTruthy()
  })
  expect(ui.queryByText(rawError)).toBeNull()

  const callsBeforeRetry = listPropertyFeedbacks.mock.calls.length
  listPropertyFeedbacks.mockResolvedValue([])
  fireEvent.press(ui.getByRole('button', { name: '重新加载历史反馈' }))
  await waitFor(() => {
    expect(listPropertyFeedbacks.mock.calls.length).toBe(callsBeforeRetry + 5)
  })
})

test('反馈照片先保留本地副本，上传失败可重试且完成提交不重复创建反馈或项目', async () => {
  const previousUser = mockUser
  mockUser = {...mockUser,role:'admin',roles:['admin']}
  try {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const imagePicker = require('expo-image-picker') as { launchCameraAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock }
  const api = require('../../lib/api') as {
    completePropertyFeedbackProject: jest.Mock
    createPropertyFeedback: jest.Mock
    createPropertyFeedbackProject: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  imagePicker.launchCameraAsync.mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///picked.jpg', fileName: 'picked.jpg', mimeType: 'image/jpeg' }],
  })
  localMedia.persistCompressedDraftMedia
    .mockResolvedValueOnce({ localUri: 'file:///feedback-before.jpg', name: 'feedback-before.jpg', mimeType: 'image/jpeg' })
    .mockResolvedValueOnce({ localUri: 'file:///feedback-after.jpg', name: 'feedback-after.jpg', mimeType: 'image/jpeg' })
  api.uploadCleaningMedia
    .mockRejectedValueOnce(new Error('temporary_network_failure'))
    .mockResolvedValue({ key: 'cleaning/feedback.jpg', url: 'https://example.test/feedback.jpg' })
  api.createPropertyFeedback.mockResolvedValue({ existing_id: 'feedback-1' })
  api.createPropertyFeedbackProject.mockResolvedValue({ item: { id: 'project-1' } })
  api.completePropertyFeedbackProject.mockRejectedValueOnce(new Error('temporary_network_failure')).mockResolvedValue({ ok: true })

  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-complete', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('房源维修')[0])
  fireEvent.press(ui.getByText('客厅'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述问题'), '水龙头松动')
  fireEvent.press(ui.getByText('已完成'))

  fireEvent.press(ui.getAllByRole('button', { name: '拍照上传' })[0])
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(1))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  const imageSources = ui.UNSAFE_getAllByType(Image).map((node) => node.props.source)
  expect(imageSources).toContainEqual({ uri: 'file:///feedback-before.jpg' })

  fireEvent.press(ui.getAllByRole('button', { name: '拍照上传' })[1])
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(2))
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1))
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(ui.UNSAFE_getAllByType(Image).map((node) => node.props.source)).toContainEqual({ uri: 'file:///feedback-before.jpg' })
  await waitFor(() => expect(ui.getByText('提交记录').parent?.props.disabled).toBeFalsy())

  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(api.completePropertyFeedbackProject).toHaveBeenCalledTimes(1))
  expect(api.uploadCleaningMedia).toHaveBeenLastCalledWith(
    'test-token',
    expect.objectContaining({ uri: 'file:///feedback-after.jpg', mimeType: 'image/jpeg' }),
    expect.objectContaining({ purpose: 'feedback', task_id: 'cleaning-1', media_id: expect.any(String) }),
    { skipImageCompression: true },
  )
  expect(api.createPropertyFeedback).toHaveBeenCalledWith('test-token', expect.objectContaining({ source_task_id: 'cleaning-1' }))
  expect(api.completePropertyFeedbackProject).toHaveBeenCalledWith('test-token', 'maintenance', 'feedback-1', 'project-1', expect.objectContaining({ source_task_id: 'cleaning-1' }))

  await waitFor(() => expect(ui.getByText('提交记录').parent?.props.disabled).toBeFalsy())
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.completePropertyFeedbackProject).toHaveBeenCalledTimes(2))
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(3)
  expect(api.createPropertyFeedback).toHaveBeenCalledTimes(1)
  expect(api.createPropertyFeedbackProject).toHaveBeenCalledTimes(1)
  } finally {mockUser = previousUser}
})

test('缺少真实来源时不会用投影 id 上传或提交，也不会猜测多个同房源来源', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as { createPropertyFeedback: jest.Mock; uploadCleaningMedia: jest.Mock; listPropertyFeedbacks: jest.Mock }
  const originalTask = mockWorkTask
  mockWorkTask = {
    ...originalTask,
    source_type: 'work_tasks',
    source_id: '',
    active_source_ids: ['cleaning-a', 'cleaning-b'],
    read_only_views: { feedback_source_id: null },
  }
  api.createPropertyFeedback.mockClear()
  api.uploadCleaningMedia.mockClear()
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-missing-source', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByTestId('feedback-source-missing-banner')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('提交记录'))
  expect(alert).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('已停止上传和提交'))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()

  ui.unmount()
  alert.mockRestore()
  mockWorkTask = originalTask
})

test('无 owner 元数据的 v1 草稿不会被读取、展示、迁移或删除', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { getJson: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  const oldKey = 'feedback_form_draft_v1_a_b_c_projection-old'
  storage.getJson.mockReset().mockImplementation(async (key: string) => key === oldKey ? {
    version: 1,
    kind: 'deep_cleaning',
    deepCleaningDrafts: [{ detail: '另一账号的旧草稿', media: ['file:///private.jpg'] }],
    updated_at: Date.now(),
  } : null)
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'legacy-owner-unverified', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  expect(storage.getJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v1_'))).toBe(false)
  expect(ui.queryByDisplayValue('另一账号的旧草稿')).toBeNull()
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => call[0] === oldKey)).toBe(false)
  expect(alert.mock.calls.some((call) => call[0] === '发现旧任务草稿')).toBe(false)

  ui.unmount()
  alert.mockRestore()
  storage.getJson.mockReset().mockResolvedValue(null)
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('v2 草稿 owner 不匹配时不展示也不覆盖或删除', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'another-user',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-1',
    kind: 'deep_cleaning',
    deepCleaningDrafts: [{ detail: 'owner 不匹配草稿', media: ['file:///private-v2.jpg'] }],
    updated_at: Date.now(),
  } })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'v2-owner-mismatch', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())
  expect(ui.getByText('当前文字和照片仅保留在本页面内存中。请勿关闭、返回或离开本页；系统没有覆盖或删除原草稿。')).toBeTruthy()
  expect(ui.queryByDisplayValue('owner 不匹配草稿')).toBeNull()
  fireEvent.press(ui.getByTestId('feedback-draft-storage-retry'))
  const retryPrompt = alert.mock.calls.find((call) => call[0] === '重新读取本机草稿？')
  const retryButton = (retryPrompt?.[2] as any[])?.find((button) => button.text === '安全重试')
  await act(async () => {
    retryButton?.onPress?.()
  })
  await waitFor(() => expect(storage.readJsonState).toHaveBeenCalledTimes(2))
  expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy()
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('v2 草稿读取失败时保持锁定，不以空表单覆盖或删除原草稿', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  storage.readJsonState
    .mockReset()
    .mockRejectedValueOnce(new Error('simulated_draft_read_failure'))
    .mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'v2-read-failure', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(storage.readJsonState.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(true))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '读取恢复后的内存草稿')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  fireEvent.press(ui.getByTestId('feedback-draft-storage-retry'))
  const retryPrompt = alert.mock.calls.find((call) => call[0] === '重新读取本机草稿？')
  expect(retryPrompt?.[1]).toEqual(expect.stringContaining('不会读取或绑定其他账号的草稿'))
  const retryButton = (retryPrompt?.[2] as any[])?.find((button) => button.text === '安全重试')
  await act(async () => {
    retryButton?.onPress?.()
  })
  await waitFor(() => expect(storage.setJson).toHaveBeenCalledWith(
    expect.stringContaining('feedback_form_draft_v2_'),
    expect.objectContaining({
      owner_user_id: 'inspector-1',
      owner_property_identity: 'property-1',
      deepCleaningDrafts: [expect.objectContaining({ detail: '读取恢复后的内存草稿' })],
    }),
  ))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
  expect(ui.queryByTestId('feedback-draft-storage-locked-banner')).toBeNull()

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('v2 草稿 JSON 损坏时保持锁定并保留原始存储', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'invalid', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'v2-corrupt-json', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(storage.readJsonState).toHaveBeenCalledWith(expect.stringContaining('feedback_form_draft_v2_')))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())
  expect(ui.getByTestId('feedback-draft-storage-retry')).toBeTruthy()
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)

  ui.unmount()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('v2 草稿写入失败时显示内存警告，安全重试成功后才显示已保存', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  let draftWriteAttempts = 0
  storage.setJson.mockReset().mockImplementation(async (key: string) => {
    if (String(key).startsWith('feedback_form_draft_v2_')) {
      draftWriteAttempts += 1
      if (draftWriteAttempts === 1) throw new Error('simulated_draft_write_failure')
    }
  })
  storage.remove.mockReset().mockResolvedValue(undefined)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'v2-write-failure', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '写入失败后重试')
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  fireEvent.press(ui.getByTestId('feedback-draft-storage-retry'))
  const retryPrompt = alert.mock.calls.find((call) => call[0] === '重新读取本机草稿？')
  const retryButton = (retryPrompt?.[2] as any[])?.find((button) => button.text === '安全重试')
  await act(async () => {
    retryButton?.onPress?.()
  })
  await waitFor(() => expect(draftWriteAttempts).toBe(2))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
  expect(ui.queryByTestId('feedback-draft-storage-locked-banner')).toBeNull()

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('已保存状态只对应精确当前快照，新编辑防抖和写入期间不虚假显示已保存', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  let draftWriteAttempts = 0
  let resolvePendingWrite: (() => void) | null = null
  const pendingWrite = new Promise<void>((resolve) => {
    resolvePendingWrite = resolve
  })
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockImplementation((key: string) => {
    if (!String(key).startsWith('feedback_form_draft_v2_')) return Promise.resolve()
    draftWriteAttempts += 1
    return draftWriteAttempts === 2 ? pendingWrite : Promise.resolve()
  })
  storage.remove.mockReset().mockResolvedValue(undefined)
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'draft-exact-saved-state', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  const detailInput = ui.getByPlaceholderText('请描述需要深清的整体问题')
  fireEvent.changeText(detailInput, '第一版已保存')
  await waitFor(() => expect(draftWriteAttempts).toBe(1))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())

  fireEvent.changeText(detailInput, '第二版正在保存')
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  await waitFor(() => expect(draftWriteAttempts).toBe(2))
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  await act(async () => {
    resolvePendingWrite?.()
    await pendingWrite
  })
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())

  ui.unmount()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('重叠自动保存时旧失败不会让新成功与内部锁失配', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  let rejectFirstWrite: ((error: Error) => void) | null = null
  const firstWrite = new Promise<void>((_resolve, reject) => {
    rejectFirstWrite = reject
  })
  const draftPayloads: any[] = []
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockImplementation((key: string, value: any) => {
    if (!String(key).startsWith('feedback_form_draft_v2_')) return Promise.resolve()
    draftPayloads.push(value)
    return draftPayloads.length === 1 ? firstWrite : Promise.resolve()
  })
  storage.remove.mockReset().mockResolvedValue(undefined)
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'draft-overlapping-write', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  const detailInput = ui.getByPlaceholderText('请描述需要深清的整体问题')
  fireEvent.changeText(detailInput, '延迟失败 A')
  await waitFor(() => expect(draftPayloads).toHaveLength(1))
  fireEvent.changeText(detailInput, '排队成功 B')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(draftPayloads).toHaveLength(1)
  await act(async () => {
    rejectFirstWrite?.(new Error('simulated_stale_write_failure'))
    await firstWrite.catch(() => undefined)
  })
  await waitFor(() => expect(draftPayloads).toHaveLength(2))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
  expect(ui.queryByTestId('feedback-draft-storage-locked-banner')).toBeNull()

  fireEvent.changeText(detailInput, '后续编辑 C')
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  await waitFor(() => expect(draftPayloads).toHaveLength(3))
  expect(draftPayloads[2]).toEqual(expect.objectContaining({
    deepCleaningDrafts: [expect.objectContaining({ detail: '后续编辑 C' })],
  }))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())

  ui.unmount()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('旧 owner 延迟写入在账号切换后不会显示或绑定到新 owner', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  const originalUser = mockUser
  let resolveOldOwnerWrite: (() => void) | null = null
  const oldOwnerWrite = new Promise<void>((resolve) => {
    resolveOldOwnerWrite = resolve
  })
  const draftWrites: { key: string; value: any }[] = []
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockImplementation((key: string, value: any) => {
    if (!String(key).startsWith('feedback_form_draft_v2_')) return Promise.resolve()
    draftWrites.push({ key, value })
    return draftWrites.length === 1 ? oldOwnerWrite : Promise.resolve()
  })
  storage.remove.mockReset().mockResolvedValue(undefined)
  const renderScreen = () => (
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'draft-owner-switch', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>
  )
  const ui = render(renderScreen())

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '旧账号私有草稿')
  await waitFor(() => expect(draftWrites).toHaveLength(1))
  expect(draftWrites[0].value.owner_user_id).toBe('inspector-1')

  mockUser = { id: 'second-user', username: 'second', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
  ui.rerender(renderScreen())
  expect(ui.queryByDisplayValue('旧账号私有草稿')).toBeNull()
  expect(ui.queryByTestId('feedback-draft-storage-saved-banner')).toBeNull()
  await act(async () => {
    resolveOldOwnerWrite?.()
    await oldOwnerWrite
  })
  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  expect(ui.queryByDisplayValue('旧账号私有草稿')).toBeNull()
  expect(draftWrites.some((write) => write.value.owner_user_id === 'second-user' && write.value.deepCleaningDrafts?.some((draft: any) => draft.detail === '旧账号私有草稿'))).toBe(false)

  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '新账号草稿')
  await waitFor(() => expect(draftWrites.some((write) => write.value.owner_user_id === 'second-user')).toBe(true))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())

  ui.unmount()
  mockUser = originalUser
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('当前用户身份为空时不在 anon 范围写入或删除反馈草稿', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  const originalUser = mockUser
  mockUser = { id: '', username: '', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'draft-owner-missing-user', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())
  expect(storage.readJsonState).not.toHaveBeenCalled()
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '身份未完成水合')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)

  ui.unmount()
  mockUser = originalUser
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('当前房源身份为空时不在 no-property 范围写入或删除反馈草稿', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; remove: jest.Mock; setJson: jest.Mock }
  const originalTask = mockWorkTask
  mockWorkTask = {
    ...originalTask,
    property_id: '',
    property: { id: '', code: '', address: '待水合房源' },
  }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'draft-owner-missing-property', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())
  expect(storage.readJsonState).not.toHaveBeenCalled()
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '房源未完成水合')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  expect(storage.setJson.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)
  expect(storage.remove.mock.calls.some((call) => String(call[0]).startsWith('feedback_form_draft_v2_'))).toBe(false)

  ui.unmount()
  mockWorkTask = originalTask
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
  storage.remove.mockReset().mockResolvedValue(undefined)
})

test('深清四张前图三张后图在来源失效后完整保留，重试不重复上传', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const imagePicker = require('expo-image-picker') as { launchImageLibraryAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock; deleteDraftMedia: jest.Mock }
  const storage = require('../../lib/storage') as { getJson: jest.Mock; setJson: jest.Mock }
  const api = require('../../lib/api') as {
    recordDeepCleaningCompletion: jest.Mock
    completePropertyFeedbackProject: jest.Mock
    createPropertyFeedback: jest.Mock
    createPropertyFeedbackProject: jest.Mock
    listPropertyFeedbacks: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  storage.getJson.mockReset().mockResolvedValue(null)
  storage.setJson.mockClear()
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.createPropertyFeedback.mockClear()
  api.recordDeepCleaningCompletion
    .mockReset()
    .mockRejectedValueOnce(Object.assign(new Error('source missing'), { status: 404, code: 'property_feedback_source_task_not_found' }))
    .mockResolvedValueOnce({ id: 'deep-feedback-1', workflow_status: 'pending_review' })
  api.createPropertyFeedbackProject.mockReset().mockResolvedValue({ item: { id: 'deep-project-1' } })
  api.completePropertyFeedbackProject.mockReset().mockResolvedValue({ ok: true })
  api.uploadCleaningMedia.mockReset().mockImplementation(async (_token: string, file: { uri: string }) => ({
    key: `cleaning/${file.uri.split('/').pop()}`,
  }))
  localMedia.deleteDraftMedia.mockClear()
  const localUris = Array.from({ length: 7 }, (_, index) => `file:///deep-local-${index + 1}.jpg`)
  localMedia.persistCompressedDraftMedia
    .mockReset()
    .mockImplementation(async () => {
      const localUri = localUris[localMedia.persistCompressedDraftMedia.mock.calls.length - 1]
      return { localUri, name: localUri.split('/').pop(), mimeType: 'image/jpeg' }
    })
  imagePicker.launchImageLibraryAsync
    .mockReset()
    .mockResolvedValueOnce({
      canceled: false,
      assets: Array.from({ length: 4 }, (_, index) => ({ uri: `file:///picked-before-${index + 1}.jpg`, fileName: `before-${index + 1}.jpg`, mimeType: 'image/jpeg' })),
    })
    .mockResolvedValueOnce({
      canceled: false,
      assets: Array.from({ length: 3 }, (_, index) => ({ uri: `file:///picked-after-${index + 1}.jpg`, fileName: `after-${index + 1}.jpg`, mimeType: 'image/jpeg' })),
    })
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-seven-photo-retry', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('选择反馈类型')).toBeTruthy())
  fireEvent.press(ui.getAllByText('深度清洁')[0])
  fireEvent.press(ui.getByText('浴室'))
  fireEvent.changeText(ui.getByPlaceholderText('请描述需要深清的整体问题'), '浴室深度清洁')
  fireEvent.press(ui.getByText('已完成'))
  fireEvent.press(ui.getAllByText('请选择时间')[0])
  fireEvent.press(ui.getByText('确认时间'))
  fireEvent.press(ui.getByText('请选择时间'))
  fireEvent.press(ui.getByText('确认时间'))
  fireEvent.press(ui.getAllByRole('button', { name: '相册选择' })[0])
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(4))
  fireEvent.press(ui.getAllByRole('button', { name: '相册选择' })[1])
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(7))

  await waitFor(() => expect(ui.getByTestId('deep-executor-inspector-1')).toBeTruthy())
  fireEvent.press(ui.getByTestId('deep-executor-inspector-1'))
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
  const submitButton = ui.getByText('提交记录')
  fireEvent.press(submitButton)
  fireEvent.press(submitButton)
  await waitFor(() => expect(api.recordDeepCleaningCompletion).toHaveBeenCalledTimes(1))
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(7)
  expect(api.recordDeepCleaningCompletion).toHaveBeenCalledWith('test-token', expect.objectContaining({
    sourceTaskId: 'cleaning-1',
    assigneeId: 'inspector-1',
    beforePhotos: expect.arrayContaining(localUris.slice(0, 4).map((uri) => `cleaning/${uri.split('/').pop()}`)),
  }))
  expect(localMedia.deleteDraftMedia).not.toHaveBeenCalled()
  expect(ui.UNSAFE_getAllByType(Image).map((node) => node.props.source)).toEqual(expect.arrayContaining(localUris.map((uri) => ({ uri }))))
  await waitFor(() => expect(ui.getByText('提交记录').parent?.props.disabled).toBeFalsy())
  expect(storage.setJson).toHaveBeenCalledWith(expect.stringContaining('feedback_form_draft_v2_'), expect.objectContaining({
    owner_user_id: 'inspector-1',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-1',
    deepCleaningDrafts: [expect.objectContaining({
      media: expect.arrayContaining(localUris.slice(0, 4).map((uri) => `cleaning/${uri.split('/').pop()}`)),
      completionAfterPhotos: expect.arrayContaining(localUris.slice(4).map((uri) => `cleaning/${uri.split('/').pop()}`)),
    })],
    localPreviewByReference: expect.any(Object),
  }))

  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.recordDeepCleaningCompletion).toHaveBeenCalledTimes(2))
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(7)
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(api.recordDeepCleaningCompletion.mock.calls[0][1].recordId).toBe(api.recordDeepCleaningCompletion.mock.calls[1][1].recordId)
  expect(api.recordDeepCleaningCompletion.mock.calls[0][1].operationId).toBe(api.recordDeepCleaningCompletion.mock.calls[1][1].operationId)
  await waitFor(() => expect(localMedia.deleteDraftMedia).toHaveBeenCalledTimes(7))
})

test('照片上传返回 401 时提示重新登录并保留本地深清草稿', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { deleteDraftMedia: jest.Mock }
  const api = require('../../lib/api') as {
    createPropertyFeedback: jest.Mock
    listPropertyFeedbacks: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'inspector-1',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-1',
    source_binding_status: 'confirmed',
    source_binding_reason: 'exact',
    kind: 'deep_cleaning',
    maintenanceDrafts: [],
    deepCleaningDrafts: [{
      clientId: 'deep-upload-401',
      area: '浴室',
      detail: '上传登录失效',
      media: ['file:///deep-upload-401.jpg'],
      submitAsCompleted: false,
      completionNote: '',
      completionAfterPhotos: [],
      completionStartedAt: null,
      completionEndedAt: null,
    }],
    dailyDrafts: [],
    localPreviewByReference: {},
    localPhotoMetaByUri: { 'file:///deep-upload-401.jpg': { name: 'deep-upload-401.jpg', mimeType: 'image/jpeg', mediaId: 'deep-upload-401.jpg', capturedAt: '2026-11-12T04:32:00Z', captured_by_user_id: 'inspector-1', watermarkText: 'TEST-1 inspector' } },
    updated_at: Date.now(),
  } })
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.uploadCleaningMedia.mockReset().mockRejectedValue(Object.assign(new Error('expired'), { status: 401, code: 'UNAUTHORIZED' }))
  api.createPropertyFeedback.mockClear()
  localMedia.deleteDraftMedia.mockClear()
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-upload-401', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('上传登录失效')).toBeTruthy())
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    expect.any(String),
    '登录已失效，请重新登录；本页文字和照片已保留。',
  ))
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(localMedia.deleteDraftMedia).not.toHaveBeenCalled()
  expect(ui.getByDisplayValue('上传登录失效')).toBeTruthy()

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
})

test('MZ116 未知原账号旧照片暂停上传并保留草稿', async () => {
  const originalUser = mockUser
  const originalTask = mockWorkTask
  mockUser = { id: 'inspector-1', username: 'inspector', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
  mockWorkTask = { id: 'w-feedback', business_identity: 'turnover:test-1', task_kind: 'inspection', source_type: 'cleaning_tasks', source_id: 'cleaning-1', title: '测试房源反馈', property: { id: 'property-1', code: 'TEST-1', address: '测试地址' } }
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { deleteDraftMedia: jest.Mock }
  const api = require('../../lib/api') as {
    createPropertyFeedback: jest.Mock
    listPropertyFeedbacks: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'inspector-1',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-1',
    source_binding_status: 'confirmed',
    source_binding_reason: 'exact',
    kind: 'deep_cleaning',
    maintenanceDrafts: [],
    deepCleaningDrafts: [{
      clientId: 'deep-upload-401',
      area: '浴室',
      detail: '上传登录失效',
      media: ['file:///deep-upload-401.jpg'],
      submitAsCompleted: false,
      completionNote: '',
      completionAfterPhotos: [],
      completionStartedAt: null,
      completionEndedAt: null,
    }],
    dailyDrafts: [],
    localPreviewByReference: {},
    localPhotoMetaByUri: { 'file:///deep-upload-401.jpg': { name: 'deep-upload-401.jpg', mimeType: 'image/jpeg', mediaId: 'deep-upload-401.jpg', capturedAt: '2026-11-12T04:32:00Z', watermarkText: 'TEST-1 inspector' } },
    updated_at: Date.now(),
  } })
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.uploadCleaningMedia.mockReset().mockRejectedValue(Object.assign(new Error('expired'), { status: 401, code: 'UNAUTHORIZED' }))
  api.createPropertyFeedback.mockClear()
  localMedia.deleteDraftMedia.mockClear()
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-upload-401', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('上传登录失效')).toBeTruthy())
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(alert).toHaveBeenCalledWith(
    expect.any(String),
    '照片原操作账号未核实或已切换，已保留并暂停上传；请使用原账号核对，未记录的信息不会自动补写。',
  ))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(localMedia.deleteDraftMedia).not.toHaveBeenCalled()
  expect(ui.getByDisplayValue('上传登录失效')).toBeTruthy()

  ui.unmount()
  mockUser = originalUser
  mockWorkTask = originalTask
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
})

test('原子深清完工返回 403 时给出权限提示并保留已上传照片引用', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { deleteDraftMedia: jest.Mock }
  const api = require('../../lib/api') as {
    recordDeepCleaningCompletion: jest.Mock
    createPropertyFeedback: jest.Mock
    createPropertyFeedbackProject: jest.Mock
    listPropertyFeedbacks: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2,
    owner_user_id: 'inspector-1',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-1',
    source_binding_status: 'confirmed',
    source_binding_reason: 'exact',
    kind: 'deep_cleaning',
    maintenanceDrafts: [],
    deepCleaningDrafts: [{
      clientId: 'deep-project-403',
      area: '浴室',
      detail: '项目权限失效',
      media: ['cleaning/project-403-before.jpg'],
      submitAsCompleted: true,
      completionNote: '已完成',
      completionAfterPhotos: ['cleaning/project-403-after.jpg'],
      completionStartedAt: '2026-11-02T09:00:00.000Z',
      completionEndedAt: '2026-11-02T10:00:00.000Z',
    }],
    dailyDrafts: [],
    localPreviewByReference: {
      'cleaning/project-403-before.jpg': 'file:///project-403-before.jpg',
      'cleaning/project-403-after.jpg': 'file:///project-403-after.jpg',
    },
    localPhotoMetaByUri: {},
    updated_at: Date.now(),
  } })
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.uploadCleaningMedia.mockClear()
  api.createPropertyFeedback.mockReset().mockResolvedValue({ id: 'feedback-project-403' })
  api.recordDeepCleaningCompletion.mockReset().mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403, code: 'FORBIDDEN' }))
  localMedia.deleteDraftMedia.mockClear()
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-project-403', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('项目权限失效')).toBeTruthy())
  await waitFor(() => expect(ui.getByTestId('deep-executor-inspector-1')).toBeTruthy())
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.recordDeepCleaningCompletion).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(alert.mock.calls.some((call) => String(call[1] || '').includes('当前账号没有提交这条任务的权限'))).toBe(true))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(localMedia.deleteDraftMedia).not.toHaveBeenCalled()
  expect(ui.getByDisplayValue('项目权限失效')).toBeTruthy()

  api.recordDeepCleaningCompletion.mockReset().mockResolvedValue({ ok: true, id: 'fixture-deep', workflow_status: 'pending_review' })
  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
})

test('来源变化的已上传草稿必须确认后才绑定当前任务且不重复上传', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock }
  const api = require('../../lib/api') as { createPropertyFeedback: jest.Mock; listPropertyFeedbacks: jest.Mock; uploadCleaningMedia: jest.Mock }
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
        version: 2,
        owner_user_id: 'inspector-1',
        owner_property_identity: 'property-1',
        source_task_id: 'cleaning-old',
        source_binding_status: 'confirmed',
        source_binding_reason: 'exact',
        kind: 'deep_cleaning',
        maintenanceDrafts: [],
        deepCleaningDrafts: [{
          clientId: 'deep-draft-1',
          area: '浴室',
          detail: '旧来源草稿',
          media: ['cleaning/already-uploaded.jpg'],
          submitAsCompleted: false,
          completionNote: '',
          completionAfterPhotos: [],
          completionStartedAt: null,
          completionEndedAt: null,
        }],
        dailyDrafts: [],
        localPreviewByReference: { 'cleaning/already-uploaded.jpg': 'file:///already-uploaded.jpg' },
        localPhotoMetaByUri: {},
        updated_at: Date.now(),
      } })
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.createPropertyFeedback.mockReset().mockResolvedValue({ id: 'deep-rebound-1' })
  api.uploadCleaningMedia.mockClear()
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-source-rebind', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-new' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('旧来源草稿')).toBeTruthy())
  fireEvent.press(ui.getByText('提交记录'))
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  const sourcePrompt = alert.mock.calls.find((call) => call[0] === '任务来源已变化')
  expect(sourcePrompt).toBeTruthy()
  const confirmButton = (sourcePrompt?.[2] as any[])?.find((button) => button.text === '绑定当前任务')
  await act(async () => {
    confirmButton.onPress()
  })
  await waitFor(() => expect(api.createPropertyFeedback).toHaveBeenCalledWith('test-token', expect.objectContaining({
    source_task_id: 'cleaning-new',
    media_urls: ['cleaning/already-uploaded.jpg'],
  })))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
})

test('同 owner 来源切换且最近落盘失败时，保留的远程照片必须确认才绑定新来源', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock; setJson: jest.Mock }
  const api = require('../../lib/api') as { createPropertyFeedback: jest.Mock; listPropertyFeedbacks: jest.Mock; uploadCleaningMedia: jest.Mock }
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const cachedDraft = {
    version: 2,
    owner_user_id: 'inspector-1',
    owner_property_identity: 'property-1',
    source_task_id: 'cleaning-old',
    source_binding_status: 'confirmed',
    source_binding_reason: 'exact',
    projection_task_id: 'w-feedback',
    business_identity: 'turnover:test-1',
    kind: 'deep_cleaning',
    maintenanceDrafts: [],
    deepCleaningDrafts: [{
      clientId: 'deep-source-missing-after-write-failure',
      area: '浴室',
      detail: '旧来源远程照片',
      media: ['cleaning/source-old-remote.jpg'],
      submitAsCompleted: false,
      completionNote: '',
      completionAfterPhotos: [],
      completionStartedAt: null,
      completionEndedAt: null,
    }],
    dailyDrafts: [],
    localPreviewByReference: { 'cleaning/source-old-remote.jpg': 'file:///source-old-remote.jpg' },
    localPhotoMetaByUri: {},
    updated_at: Date.now(),
  }
  storage.readJsonState
    .mockReset()
    .mockResolvedValueOnce({ status: 'valid', value: cachedDraft })
    .mockResolvedValue({ status: 'missing', value: null })
  let rejectedEditedWrite = false
  storage.setJson.mockReset().mockImplementation((key: string, value: any) => {
    const editedDetail = value?.deepCleaningDrafts?.[0]?.detail
    if (
      String(key).startsWith('feedback_form_draft_v2_')
      && editedDetail === '旧来源远程照片且落盘失败'
      && !rejectedEditedWrite
    ) {
      rejectedEditedWrite = true
      return Promise.reject(new Error('simulated_source_bound_draft_write_failure'))
    }
    return Promise.resolve()
  })
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.createPropertyFeedback.mockReset().mockResolvedValue({ id: 'deep-source-confirmed-after-missing' })
  api.uploadCleaningMedia.mockClear()
  const renderScreen = (sourceTaskId: string) => (
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-source-missing-after-write-failure', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId } }} />
    </I18nProvider>
  )
  const ui = render(renderScreen('cleaning-old'))

  await waitFor(() => expect(ui.getByDisplayValue('旧来源远程照片')).toBeTruthy())
  fireEvent.changeText(
    ui.getByPlaceholderText('请描述需要深清的整体问题'),
    '旧来源远程照片且落盘失败',
  )
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-locked-banner')).toBeTruthy())

  ui.rerender(renderScreen('cleaning-new'))
  await waitFor(() => expect(ui.getByDisplayValue('旧来源远程照片且落盘失败')).toBeTruthy())
  await waitFor(() => expect(ui.queryByTestId('feedback-draft-storage-locked-banner')).toBeNull())
  fireEvent.press(ui.getByText('提交记录'))
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  const sourcePrompt = alert.mock.calls.find((call) => call[0] === '任务来源已变化')
  expect(sourcePrompt).toBeTruthy()
  const confirmButton = (sourcePrompt?.[2] as any[])?.find((button) => button.text === '绑定当前任务')
  await act(async () => {
    confirmButton.onPress()
  })
  await waitFor(() => expect(api.createPropertyFeedback).toHaveBeenCalledWith('test-token', expect.objectContaining({
    source_task_id: 'cleaning-new',
    media_urls: ['cleaning/source-old-remote.jpg'],
  })))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()

  ui.unmount()
  alert.mockRestore()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
  storage.setJson.mockReset().mockResolvedValue(undefined)
})

test('应用重开后恢复七张深清照片的本地预览并复用已上传引用', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const storage = require('../../lib/storage') as { readJsonState: jest.Mock }
  const api = require('../../lib/api') as {
    recordDeepCleaningCompletion: jest.Mock
    completePropertyFeedbackProject: jest.Mock
    createPropertyFeedback: jest.Mock
    createPropertyFeedbackProject: jest.Mock
    listPropertyFeedbacks: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  const remoteBefore = Array.from({ length: 4 }, (_, index) => `cleaning/restart-before-${index + 1}.jpg`)
  const remoteAfter = Array.from({ length: 3 }, (_, index) => `cleaning/restart-after-${index + 1}.jpg`)
  const localPreviewByReference = Object.fromEntries([...remoteBefore, ...remoteAfter].map((reference, index) => [reference, `file:///restart-local-${index + 1}.jpg`]))
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
        version: 2,
        owner_user_id: 'inspector-1',
        owner_property_identity: 'property-1',
        source_task_id: 'cleaning-1',
        source_binding_status: 'confirmed',
        source_binding_reason: 'exact',
        kind: 'deep_cleaning',
        maintenanceDrafts: [],
        deepCleaningDrafts: [{
          clientId: 'deep-restart-1',
          area: '浴室',
          detail: '重启恢复深清',
          media: remoteBefore,
          submitAsCompleted: true,
          completionNote: '已完成',
          completionAfterPhotos: remoteAfter,
          completionStartedAt: null,
          completionEndedAt: null,
        }],
        dailyDrafts: [],
        localPreviewByReference,
        localPhotoMetaByUri: {},
        updated_at: Date.now(),
      } })
  api.recordDeepCleaningCompletion.mockClear()
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.createPropertyFeedback.mockReset().mockResolvedValue({ id: 'deep-restart-feedback' })
  api.createPropertyFeedbackProject.mockReset().mockResolvedValue({ item: { id: 'deep-restart-project' } })
  api.completePropertyFeedbackProject.mockReset().mockResolvedValue({ ok: true })
  api.uploadCleaningMedia.mockClear()
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-restart', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByDisplayValue('重启恢复深清')).toBeTruthy())
  await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
  expect(ui.UNSAFE_getAllByType(Image).map((node) => node.props.source)).toEqual(expect.arrayContaining(
    Object.values(localPreviewByReference).map((uri) => ({ uri })),
  ))
  fireEvent.press(ui.getByText('提交记录'))
  await waitFor(() => expect(api.recordDeepCleaningCompletion).toHaveBeenCalledTimes(1))
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  expect(api.createPropertyFeedbackProject).not.toHaveBeenCalled()
  expect(api.completePropertyFeedbackProject).not.toHaveBeenCalled()
  expect(api.recordDeepCleaningCompletion).toHaveBeenCalledWith('test-token', expect.objectContaining({
    assigneeId: 'inspector-1', clientItemId: 'deep-restart-1', sourceTaskId: 'cleaning-1',
    beforePhotos: remoteBefore, afterPhotos: remoteAfter, startedAt: null, endedAt: null,
    recordId: expect.stringMatching(/^[a-f0-9-]{36}$/), operationId: expect.stringMatching(/^deep-report-/),
  }))

  ui.unmount()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
})

test('私有反馈照片全屏预览不提供浏览器打开入口', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'feedback-photo-1',
    property_id: 'property-1',
    kind: 'maintenance',
    area: '客厅',
    detail: '水龙头漏水',
    media_urls: ['cleaning/feedback-photo.jpg'],
    created_at: '2026-08-07T00:00:00.000Z',
    status: 'open',
  }])
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-photo', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '查看反馈照片' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '查看反馈照片' }))
  await waitFor(() => expect(ui.getByText('关闭')).toBeTruthy())
  expect(ui.queryByText('浏览器打开')).toBeNull()
})

test('历史深清照片在反馈列表通过认证代理并保留当前任务上下文', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'deep-cleaning-photo-1',
    property_id: 'property-1',
    kind: 'deep_cleaning',
    areas: ['浴室'],
    detail: '历史深清照片',
    media_urls: ['deep-cleaning/before-photo.jpg'],
    repair_photo_urls: ['https://example.invalid/deep-cleaning-upload/after-photo.jpg'],
    created_at: '2026-08-17T00:00:00.000Z',
    status: 'open',
  }])
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'deep-cleaning-photo', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '查看反馈照片' })).toBeTruthy())
  const mediaCache = require('../../lib/cleaningMediaCache') as { loadCleaningMediaImage: jest.Mock }
  await waitFor(() => expect(mediaCache.loadCleaningMediaImage).toHaveBeenCalledWith(expect.objectContaining({
    uri: expect.stringContaining('key=deep-cleaning%2Fbefore-photo.jpg&variant=thumbnail&source_task_id=cleaning-1'),
  })))
  expect(ui.UNSAFE_getAllByType(Image).some((image) => image.props.source?.uri === 'file:///cache/private-media.jpg')).toBe(true)
})

test('历史维修的已保存完工照片会在反馈详情通过认证代理显示', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'feedback-completion-photo-1',
    property_id: 'property-1',
    kind: 'maintenance',
    area: '厨房',
    detail: '洗碗机不排水',
    repair_photo_urls: ['mzapp/maintenance-completion.jpg'],
    created_at: '2026-08-08T00:00:00.000Z',
    status: 'resolved',
    review_status: 'pending',
  }])
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-completion-photo', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('已完成待复核')).toBeTruthy())
  fireEvent.press(ui.getByText('展开'))
  await waitFor(() => expect(ui.getByRole('button', { name: '查看反馈详情' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '查看反馈详情' }))
  await waitFor(() => expect(ui.getByText('维修后照片')).toBeTruthy())
  const mediaCache = require('../../lib/cleaningMediaCache') as { loadCleaningMediaImage: jest.Mock }
  await waitFor(() => expect(mediaCache.loadCleaningMediaImage).toHaveBeenCalledWith(expect.objectContaining({
    uri: expect.stringContaining('key=mzapp%2Fmaintenance-completion.jpg'),
  })))
  expect(ui.UNSAFE_getAllByType(Image).some((image) => image.props.source?.uri === 'file:///cache/private-media.jpg')).toBe(true)
})

test('日用品更换前后照片在反馈详情都通过认证代理显示', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValue([{
    id: 'daily-replacement-photo-1',
    property_id: 'property-1',
    kind: 'daily_necessities',
    item_name: '卷纸',
    quantity: 1,
    detail: '需要补货',
    media_urls: ['inventory/daily-before.jpg'],
    repair_photo_urls: ['inventory/daily-after.jpg'],
    created_at: '2026-08-17T00:00:00.000Z',
    status: 'replaced',
  }])
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'daily-replacement-photo', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('展开')).toBeTruthy())
  fireEvent.press(ui.getByText('展开'))
  await waitFor(() => expect(ui.getByRole('button', { name: '查看反馈详情' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '查看反馈详情' }))
  await waitFor(() => expect(ui.getByText('更换后照片')).toBeTruthy())
  const mediaCache = require('../../lib/cleaningMediaCache') as { loadCleaningMediaImage: jest.Mock }
  await waitFor(() => expect(mediaCache.loadCleaningMediaImage).toHaveBeenCalledWith(expect.objectContaining({
    uri: expect.stringContaining('key=inventory%2Fdaily-before.jpg'),
  })))
  expect(mediaCache.loadCleaningMediaImage).toHaveBeenCalledWith(expect.objectContaining({
    uri: expect.stringContaining('key=inventory%2Fdaily-after.jpg'),
  }))
  expect(ui.UNSAFE_getAllByType(Image).every((image) => !String(image.props.source?.uri || '').includes('/cleaning-app/media/image'))).toBe(true)
})

function editableMaintenanceFeedback(overrides: Record<string, any> = {}) {
  return {
    id: 'maintenance-edit-1',
    property_id: 'property-1',
    kind: 'maintenance',
    area: '浴室',
    detail: '洗手池漏网需更换安装',
    media_urls: ['cleaning/maintenance-before.jpg'],
    repair_photo_urls: ['cleaning/maintenance-after-old.jpg'],
    repair_notes: '旧的维修后说明',
    created_at: '2026-10-07T00:00:00.000Z',
    status: 'in_progress',
    workflow_status: 'assigned',
    capabilities: {
      can_edit_content: false,
      can_edit_completion_content: true,
      can_correct_completion: false,
      can_delete: false,
      can_move_category: false,
    },
    project_items: [{
      id: 'maintenance-project-1',
      name: '维修记录',
      area: '浴室',
      category: null,
      detail: '洗手池漏网需更换安装',
      note: '旧项目说明',
      before_photos: ['cleaning/maintenance-before.jpg'],
      after_photos: ['cleaning/maintenance-after-old.jpg'],
      status: 'open',
    }],
    ...overrides,
  }
}

function mockFeedbackHistory(api: { listPropertyFeedbacks: jest.Mock }, getCurrent: () => any) {
  api.listPropertyFeedbacks.mockReset().mockImplementation(async (_token: string, params: any) => {
    const current = getCurrent()
    const statuses = Array.isArray(params?.status) ? params.status : []
    if (statuses.includes('resolved')) return current?.status === 'resolved' ? [current] : []
    if (statuses.includes('open')) return current && current.status !== 'resolved' ? [current] : []
    return []
  })
}

test('真实维修执行人可补充维修后图文，失败后重试不重复上传并可重新打开', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as {
    listPropertyFeedbacks: jest.Mock
    updatePropertyFeedback: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  const imagePicker = require('expo-image-picker') as { launchCameraAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock }
  let current = editableMaintenanceFeedback()
  mockFeedbackHistory(api, () => current)
  api.updatePropertyFeedback
    .mockReset()
    .mockRejectedValueOnce(new Error('temporary_save_failure'))
    .mockImplementation(async (_token: string, _kind: string, _id: string, params: any) => {
      current = { ...current, repair_notes: params.note, repair_photo_urls: params.repair_photo_urls }
      return { ok: true, row: current }
    })
  api.uploadCleaningMedia.mockReset().mockResolvedValue({ key: 'cleaning/maintenance-after-new.jpg', url: 'https://example.test/maintenance-after-new.jpg' })
  imagePicker.launchCameraAsync.mockReset().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///maintenance-after-picked.jpg', fileName: 'maintenance-after-picked.jpg', mimeType: 'image/jpeg' }],
  })
  localMedia.persistCompressedDraftMedia.mockReset().mockResolvedValue({ localUri: 'file:///maintenance-after-local.jpg', name: 'maintenance-after-local.jpg', mimeType: 'image/jpeg' })
  mockUser = { id: 'executor-1', username: 'executor', role: 'maintenance_staff', roles: ['maintenance_staff'] }
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-maintenance-executor-edit', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByDisplayValue('旧的维修后说明')).toBeTruthy())
  expect(ui.getByText('浴室')).toBeTruthy()
  expect(ui.getByText('洗手池漏网需更换安装')).toBeTruthy()
  expect(ui.queryByPlaceholderText('问题说明')).toBeNull()
  fireEvent.changeText(ui.getByPlaceholderText('维修后说明'), '已更换漏网并测试')
  fireEvent.press(ui.getByRole('button', { name: '拍照上传' }))
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(1))

  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(1))
  expect(api.updatePropertyFeedback).toHaveBeenLastCalledWith('test-token', 'maintenance', 'maintenance-edit-1', {
    note: '已更换漏网并测试',
    repair_photo_urls: ['cleaning/maintenance-after-old.jpg', 'cleaning/maintenance-after-new.jpg'],
  }, { source_task_id: 'cleaning-1', history_scope: 'property' })
  expect(api.updatePropertyFeedback.mock.calls[0][3]).not.toHaveProperty('area')
  expect(api.updatePropertyFeedback.mock.calls[0][3]).not.toHaveProperty('detail')
  expect(api.updatePropertyFeedback.mock.calls[0][3]).not.toHaveProperty('media_urls')
  expect(api.updatePropertyFeedback.mock.calls[0][3]).not.toHaveProperty('status')
  await waitFor(() => expect(ui.getByText('保存记录').parent?.props.disabled).toBeFalsy())
  expect(ui.getByDisplayValue('已更换漏网并测试')).toBeTruthy()

  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(ui.queryByText('编辑记录')).toBeNull())
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByDisplayValue('已更换漏网并测试')).toBeTruthy())
  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(3))
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)
})

test('多张维修后照片部分上传失败后只重试尚未上传的照片', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as {
    listPropertyFeedbacks: jest.Mock
    updatePropertyFeedback: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  const imagePicker = require('expo-image-picker') as { launchCameraAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock }
  const current = editableMaintenanceFeedback()
  mockFeedbackHistory(api, () => current)
  api.updatePropertyFeedback.mockReset().mockResolvedValue({ ok: true, row: current })
  api.uploadCleaningMedia
    .mockReset()
    .mockResolvedValueOnce({ key: 'cleaning/maintenance-after-partial-1.jpg' })
    .mockRejectedValueOnce(new Error('second_upload_failed'))
    .mockResolvedValueOnce({ key: 'cleaning/maintenance-after-partial-2.jpg' })
  imagePicker.launchCameraAsync
    .mockReset()
    .mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///maintenance-partial-picked-1.jpg', fileName: 'maintenance-partial-picked-1.jpg', mimeType: 'image/jpeg' }],
    })
    .mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///maintenance-partial-picked-2.jpg', fileName: 'maintenance-partial-picked-2.jpg', mimeType: 'image/jpeg' }],
    })
  localMedia.persistCompressedDraftMedia
    .mockReset()
    .mockResolvedValueOnce({ localUri: 'file:///maintenance-partial-local-1.jpg', name: 'maintenance-partial-local-1.jpg', mimeType: 'image/jpeg' })
    .mockResolvedValueOnce({ localUri: 'file:///maintenance-partial-local-2.jpg', name: 'maintenance-partial-local-2.jpg', mimeType: 'image/jpeg' })
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-maintenance-partial-upload', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  fireEvent.press(ui.getByRole('button', { name: '拍照上传' }))
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(1))
  fireEvent.press(ui.getByRole('button', { name: '拍照上传' }))
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(2))

  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(2))
  expect(api.updatePropertyFeedback).not.toHaveBeenCalled()
  await waitFor(() => expect(ui.getByText('保存记录').parent?.props.disabled).toBeFalsy())

  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(1))
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(3)
  expect(api.uploadCleaningMedia.mock.calls[2][1]).toEqual(expect.objectContaining({ uri: 'file:///maintenance-partial-local-2.jpg' }))
  expect(api.updatePropertyFeedback).toHaveBeenCalledWith('test-token', 'maintenance', 'maintenance-edit-1', {
    note: '旧的维修后说明',
    repair_photo_urls: [
      'cleaning/maintenance-after-old.jpg',
      'cleaning/maintenance-after-partial-1.jpg',
      'cleaning/maintenance-after-partial-2.jpg',
    ],
  }, { source_task_id: 'cleaning-1', history_scope: 'property' })
})

test('待复核任务完工照片只读且补录照片删除后重开不会恢复', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock; updatePropertyFeedback: jest.Mock }
  const completionPhotos = ['cleaning/maintenance-authoritative.jpg']
  let current = editableMaintenanceFeedback({
    workflow_status: 'pending_review',
    review_status: 'pending',
    completion_photo_urls: completionPhotos,
    repair_photo_urls: ['cleaning/maintenance-authoritative.jpg', 'cleaning/maintenance-supplement.jpg'],
    project_items: [{
      id: 'maintenance-project-1',
      name: '维修记录',
      area: '浴室',
      category: null,
      detail: '洗手池漏网需更换安装',
      note: '旧的维修后说明',
      before_photos: ['cleaning/maintenance-before.jpg'],
      after_photos: ['cleaning/maintenance-authoritative.jpg', 'cleaning/maintenance-supplement.jpg'],
      status: 'completed',
    }],
  })
  mockFeedbackHistory(api, () => current)
  api.updatePropertyFeedback.mockReset().mockImplementation(async (_token: string, _kind: string, _id: string, params: any) => {
    current = {
      ...current,
      repair_photo_urls: [...completionPhotos, ...params.repair_photo_urls],
      project_items: current.project_items?.map((project: any) => ({
        ...project,
        after_photos: [...completionPhotos, ...params.repair_photo_urls],
      })),
    }
    return { ok: true, row: current }
  })
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-maintenance-readonly-completion', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByText('任务完工照片为只读；可删除本次补录的维修后照片。')).toBeTruthy())
  expect(ui.queryByRole('button', { name: '删除照片 1' })).toBeNull()
  fireEvent.press(ui.getByRole('button', { name: '删除照片 2' }))
  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(1))
  expect(api.updatePropertyFeedback.mock.calls[0][3].repair_photo_urls).toEqual([])
  await waitFor(() => expect(ui.queryByText('编辑记录')).toBeNull())

  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByText('任务完工照片为只读；可删除本次补录的维修后照片。')).toBeTruthy())
  expect(ui.queryByRole('button', { name: '删除照片 1' })).toBeNull()
  expect(ui.queryByRole('button', { name: '删除照片 2' })).toBeNull()
})

test('取消维修后编辑会清理本地草稿且不写入', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock; updatePropertyFeedback: jest.Mock; uploadCleaningMedia: jest.Mock }
  const imagePicker = require('expo-image-picker') as { launchCameraAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock; deleteDraftMedia: jest.Mock }
  const current = editableMaintenanceFeedback()
  mockFeedbackHistory(api, () => current)
  api.updatePropertyFeedback.mockReset().mockResolvedValue({ ok: true })
  api.uploadCleaningMedia.mockReset()
  imagePicker.launchCameraAsync.mockReset().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///maintenance-cancel-picked.jpg', fileName: 'maintenance-cancel-picked.jpg', mimeType: 'image/jpeg' }],
  })
  localMedia.persistCompressedDraftMedia.mockReset().mockResolvedValue({ localUri: 'file:///maintenance-cancel-local.jpg', name: 'maintenance-cancel-local.jpg', mimeType: 'image/jpeg' })
  localMedia.deleteDraftMedia.mockClear()
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-maintenance-cancel-edit', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  fireEvent.changeText(ui.getByPlaceholderText('维修后说明'), '这次不保存')
  fireEvent.press(ui.getByRole('button', { name: '拍照上传' }))
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(1))
  fireEvent.press(ui.getByText('关闭'))
  await waitFor(() => expect(ui.queryByText('编辑记录')).toBeNull())
  expect(api.updatePropertyFeedback).not.toHaveBeenCalled()
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(localMedia.deleteDraftMedia).toHaveBeenCalledWith('file:///maintenance-cancel-local.jpg')

  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByDisplayValue('旧的维修后说明')).toBeTruthy())
  expect(ui.queryByDisplayValue('这次不保存')).toBeNull()
})

test('已完成维修只通过带原因和稳定幂等键的修正流程保存', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as {
    correctPropertyMaintenanceCompletion: jest.Mock
    listPropertyFeedbacks: jest.Mock
    updatePropertyFeedback: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  const imagePicker = require('expo-image-picker') as { launchCameraAsync: jest.Mock }
  const localMedia = require('../../lib/localMediaDrafts') as { persistCompressedDraftMedia: jest.Mock }
  let current = editableMaintenanceFeedback({
    status: 'resolved',
    workflow_status: 'closed',
    review_status: 'approved',
    capabilities: {
      can_edit_content: false,
      can_edit_completion_content: false,
      can_correct_completion: true,
      can_delete: true,
      can_move_category: false,
    },
  })
  mockFeedbackHistory(api, () => current)
  api.updatePropertyFeedback.mockReset()
  api.correctPropertyMaintenanceCompletion
    .mockReset()
    .mockRejectedValueOnce(new Error('temporary_correction_failure'))
    .mockImplementation(async (_token: string, _id: string, params: any) => {
      current = { ...current, repair_notes: params.completion_note, repair_photo_urls: params.completion_photo_urls }
      return { ok: true, status: 'closed', available_actions: ['correct_completion'] }
    })
  api.uploadCleaningMedia.mockReset().mockResolvedValue({ key: 'cleaning/maintenance-correction-new.jpg', url: 'https://example.test/maintenance-correction-new.jpg' })
  imagePicker.launchCameraAsync.mockReset().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///maintenance-correction-picked.jpg', fileName: 'maintenance-correction-picked.jpg', mimeType: 'image/jpeg' }],
  })
  localMedia.persistCompressedDraftMedia.mockReset().mockResolvedValue({ localUri: 'file:///maintenance-correction-local.jpg', name: 'maintenance-correction-local.jpg', mimeType: 'image/jpeg' })
  mockUser = { id: 'admin-1', username: 'admin', role: 'admin', roles: ['admin'] }
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-maintenance-correction', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByText('已完成待复核')).toBeTruthy())
  fireEvent.press(ui.getByText('展开'))
  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByText('保存修正')).toBeTruthy())
  expect(ui.getByText('已保存的维修后照片为只读；可添加新照片并通过修正流程保存。')).toBeTruthy()
  expect(ui.queryByRole('button', { name: '删除照片 1' })).toBeNull()
  fireEvent.changeText(ui.getByPlaceholderText('维修后说明'), '已完成记录的补充说明')
  fireEvent.changeText(ui.getByPlaceholderText('请说明已完成维修的修正原因'), '现场后续补回照片')
  fireEvent.press(ui.getByRole('button', { name: '拍照上传' }))
  await waitFor(() => expect(localMedia.persistCompressedDraftMedia).toHaveBeenCalledTimes(1))

  fireEvent.press(ui.getByText('保存修正'))
  await waitFor(() => expect(api.correctPropertyMaintenanceCompletion).toHaveBeenCalledTimes(1))
  const firstPayload = api.correctPropertyMaintenanceCompletion.mock.calls[0][2]
  expect(firstPayload).toEqual({
    completion_photo_urls: ['cleaning/maintenance-after-old.jpg', 'cleaning/maintenance-correction-new.jpg'],
    completion_note: '已完成记录的补充说明',
    reason: '现场后续补回照片',
    operation_id: expect.any(String),
  })
  expect(firstPayload).not.toHaveProperty('status')
  expect(api.updatePropertyFeedback).not.toHaveBeenCalled()
  await waitFor(() => expect(ui.getByText('保存修正').parent?.props.disabled).toBeFalsy())

  fireEvent.press(ui.getByText('保存修正'))
  await waitFor(() => expect(api.correctPropertyMaintenanceCompletion).toHaveBeenCalledTimes(2))
  expect(api.correctPropertyMaintenanceCompletion.mock.calls[1][2].operation_id).toBe(firstPayload.operation_id)
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)
  await waitFor(() => expect(ui.queryByText('编辑记录')).toBeNull())
})

test('维修后保存进行中会锁定按钮避免并发重复提交', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default as React.ComponentType<any>
  const api = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock; updatePropertyFeedback: jest.Mock }
  const current = editableMaintenanceFeedback()
  mockFeedbackHistory(api, () => current)
  let resolveUpdate: ((value: any) => void) | null = null
  api.updatePropertyFeedback.mockReset().mockImplementation(() => new Promise((resolve) => { resolveUpdate = resolve }))
  const ui = render(
    <I18nProvider>
      <FeedbackFormScreen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'feedback-maintenance-concurrent-save', name: 'FeedbackForm', params: { taskId: 'w-feedback' } }} />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  fireEvent.changeText(ui.getByPlaceholderText('维修后说明'), '并发保存验证')
  fireEvent.press(ui.getByText('保存记录'))
  await waitFor(() => expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(1))
  let savingButton: any = ui.getByText('加载中…')
  while (savingButton && savingButton.props?.disabled !== true) savingButton = savingButton.parent
  expect(savingButton).toBeTruthy()
  fireEvent.press(savingButton)
  expect(api.updatePropertyFeedback).toHaveBeenCalledTimes(1)
  await act(async () => {
    resolveUpdate?.({ ok: true, row: current })
  })
  await waitFor(() => expect(ui.queryByText('编辑记录')).toBeNull())
})

test('MZ-084 property history keeps cross-date authors and legacy source, separates review and collapsed solved', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  const base = { property_id: 'property-1', kind: 'maintenance', detail: '历史问题', created_at: '2026-01-02T00:00:00Z', media_urls: [] }
  listPropertyFeedbacks.mockImplementation(async (_token: string, params: any) => {
    expect(params).toEqual(expect.objectContaining({ history_scope: 'property', source_task_id: 'cleaning-1' }))
    if (params.status.includes('open')) return [{ ...base, id: 'legacy', source_task_id: null, status: 'open', detail: '旧漏水', created_by_name: '历史提交人' }]
    if (params.status.includes('resolved')) return [{ ...base, id: 'review', status: 'pending_review', detail: '等待复核' }, { ...base, id: 'done', status: 'resolved', detail: '已修好的柜门' }]
    return []
  })
  const ui = render(<I18nProvider><FeedbackFormScreen navigation={{ setOptions: jest.fn() }} route={{ params: { taskId: 'w-feedback' } }} /></I18nProvider>)
  await waitFor(() => expect(ui.getByText('旧漏水')).toBeTruthy())
  expect(ui.getByText('房源历史反馈')).toBeTruthy()
  expect(ui.getByText(/历史提交人/)).toBeTruthy()
  expect(ui.getByText('等待复核')).toBeTruthy()
  expect(ui.queryByText('已修好的柜门')).toBeNull()
  expect(ui.queryByRole('button', { name: '编辑反馈记录' })).toBeNull()
  fireEvent.press(ui.getByText('展开'))
  expect(ui.getByText('已修好的柜门')).toBeTruthy()
})

test('MZ-084 mutation lock blocks deletion without overriding server-authorized manager editing', () => {
  const { feedbackHistoryItemForMode } = require('./FeedbackFormScreen')
  expect(feedbackHistoryItemForMode({ capabilities: { mutation_locked: true, can_edit_content: true, can_delete: true } }, false).capabilities).toEqual(expect.objectContaining({ can_edit_content: true, can_delete: false }))
})

test('MZ-084 history finishing first does not discard the pending inspection-panel draft', async () => {
  jest.useFakeTimers()
  const FeedbackFormScreen = require('./FeedbackFormScreen').default
  const panelDraft = require('../../lib/inspectionPanelFeedbackDraft') as {
    getInspectionPanelFeedbackDraft: jest.Mock
    setInspectionPanelFeedbackDraft: jest.Mock
    clearInspectionPanelFeedbackDraft: jest.Mock
  }
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  let resolveDraft!: (value: any) => void
  panelDraft.getInspectionPanelFeedbackDraft.mockReset().mockImplementation(() => new Promise((resolve) => { resolveDraft = resolve }))
  panelDraft.setInspectionPanelFeedbackDraft.mockClear()
  panelDraft.clearInspectionPanelFeedbackDraft.mockClear()
  listPropertyFeedbacks.mockReset().mockResolvedValue([])
  const ui = render(<I18nProvider><FeedbackFormScreen navigation={{ setOptions: jest.fn() }} route={{ params: { taskId: 'w-feedback', source: 'inspection_panel_batch', sourceTaskId: 'cleaning-1' } }} /></I18nProvider>)
  try {
    await waitFor(() => expect(listPropertyFeedbacks).toHaveBeenCalledTimes(5))
    await act(async () => { await Promise.all(listPropertyFeedbacks.mock.results.map((result) => result.value)) })
    expect(panelDraft.clearInspectionPanelFeedbackDraft).not.toHaveBeenCalled()
    await act(async () => {
      resolveDraft({
        kind: 'deep_cleaning',
        maintenanceDrafts: [],
        deepCleaningDrafts: [{ clientId: 'history-first-draft', area: '浴室', detail: '历史先完成的未提交草稿', media: ['file:///pending-panel.jpg'] }],
        dailyDrafts: [],
        photo_meta: {},
      })
    })
    await act(async () => { await jest.advanceTimersByTimeAsync(350) })
    expect(panelDraft.clearInspectionPanelFeedbackDraft).not.toHaveBeenCalled()
    expect(ui.getByDisplayValue('历史先完成的未提交草稿')).toBeTruthy()
    expect(ui.getByRole('button', { name: '删除照片 1' })).toBeTruthy()
    expect(panelDraft.clearInspectionPanelFeedbackDraft).not.toHaveBeenCalled()
    fireEvent.changeText(ui.getByDisplayValue('历史先完成的未提交草稿'), '继续编辑已恢复草稿')
    await act(async () => { await jest.advanceTimersByTimeAsync(350) })
    expect(panelDraft.setInspectionPanelFeedbackDraft).toHaveBeenLastCalledWith('w-feedback', expect.objectContaining({
      deepCleaningDrafts: [expect.objectContaining({ detail: '继续编辑已恢复草稿', media: ['file:///pending-panel.jpg'] })],
    }))
    expect(panelDraft.clearInspectionPanelFeedbackDraft).not.toHaveBeenCalled()
  } finally {
    ui.unmount()
    panelDraft.getInspectionPanelFeedbackDraft.mockReset().mockResolvedValue(null)
    listPropertyFeedbacks.mockReset().mockResolvedValue([])
    jest.useRealTimers()
  }
})

test('MZ-084 malformed partial history stays an explicit retry error, not empty success', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  listPropertyFeedbacks.mockResolvedValueOnce({ partial: true })
  const ui = render(<I18nProvider><FeedbackFormScreen navigation={{ setOptions: jest.fn() }} route={{ params: { taskId: 'w-feedback' } }} /></I18nProvider>)
  await waitFor(() => expect(ui.getByText('历史反馈暂时无法加载，请稍后重试。')).toBeTruthy())
  expect(ui.queryByText('暂无处理中维修反馈')).toBeNull()
  expect(ui.getByRole('button', { name: '重新加载历史反馈' })).toBeTruthy()
})

test('MZ-084 paginates past 50 solved without hiding old outstanding or review reports', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  const base = { property_id: 'property-1', kind: 'maintenance', created_at: '2026-01-02T00:00:00Z', media_urls: [] }
  const solved = Array.from({ length: 51 }, (_, i) => ({ ...base, id: `solved-${i}`, status: 'resolved', detail: `已解决-${i}` }))
  listPropertyFeedbacks.mockImplementation(async (_token: string, params: any) => {
    const rows = params.status.includes('resolved') ? solved
      : params.status.includes('pending_review') ? [{ ...base, id: 'old-review', status: 'pending_review', detail: '旧待复核' }]
        : params.status.includes('need_replace') ? [{ ...base, id: 'old-daily', kind: 'daily_necessities', status: 'need_replace', item_name: '旧待换物品', detail: '旧待更换' }] : []
    return rows.slice(params.offset, params.offset + params.limit)
  })
  const ui = render(<I18nProvider><FeedbackFormScreen navigation={{ setOptions: jest.fn() }} route={{ params: { taskId: 'w-feedback' } }} /></I18nProvider>)
  await waitFor(() => expect(ui.getByText('旧待复核')).toBeTruthy())
  expect(ui.getByText(/旧待换物品/)).toBeTruthy()
  expect(listPropertyFeedbacks).toHaveBeenCalledWith('test-token', expect.objectContaining({ status: ['resolved', 'closed'], offset: 50 }))
  fireEvent.press(ui.getByText('展开'))
  expect(ui.getByText('已解决-50')).toBeTruthy()
})

test('MZ-084 changed authorization clears visible history and detail on denied refresh', async () => {
  const FeedbackFormScreen = require('./FeedbackFormScreen').default
  const { listPropertyFeedbacks } = require('../../lib/api') as { listPropertyFeedbacks: jest.Mock }
  const originalUser = mockUser
  const originalTask = mockWorkTask
  const row = { id: 'revoke-row', property_id: 'property-1', kind: 'daily_necessities', item_name: '撤权物品', created_at: '2026-01-02T00:00:00Z', status: 'need_replace', detail: '撤权前内容', note: '撤权前编辑私有内容', media_urls: [], capabilities: { can_edit_content: true, can_delete: true } }
  listPropertyFeedbacks.mockResolvedValue([row])
  const screen = () => <I18nProvider><FeedbackFormScreen navigation={{ setOptions: jest.fn() }} route={{ params: { taskId: 'w-feedback' } }} /></I18nProvider>
  const ui = render(screen())
  await waitFor(() => expect(ui.getByRole('button', { name: '编辑反馈记录' })).toBeTruthy())
  fireEvent.press(ui.getByRole('button', { name: '编辑反馈记录' }))
  await waitFor(() => expect(ui.getByDisplayValue('撤权前编辑私有内容')).toBeTruthy())
  listPropertyFeedbacks.mockRejectedValue(Object.assign(new Error('denied'), { status: 403 }))
  mockUser = { ...mockUser, role: 'cleaner', roles: ['cleaner'] }
  ui.rerender(screen())
  await waitFor(() => expect(ui.getByText('历史反馈暂时无法加载，请稍后重试。')).toBeTruthy())
  expect(ui.queryByText('撤权前内容')).toBeNull()
  expect(ui.queryByDisplayValue('撤权前编辑私有内容')).toBeNull()
  ui.unmount()
  mockUser = originalUser
  mockWorkTask = originalTask
  listPropertyFeedbacks.mockResolvedValue([])
})


test.each([true, false])('deep completed feedback defaults self only when eligible=%s and allows actual-person override', async (eligibleSelf) => {
  const oldUser = mockUser
  mockUser = { id: 'inspector-1', username: 'inspector', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
  const storage = require('../../lib/storage')
  const api = require('../../lib/api')
  api.listPropertyFeedbacks.mockReset().mockResolvedValue([])
  api.listDeepCleaningExecutors.mockReset().mockResolvedValue([...(eligibleSelf ? [{ id: 'inspector-1', name: 'Inspector' }] : []), { id: 'cleaner-2', name: 'Actual Cleaner' }])
  api.recordDeepCleaningCompletion.mockReset().mockResolvedValue({ ok: true, id: 'fixture-id', workflow_status: 'pending_review' })
  api.createPropertyFeedback.mockClear()
  storage.readJsonState.mockReset().mockResolvedValue({ status: 'valid', value: {
    version: 2, owner_user_id: 'inspector-1', owner_property_identity: 'property-1', source_task_id: 'cleaning-1', source_binding_status: 'confirmed', source_binding_reason: 'exact', kind: 'deep_cleaning',
    deepCleaningDrafts: [{ clientId: 'actual-person-selection', area: '浴室', detail: '选择实际人', media: ['cleaning/before.jpg'], submitAsCompleted: true, completionAfterPhotos: ['cleaning/after.jpg'], completionNote: '', completionStartedAt: null, completionEndedAt: null }],
  } })
  const Screen = require('./FeedbackFormScreen').default
  const ui = render(<I18nProvider><Screen navigation={{ navigate: jest.fn(), goBack: jest.fn(), setOptions: jest.fn() }} route={{ key: 'actual-person', name: 'FeedbackForm', params: { taskId: 'w-feedback', sourceTaskId: 'cleaning-1' } }} /></I18nProvider>)
  try {
    await waitFor(() => expect(ui.getByTestId('deep-executor-cleaner-2')).toBeTruthy())
    if (eligibleSelf) expect(ui.getByTestId('deep-executor-inspector-1').props.accessibilityState.selected).toBe(true)
    else {
      expect(ui.queryByTestId('deep-executor-inspector-1')).toBeNull()
      fireEvent.press(ui.getByText('提交记录'))
      expect(api.recordDeepCleaningCompletion).not.toHaveBeenCalled()
      expect(api.createPropertyFeedback).not.toHaveBeenCalled()
    }
    fireEvent.press(ui.getByTestId('deep-executor-cleaner-2'))
    await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
    fireEvent.press(ui.getByText('提交记录'))
    await waitFor(() => expect(api.recordDeepCleaningCompletion).toHaveBeenCalledWith('test-token', expect.objectContaining({ assigneeId: 'cleaner-2' })))
    expect(api.createPropertyFeedback).not.toHaveBeenCalled()
  } finally {
    ui.unmount()
    mockUser = oldUser
    storage.readJsonState.mockReset().mockResolvedValue({ status: 'missing', value: null })
    api.listDeepCleaningExecutors.mockReset().mockResolvedValue([{ id: 'inspector-1', name: 'Inspector' }, { id: 'cleaner-2', name: 'Cleaner Two' }])
  }
})

test('an existing completed deep draft shows the real denial and stops before upload', async () => {
  const storage = require('../../lib/storage')
  const api = require('../../lib/api')
  const oldUser = mockUser
  mockUser = { id: 'inspector-1', username: 'inspector', role: 'cleaning_inspector', roles: ['cleaning_inspector'] }
  api.checkDeepCleaningRecordCompletionAccess.mockRejectedValueOnce(new Error('当前账号不能从检查反馈直接登记深清完工。照片和文字已保留。'))
  api.recordDeepCleaningCompletion.mockClear()
  api.uploadCleaningMedia.mockClear()
  storage.readJsonState.mockReset().mockResolvedValue({ status:'valid', value:{
    version:2, owner_user_id:'inspector-1', owner_property_identity:'property-1', source_task_id:'cleaning-1', source_binding_status:'confirmed', source_binding_reason:'exact', kind:'deep_cleaning',
    deepCleaningDrafts:[{ clientId:'denied-draft', area:'浴室', detail:'应保留这条草稿', media:['cleaning/before.jpg'], submitAsCompleted:true, completionAfterPhotos:['cleaning/after.jpg'], completionNote:'应保留完工说明', completionStartedAt:null, completionEndedAt:null }],
  } })
  const Screen = require('./FeedbackFormScreen').default
  const ui = render(<I18nProvider><Screen navigation={{ navigate:jest.fn(), goBack:jest.fn(), setOptions:jest.fn() }} route={{ key:'denied', name:'FeedbackForm', params:{ taskId:'w-feedback', sourceTaskId:'cleaning-1' } }} /></I18nProvider>)
  try {
    await waitFor(() => expect(ui.getByText(/当前账号不能从检查反馈直接登记/)).toBeTruthy())
    fireEvent.press(ui.getByText('提交记录'))
    expect(ui.getByDisplayValue('应保留这条草稿')).toBeTruthy()
    expect(ui.getByDisplayValue('应保留完工说明')).toBeTruthy()
    expect(ui.getByText('深度清洁后照片（必填）')).toBeTruthy()
    expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
    expect(api.recordDeepCleaningCompletion).not.toHaveBeenCalled()
  } finally {
    ui.unmount()
    mockUser = oldUser
    storage.readJsonState.mockReset().mockResolvedValue({status:'missing',value:null})
  }
})

test('a field inspector records own completed work on the selected original repair without calling manager APIs', async () => {
  const oldUser = mockUser
  mockUser = {id:'inspector-1',username:'inspector',role:'cleaning_inspector',roles:['cleaning_inspector']}
  const storage = require('../../lib/storage')
  const api = require('../../lib/api')
  const field = require('../../lib/fieldMaintenanceCompletion')
  field.getFieldMaintenanceAccess.mockResolvedValue({can_record_completion:true,existing:[{id:'original-maint',area:'阳台',detail:'阳台已有维修'}]})
  field.recordFieldMaintenanceCompletion.mockClear()
  api.createPropertyFeedback.mockClear()
  api.completePropertyFeedbackProject.mockClear()
  storage.readJsonState.mockReset().mockResolvedValue({status:'valid',value:{
    version:2,owner_user_id:'inspector-1',owner_property_identity:'property-1',source_task_id:'cleaning-1',source_binding_status:'confirmed',source_binding_reason:'exact',
    kind:'maintenance',maintenanceDrafts:[{clientId:'field-original-draft',area:'阳台',detail:'阳台已有维修',submitAsCompleted:true,media:[],
      completionAfterPhotos:['cleaning/field-self-work/fixture/after.jpg'],completionNote:'已修'}],
  }})
  const Screen = require('./FeedbackFormScreen').default
  const ui = render(<I18nProvider><Screen navigation={{navigate:jest.fn(),goBack:jest.fn(),setOptions:jest.fn()}} route={{key:'own',name:'FeedbackForm',params:{taskId:'w-feedback',sourceTaskId:'cleaning-1'}}} /></I18nProvider>)
  try {
    fireEvent.press(await ui.findByText('补回原工单：阳台已有维修'))
    await waitFor(() => expect(ui.getByTestId('feedback-draft-storage-saved-banner')).toBeTruthy())
    fireEvent.press(ui.getByText('提交记录'))
    await waitFor(() => expect(field.recordFieldMaintenanceCompletion).toHaveBeenCalledWith('test-token',expect.objectContaining({
      existingRecordId:'original-maint',sourceTaskId:'cleaning-1',operationId:'field-field-original-draft',afterPhotos:['cleaning/field-self-work/fixture/after.jpg'],
    })))
    expect(api.createPropertyFeedback).not.toHaveBeenCalled()
    expect(api.completePropertyFeedbackProject).not.toHaveBeenCalled()
  } finally {
    ui.unmount()
    mockUser = oldUser
    field.getFieldMaintenanceAccess.mockResolvedValue({can_record_completion:true,existing:[]})
    storage.readJsonState.mockReset().mockResolvedValue({status:'missing',value:null})
  }
})

test('latent two-project deep completion branch blocks whole-record submission without changing either project', () => {
  // No caller exists for openProjectAction. Execute the exact source guard rather than inventing a UI entry.
  const source = require('fs').readFileSync(require('path').join(process.cwd(), 'src/screens/tasks/FeedbackFormScreen.tsx'), 'utf8') as string
  const start = source.indexOf("if (actionFeedback.kind === 'deep_cleaning') {", source.indexOf('async function saveProjectAction'))
  const end = source.indexOf('        if (!projectForm.after_photos.length)', start)
  const block = source.slice(start, end)
  expect(block).not.toContain('recordDeepCleaningCompletion')
  expect(block).not.toContain('resolveTransientFeedbackReferences')
  const feedback = { kind: 'deep_cleaning', status: 'assigned', projects: [{ id: 'A', status: 'todo' }, { id: 'B', status: 'todo' }] }
  const before = JSON.stringify(feedback)
  const alert = jest.fn()
  const invokeGuard = new Function('actionFeedback', 'actionProject', 'Alert', 't', block)
  feedback.projects.forEach((project) => invokeGuard(feedback, project, { alert }, (key: string) => key))
  expect(alert).toHaveBeenCalledTimes(2)
  expect(alert.mock.calls[0][1]).toContain('任务详情提交整单完成')
  expect(JSON.stringify(feedback)).toBe(before)
  expect((source.match(/openProjectAction\(/g) || []).length).toBe(1)
})
