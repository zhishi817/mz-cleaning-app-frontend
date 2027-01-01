import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { I18nProvider } from '../../lib/i18n'

const mockSnapshot = {
  items: [
    {
      id: 'w-inspection',
      task_kind: 'inspection',
      source_type: 'cleaning_tasks',
      source_id: 'cleaning-1',
      title: '测试房源检查',
      assignee_name: 'Cleaner A',
      property_id: 'property-1',
      property: { id: 'property-1', code: 'TEST-1', address: '测试地址' },
      available_actions: [{ id: 'submit_inspection', enabled: true, target: 'InspectionPanel' }],
      restock_items: [{ item_id: 'stock-1', label: '清洁袋', qty: 1 }],
    },
  ],
}

const mockSuppliesCatalogItems = [
  { id: 'manual-other', label: '其他补充用品', kind: 'consumable' },
  { id: 'manual-next', label: '下次补充用品', kind: 'consumable' },
]

const mockGetInspectionPanelBatch = jest.fn(async (_taskId?: string) => null)

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))

jest.mock('@react-native-community/netinfo', () => ({
  useNetInfo: () => ({ isConnected: true, isInternetReachable: true }),
}))

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}))
jest.mock('expo-av', () => {
  const mockReact = require('react')
  const { View } = require('react-native')
  return { ResizeMode: { CONTAIN: 'contain' }, Video: (props: any) => mockReact.createElement(View, props) }
})

