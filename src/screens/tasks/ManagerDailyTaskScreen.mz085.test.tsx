import React from 'react'
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import { I18nProvider } from '../../lib/i18n'

const noticeText = 'TEST-MZ085：合成蓝色标记箱留在入口，请勿移动。'
const noticePhoto = 'cleaning/test-mz085/history-notice-085.jpg'

const mockTask: any = {
  id: 'cleaning_task:mz085-source',
  business_identity: 'synthetic:mz085:history',
  task_kind: 'cleaning',
  task_type: 'checkout_clean',
  source_type: 'cleaning_tasks',
  source_id: 'mz085-source',
  source_ids: ['mz085-source'],
  active_source_ids: ['mz085-source'],
  cleaning_task_ids: ['mz085-source'],
  inspection_task_ids: [],
  title: 'TEST-MZ085 退房清洁',
  summary: 'TEST-MZ085 已完工只读历史',
  scheduled_date: '2020-01-02',
  date: '2020-01-02',
  actual_date: '2020-01-02',
  completed_at: '2020-01-02T03:15:00.000Z',
  start_time: '10:00',
  end_time: null,
  status: 'completed',
  work_record_read_only: true,
  work_record_visible: true,
  work_record_state: 'completed',
  execution_role: 'cleaning',
  assignee_id: 'mz085-cleaner',
  cleaner_id: 'mz085-cleaner',
  inspector_id: 'mz085-inspector',
  property: {
    id: 'mz085-property',
    code: 'TEST-MZ085',
    region: 'melbourne',
    address: 'TEST MZ085 合成位置',
    unit_type: 'TEST',
    access_guide_link: '',
  },
  read_only_views: {
    property_access: false,
    guest_context: true,
    lock_codes: false,
    cleaner_photos: false,
    inspection_photos: false,
    guest_key_photo: false,
    media_scope: 'manager',
    media_source_ids: ['mz085-source'],
  },
  guest_luggage: {
    id: 'mz085-notice',
    note: noticeText,
    photo_urls: [noticePhoto],
    current_user_acknowledged: false,
    acknowledgements: {
      cleaners: [{ user_id: 'mz085-cleaner', user_name: 'TEST-MZ085 清洁', acknowledged: true, acknowledged_at: '2020-01-02T01:00:00.000Z' }],
      inspectors: [{ user_id: 'mz085-inspector', user_name: 'TEST-MZ085 检查', acknowledged: false, acknowledged_at: null }],
    },
  },
  available_actions: [],
}

const mockAuthState = {
  token: 'mz085-local-token',
  user: { id: 'mz085-manager', username: 'test-mz085-manager', role: 'offline_manager', roles: ['offline_manager'] },
}

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}))

jest.mock('expo-av', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    ResizeMode: { CONTAIN: 'contain' },
    Video: (props: any) => React.createElement('Video', props),
  }
})

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}))

jest.mock('../../lib/auth', () => ({ useAuth: () => mockAuthState }))

jest.mock('../../lib/api', () => ({
  acknowledgeGuestLuggageNotice: jest.fn(),
  changeGuestReadyNotification: jest.fn(),
  deleteGuestLuggageNotice: jest.fn(),
  getCleaningConsumables: jest.fn(async () => ({ living_room_photo_urls: [], items: [] })),
  getCompletionPhotos: jest.fn(async () => ({ items: [] })),
  getInspectionPhotos: jest.fn(async () => ({ items: [] })),
  getRestockProof: jest.fn(async () => ({ items: [] })),
  getWorkTaskFormPhotos: jest.fn(async () => ({ items: [] })),
  markGuestCheckedOutByOrder: jest.fn(),
  markGuestCheckedOutByTasks: jest.fn(),
  previewCleaningTaskPasswordAuthority: jest.fn(),
  saveGuestLuggageNotice: jest.fn(),
  updateCleaningTaskManagerFields: jest.fn(),
  uploadMzappMedia: jest.fn(),
}))

jest.mock('../../lib/workTasksStore', () => ({
  applyManagerTaskSaveReceipt: jest.fn(async () => ({ supported: false, appliedItems: 0, persisted: false, projectionRefreshRequired: true })),
  beginManagerTaskSaveOperation: jest.fn(() => true),
  failManagerTaskSaveOperation: jest.fn(),
  findWorkTaskItemByAnyId: () => mockTask,
  getWorkTasksSnapshot: () => ({ items: [mockTask] }),
  patchWorkTaskItem: jest.fn(async () => {}),
  patchWorkTaskItems: jest.fn(async () => {}),
  reconcileActiveWorkTasksAfterLocalPatch: jest.fn(async () => false),
  requestWorkTasksRefresh: jest.fn(async () => {}),
  subscribeWorkTasks: jest.fn(() => () => {}),
}))

jest.mock('../../lib/noticesStore', () => ({ prependNotice: jest.fn(async () => {}) }))

jest.mock('../../components/CleaningMediaImage', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    __esModule: true,
    default: (props: any) => React.createElement('CleaningMediaImage', { ...props, testID: 'mz085-thumbnail' }),
  }
})

jest.mock('../../components/CleaningMediaPreview', () => {
  const React = jest.requireActual<typeof import('react')>('react')
  return {
    __esModule: true,
    default: (props: any) => React.createElement('CleaningMediaPreview', { ...props, testID: 'mz085-preview' }),
  }
})

test('MZ-085 manager history presents one lower temporary notice while preserving preview and acknowledgement semantics', async () => {
  const ManagerDailyTaskScreen = jest.requireActual<typeof import('./ManagerDailyTaskScreen')>('./ManagerDailyTaskScreen').default as React.ComponentType<any>
  const ui = render(
    <I18nProvider>
      <ManagerDailyTaskScreen
        navigation={{ navigate: jest.fn(), addListener: jest.fn(() => () => {}) } as any}
        route={{ key: 'mz085-history', name: 'ManagerDailyTask', params: { taskId: mockTask.id } } as any}
      />
    </I18nProvider>,
  )

  await waitFor(() => expect(ui.getByTestId('work-record-read-only-info')).toBeTruthy())

  const upper = within(ui.getByTestId('work-record-read-only-info'))
  expect(upper.queryByText(noticeText)).toBeNull()
  expect(upper.queryByTestId('guest-luggage-photo-0')).toBeNull()

  expect(ui.getAllByText('当天任务临时通知')).toHaveLength(1)
  expect(ui.getAllByText(noticeText)).toHaveLength(1)
  expect(ui.queryByDisplayValue(noticeText)).toBeNull()

  const thumbnails = ui.UNSAFE_getAllByType('CleaningMediaImage' as any)
    .filter((node) => node.props.remoteReference === noticePhoto)
  expect(thumbnails).toHaveLength(1)
  expect(thumbnails[0].props.guestLuggageId).toBe('mz085-notice')

  expect(ui.getByText('知晓状态')).toBeTruthy()
  expect(ui.getByText('TEST-MZ085 清洁')).toBeTruthy()
  expect(ui.getByText('TEST-MZ085 检查')).toBeTruthy()
  expect(ui.queryByText('我已知晓')).toBeNull()

  fireEvent.press(ui.getByTestId('guest-luggage-photo-0'))
  expect(ui.getByTestId('mz085-preview').props).toEqual(expect.objectContaining({
    reference: noticePhoto,
    guestLuggageId: 'mz085-notice',
  }))
  fireEvent.press(ui.getByTestId('mz085-preview'))
  expect(ui.queryByTestId('mz085-preview')).toBeNull()
})