jest.mock('../../lib/auth', () => ({
  useAuth: () => ({
    token: 'test-token',
    user: { id: 'inspector-1', username: 'Inspector B', role: 'cleaning_inspector' },
  }),
}))
jest.mock('../../lib/inspectionPanelFeedbackDraft', () => ({
  getInspectionPanelFeedbackDraft: jest.fn(async () => null),
}))
jest.mock('../../lib/inspectionPanelDraft', () => ({
  clearInspectionPanelDraft: jest.fn(async () => {}),
  getInspectionPanelDraft: jest.fn(async () => null),
  setInspectionPanelDraft: jest.fn(async () => {}),
}))
jest.mock('../../lib/inspectionPanelSubmitQueue', () => ({
  bindInspectionPanelCleaningTaskId: jest.fn(async () => null),
  createInspectionPanelLocalMedia: jest.fn(async (params: any) => ({
    id: 'media-1',
    local_uri: 'file:///test.jpg',
    captured_by_user_id: params.captured_by_user_id,
    captured_at: params.capturedAt,
    watermark_text: params.watermarkText,
  })),
  discardInspectionPanelBatch: jest.fn(async () => null),
  findInspectionPanelValidationIssue: jest.fn(() => null),
  getInspectionPanelBatch: mockGetInspectionPanelBatch,
  resolveInspectionPanelBatch: jest.fn(async (params: any) => ({
    item: await mockGetInspectionPanelBatch(params.task_id),
    matched_by: 'display_task_id',
    ambiguous_count: 0,
  })),
  inspectionPanelFailedStepDetails: jest.fn(() => []),
  inspectionPanelLocalMediaSummary: jest.fn(() => null),
  processInspectionPanelSubmitQueue: jest.fn(async () => null),
  saveInspectionPanelDraftBatch: jest.fn(async () => null),
  supplementDeepCleaningBatchExecutor: jest.fn(async () => null),
  submitInspectionPanelBatch: jest.fn(async () => null),
  subscribeInspectionPanelSubmitQueue: jest.fn(() => () => {}),
  validateInspectionPanelSnapshot: jest.fn(() => null),
}))
jest.mock('../../lib/cleaningInspection', () => ({
  inspectionScopeLabel: () => '房间检查',
  isPasswordOnlyInspectionTask: () => false,
}))
jest.mock('../../lib/imageCompression', () => ({ compressImageForUpload: jest.fn(async (uri: string) => uri) }))
jest.mock('../../lib/taskTime', () => ({
  canSkipInspectionPhotosForGuestArrival: () => false,
  isEarlyCheckinTime: () => false,
}))
jest.mock('../../lib/useSuppliesCatalogStore', () => ({
  ensureSuppliesCatalogLoaded: jest.fn(async () => {}),
  retrySuppliesCatalog: jest.fn(async () => {}),
  useSuppliesCatalogStore: () => ({
    items: mockSuppliesCatalogItems,
    hydrated: true,
    loading: false,
    refreshing: false,
    error: null,
    isFromCache: false,
    lastSyncedAt: null,
  }),
}))
jest.mock('../../lib/workTasksStore', () => ({
  getWorkTasksSnapshot: () => mockSnapshot,
  patchWorkTaskItem: jest.fn(async () => {}),
  subscribeWorkTasks: jest.fn(() => () => {}),
}))
jest.mock('../../lib/storage', () => ({
  getJson: jest.fn(async () => null),
  setJson: jest.fn(async () => {}),
  remove: jest.fn(async () => {}),
}))
jest.mock('../../lib/api', () => ({
  listDeepCleaningExecutors: jest.fn(async () => [{ id: 'actual-cleaner', name: 'Fixture Cleaner' }]),
  appendInspectionIssuePhotos: jest.fn(async () => ({ ok: true, appended: 1 })),
  getCleaningConsumables: jest.fn(async () => null),
  getInspectionPhotos: jest.fn(async () => ({ items: [] })),
  getWorkTaskFormPhotos: jest.fn(async () => ({ items: [] })),
  uploadCleaningMedia: jest.fn(async () => ({ url: 'https://example.test/inspection-issue.jpg' })),
}))
jest.mock('../../components/GuestLuggageCard', () => () => null)
jest.mock('../../components/CleaningMediaImage', () => (props: any) => {
  const mockReact = require('react')
  const { View } = require('react-native')
  return mockReact.createElement(View, { ...props, testID: 'inspection-media-image' })
})
jest.mock('../../components/CleaningMediaPreview', () => (props: any) => {
  const mockReact = require('react')
  const { View } = require('react-native')
  return mockReact.createElement(View, { ...props, testID: props.testID || 'cleaning-media-preview' })
})
jest.mock('../../components/ui/ResponsiveImageGrid', () => (props: any) => {
  const mockReact = require('react')
  return mockReact.createElement(
    mockReact.Fragment,
    null,
    (props.items || []).map((item: any, index: number) =>
      mockReact.createElement(
        mockReact.Fragment,
        { key: item.key || item.id || index },
        props.renderItem(item, index),
      ),
    ),
  )
})
jest.mock('../../components/ui/SafeAreaBottomBar', () => () => null)
jest.mock('../../components/ui/AppTextInput', () => (props: any) => {
  const mockReact = require('react')
  const { TextInput } = require('react-native')
  return mockReact.createElement(TextInput, props)
})

const { Alert, ActivityIndicator } = require('react-native')
const Screen = require('./InspectionPanelScreen').default
const Button = require('../../components/ui/AppButton').default
const q = require('../../lib/inspectionPanelSubmitQueue')
const label = '提交本页检查与补充'
test('提交检查立即锁定，读取超时或失败可重试，迟到结果不提交', async () => {
  jest.clearAllMocks()
  q.findInspectionPanelValidationIssue.mockImplementation(
    jest.requireActual('../../lib/inspectionPanelSubmitQueue').findInspectionPanelValidationIssue,
  )
  const alerts = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const areas = ['living', 'sofa', 'bedroom', 'kitchen', 'bathroom', 'balcony']
  const photos = Object.fromEntries(
    areas.map((a, i) => [
      a,
      i >= 5
        ? []
        : [
            {
              id: a,
              local_uri: 'file:///test-' + a + '.jpg',
              name: a + '.jpg',
              mime_type: 'image/jpeg',
              captured_at: '2026-12-29T01:00:00Z',
            },
          ],
    ]),
  )
  const ids = {
    task_id: 'w-inspection',
    cleaning_task_id: 'cleaning-1',
    property_id: 'property-1',
    property_code: 'TEST-1',
  }
  const batch = {
    ...ids,
    id: 'test022',
    status: 'draft',
    steps: {},
    snapshot: {
      ...ids,
      room_photo_requirement: 'required',
      restock_confirmed_sufficient: true,
      restock: [],
      room_photos: photos,
      cleaning_issue: [],
      feedback: null,
    },
  }
  const resolved = { item: batch, matched_by: 'display_task_id', ambiguous_count: 0 }
  q.resolveInspectionPanelBatch.mockReset().mockResolvedValue(resolved)
  q.submitInspectionPanelBatch.mockResolvedValue({ ...batch, status: 'pending_submit' })
  const nav = { navigate: jest.fn(), addListener: jest.fn(() => () => {}), setOptions: jest.fn() }
  const ui = render(
    <I18nProvider>
      <Screen
        navigation={nav}
        route={{
          key: 'inspection-submit',
          name: 'InspectionPanel',
          params: { taskId: ids.task_id, sourceId: ids.cleaning_task_id },
        }}
      />
    </I18nProvider>,
  )
  await waitFor(() => expect(ui.getByTestId('inspection-photo-living-0')).toBeTruthy())
  fireEvent.press(ui.getByText('房号正确，继续'))
  await waitFor(() => expect(ui.queryByTestId('inspection-room-confirmation')).toBeNull())
  const button = () => ui.UNSAFE_getAllByType(Button).find((b: any) => b.props.label === label)
  const press = () => fireEvent.press(ui.getByText(label))
  expect(ui.queryAllByTestId(/^inspection-photo-\w+-0$/)).toHaveLength(5)
  jest.clearAllMocks()
  jest.useFakeTimers()
  try {
    let release!: () => void
    q.resolveInspectionPanelBatch.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve(resolved)
      }),
    )
    press()
    expect(button()?.props.loading).toBe(true)
    expect(button()?.props.disabled).toBe(true)
    expect(ui.UNSAFE_queryAllByType(ActivityIndicator).length).toBeGreaterThan(0)
    press()
    expect(q.resolveInspectionPanelBatch).toHaveBeenCalledTimes(1)
    await act(async () => {
      jest.advanceTimersByTime(10000)
    })
    expect(alerts).toHaveBeenCalledWith('读取草稿超时', expect.stringContaining('重试'))
    expect(button()?.props.disabled).toBe(false)

    q.resolveInspectionPanelBatch.mockRejectedValueOnce(new Error('TEST-READ'))
    await act(async () => {
      press()
    })
    expect(alerts).toHaveBeenCalledWith('读取草稿失败', expect.stringContaining('重试'))
    expect(button()?.props.disabled).toBe(false)
    expect(q.saveInspectionPanelDraftBatch).not.toHaveBeenCalled()
    expect(q.submitInspectionPanelBatch).not.toHaveBeenCalled()
    expect(q.processInspectionPanelSubmitQueue).not.toHaveBeenCalled()
    expect(ui.queryAllByTestId(/^inspection-photo-\w+-0$/)).toHaveLength(5)

    await act(async () => {
      press()
    })
    expect(q.submitInspectionPanelBatch).toHaveBeenCalledTimes(1)
    await act(async () => {
      release()
    })
    expect(q.saveInspectionPanelDraftBatch).toHaveBeenCalledTimes(1)
    expect(q.submitInspectionPanelBatch).toHaveBeenCalledTimes(1)
    expect(q.processInspectionPanelSubmitQueue).toHaveBeenCalledTimes(1)
    expect(button()?.props.loading).toBe(false)
  } finally {
    jest.useRealTimers()
    alerts.mockRestore()
    ui.unmount()
  }
})
