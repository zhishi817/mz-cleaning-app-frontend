function fixtureToken(token: string) { require('./mediaCaptureIdentity').setMediaCaptureSession('cleaner-1', token); return token }
jest.mock('./api', () => ({
  ApiError: class ApiError extends Error {},
  completePropertyFeedbackProject: jest.fn(),
  getDeepCleaningRecoveryContext: jest.fn(),
  checkDeepCleaningRecordCompletionAccess: jest.fn(async () => undefined),
  listDeepCleaningExecutors: jest.fn(async () => [{ id: 'actual-cleaner', name: 'Fixture cleaner' }]),
  recordDeepCleaningCompletion: jest.fn(async () => ({ ok: true, id: 'deep-atomic-fixture', workflow_status: 'pending_review' })),
  createPropertyFeedbackBatch: jest.fn(),
  isRetryableApiError: jest.fn(),
  saveInspectionPhotos: jest.fn(),
  saveRestockProof: jest.fn(),
  uploadCleaningMedia: jest.fn(),
}))

jest.mock('./inspectionThumbnailCache', () => ({
  createInspectionThumbnail: jest.fn(async () => null),
  inspectionThumbnailExists: jest.fn(() => false),
  pruneInspectionThumbnailCache: jest.fn(),
}))

jest.mock('./localMediaDrafts', () => ({
  deleteDraftMedia: jest.fn(),
  draftFileExists: jest.fn(() => true),
  draftMimeTypeFrom: jest.fn((_name: string, mimeType: string) => mimeType || 'image/jpeg'),
  persistDraftMedia: jest.fn(({ sourceUri }: { sourceUri: string }) => sourceUri),
}))

jest.mock('./inspectionPanelDraftRecovery', () => ({
  clearInspectionPanelDraftRecovery: jest.fn(async () => undefined),
  readInspectionPanelDraftRecovery: jest.fn(async () => null),
  writeInspectionPanelDraftRecovery: jest.fn(async () => 'file:///documents/recovery.json'),
}))

function getAsyncStorage() {
  return require('@react-native-async-storage/async-storage') as {
    clear: () => Promise<void>
    getItem: (key: string) => Promise<string | null>
    setItem: (key: string, value: string) => Promise<void>
  }
}

beforeEach(async () => {
  jest.clearAllMocks()
  jest.resetModules()
  await getAsyncStorage().clear()
  require('./mediaCaptureIdentity').setMediaCaptureSession('cleaner-1', 'token-1')
})

function baseSnapshot(taskId: string) {
  return {
    task_id: taskId,
    cleaning_task_id: `cleaning-${taskId}`,
    property_id: 'property-1',
    property_code: 'A1201',
    room_photo_requirement: 'password_only' as const,
    restock_confirmed_sufficient: false,
    restock: [],
    room_photos: {
      living: [],
      sofa: [],
      bedroom: [],
      kitchen: [],
      bathroom: [],
    },
    cleaning_issue: [],
    feedback: null,
  }
}

function localRoomPhoto(id: string) {
  return {
    id,
    local_uri: `file:///${id}.jpg`,
    thumbnail_uri: null,
    uploaded_key: null,
    uploaded_url: null,
    name: `${id}.jpg`,
    mime_type: 'image/jpeg',
    captured_by_user_id: 'cleaner-1', captured_at: '2026-07-25T00:00:00.000Z',
  }
}

test('rejects a required-photo snapshot when any room area is missing', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-required-photos',
    cleaning_task_id: 'cleaning-task-required-photos',
    snapshot: {
      ...baseSnapshot('task-required-photos'),
      room_photo_requirement: 'required',
      restock_confirmed_sufficient: true,
    },
  })

  await expect(queueMod.submitInspectionPanelBatch('task-required-photos'))
    .rejects.toThrow('请拍摄 客厅 检查照片')
  expect((await queueMod.getInspectionPanelBatch('task-required-photos'))?.status).toBe('draft')
})

test('requires the new bathroom overall photo before submitting inspection photos', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-required-bathroom-photo',
    cleaning_task_id: 'cleaning-task-required-bathroom-photo',
    snapshot: {
      ...baseSnapshot('task-required-bathroom-photo'),
      room_photo_requirement: 'required',
      restock_confirmed_sufficient: true,
      room_photos: {
        living: [localRoomPhoto('living')],
        sofa: [localRoomPhoto('sofa')],
        bedroom: [localRoomPhoto('bedroom')],
        kitchen: [localRoomPhoto('kitchen')],
        bathroom: [],
      },
    },
  })

  await expect(queueMod.submitInspectionPanelBatch('task-required-bathroom-photo'))
    .rejects.toThrow('请拍摄 浴室 检查照片')
})

test('resolves one exact source batch after a display task id changes without re-keying storage', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'display-before-status-change',
    cleaning_task_id: 'source-msq4504e',
    property_id: 'property-msq',
    property_code: 'MSQ4504E',
    snapshot: {
      ...baseSnapshot('display-before-status-change'),
      cleaning_task_id: 'source-msq4504e',
      property_id: 'property-msq',
      property_code: 'MSQ4504E',
    },
  })

  const resolution = await queueMod.resolveInspectionPanelBatch({
    task_id: 'display-after-status-change',
    cleaning_task_id: 'source-msq4504e',
    property_id: 'property-msq',
    property_code: 'MSQ4504E',
  })
  expect(resolution.matched_by).toBe('source_task_id')
  expect(resolution.item?.task_id).toBe('display-before-status-change')
  expect(await queueMod.getInspectionPanelBatch('display-after-status-change')).toBeNull()
})

test('a deferred/check-in merged display resolves only the authoritative check-in source batch', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  for (const fixture of [
    { taskId: 'deferred-display-before-merge', sourceId: 'deferred-checkout-source' },
    { taskId: 'checkin-display-before-merge', sourceId: 'checkin-action-source' },
  ]) {
    await queueMod.saveInspectionPanelDraftBatch({
      task_id: fixture.taskId,
      cleaning_task_id: fixture.sourceId,
      property_id: 'property-merged',
      property_code: 'MERGED-406',
      snapshot: {
        ...baseSnapshot(fixture.taskId),
        cleaning_task_id: fixture.sourceId,
        property_id: 'property-merged',
        property_code: 'MERGED-406',
      },
    })
  }

  const resolution = await queueMod.resolveInspectionPanelBatch({
    task_id: 'deferred-checkin:deferred-checkout-source:checkin-action-source',
    cleaning_task_id: 'checkin-action-source',
    property_id: 'property-merged',
    property_code: 'MERGED-406',
  })
  expect(resolution).toEqual(expect.objectContaining({
    matched_by: 'source_task_id',
    ambiguous_count: 0,
  }))
  expect(resolution.item?.task_id).toBe('checkin-display-before-merge')
  expect(resolution.item?.cleaning_task_id).toBe('checkin-action-source')
})

test('source fallback fails closed for another property or multiple local inspection rounds', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  for (const taskId of ['round-a', 'round-b']) {
    await queueMod.saveInspectionPanelDraftBatch({
      task_id: taskId,
      cleaning_task_id: 'shared-source',
      property_id: 'property-a',
      property_code: 'A101',
      snapshot: {
        ...baseSnapshot(taskId),
        cleaning_task_id: 'shared-source',
        property_id: 'property-a',
        property_code: 'A101',
      },
    })
  }

  expect(await queueMod.resolveInspectionPanelBatch({
    task_id: 'new-display',
    cleaning_task_id: 'shared-source',
    property_id: 'property-b',
    property_code: 'B202',
  })).toEqual({ item: null, matched_by: 'ambiguous', ambiguous_count: 2 })

  const ambiguous = await queueMod.resolveInspectionPanelBatch({
    task_id: 'new-display',
    cleaning_task_id: 'shared-source',
    property_id: 'property-a',
    property_code: 'A101',
  })
  expect(ambiguous.item).toBeNull()
  expect(ambiguous.matched_by).toBe('ambiguous')
  expect(ambiguous.ambiguous_count).toBe(2)
})

test('fails closed when an exact display key belongs to another source or property', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'reused-display-key',
    cleaning_task_id: 'source-before-refresh',
    property_id: 'property-before-refresh',
    property_code: 'A101',
    snapshot: {
      ...baseSnapshot('reused-display-key'),
      cleaning_task_id: 'source-before-refresh',
      property_id: 'property-before-refresh',
      property_code: 'A101',
    },
  })

  expect(await queueMod.resolveInspectionPanelBatch({
    task_id: 'reused-display-key',
    cleaning_task_id: 'source-after-refresh',
    property_id: 'property-after-refresh',
    property_code: 'B202',
  })).toEqual({ item: null, matched_by: 'conflict', ambiguous_count: 1 })
})

test('exposes failed sync steps and retained local media for the inspector status panel', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const item = {
    submit_id: 'submit-status',
    task_id: 'task-status',
    cleaning_task_id: 'cleaning-task-status',
    property_id: 'property-1',
    property_code: 'A1201',
    status: 'partial_failed' as const,
    created_at: '2026-07-24T00:00:00.000Z',
    updated_at: '2026-07-24T00:00:00.000Z',
    snapshot: {
      ...baseSnapshot('task-status'),
      room_photo_requirement: 'required' as const,
      restock_confirmed_sufficient: true,
      room_photos: {
        living: [{ id: 'local-1', local_uri: 'file:///local-1.jpg', thumbnail_uri: null, uploaded_key: null, uploaded_url: null, name: 'local-1.jpg', mime_type: 'image/jpeg', captured_by_user_id: 'cleaner-1', captured_at: '2026-07-24T00:00:00.000Z' }],
        sofa: [],
        bedroom: [],
        kitchen: [],
        bathroom: [],
      },
      cleaning_issue: [],
      restock: [],
    },
    steps: {
      upload_media: { status: 'succeeded' as const, error: null },
      save_restock_proof: { status: 'succeeded' as const, error: null },
      save_inspection_photos: { status: 'failed' as const, error: '服务器错误，请稍后重试' },
      create_feedback_batch: { status: 'pending' as const, error: null },
      complete_feedback_projects: { status: 'pending' as const, error: null },
    },
    last_error: '服务器错误，请稍后重试',
  }

  expect(queueMod.inspectionPanelFailedStepDetails(item)).toEqual([
    { key: 'save_inspection_photos', label: '保存检查照片记录', error: '服务器错误，请稍后重试' },
  ])
  expect(queueMod.inspectionPanelLocalMediaSummary(item)).toMatchObject({ total: 1, retained: 1, remoteReferenced: 0 })
})

test('allows missing room photos only after guest arrival skip is explicitly recorded', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-guest-arrived',
    cleaning_task_id: 'cleaning-task-guest-arrived',
    snapshot: {
      ...baseSnapshot('task-guest-arrived'),
      room_photo_requirement: 'guest_arrival_confirmed',
      restock_confirmed_sufficient: true,
    },
  })

  const submitted = await queueMod.submitInspectionPanelBatch('task-guest-arrived')
  expect(submitted?.status).toBe('pending_submit')
})

test('only allows video after a formal batch has durable local or remote photo references', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const completeSnapshot = {
    ...baseSnapshot('task-video-gate'),
    room_photo_requirement: 'required' as const,
    restock_confirmed_sufficient: true,
    room_photos: {
      living: [localRoomPhoto('living')],
      sofa: [localRoomPhoto('sofa')],
      bedroom: [localRoomPhoto('bedroom')],
      kitchen: [localRoomPhoto('kitchen')],
      bathroom: [localRoomPhoto('bathroom')],
    },
  }

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-video-gate',
    cleaning_task_id: 'cleaning-task-video-gate',
    snapshot: completeSnapshot,
  })
  await queueMod.submitInspectionPanelBatch('task-video-gate')

  expect(queueMod.getInspectionPanelVideoReadiness(await queueMod.getInspectionPanelBatch('task-video-gate'))).toMatchObject({
    ready: true,
    skipInspectionPhotos: false,
  })

  const localMedia = require('./localMediaDrafts') as { draftFileExists: jest.Mock }
  localMedia.draftFileExists.mockReturnValue(false)
  expect(queueMod.getInspectionPanelVideoReadiness(await queueMod.getInspectionPanelBatch('task-video-gate'))).toMatchObject({
    ready: false,
  })
})

test('guest-arrival-confirmed batch is video-ready without room photos', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-video-guest-arrival',
    cleaning_task_id: 'cleaning-task-video-guest-arrival',
    snapshot: {
      ...baseSnapshot('task-video-guest-arrival'),
      room_photo_requirement: 'guest_arrival_confirmed',
      restock_confirmed_sufficient: true,
    },
  })
  const submitted = await queueMod.submitInspectionPanelBatch('task-video-guest-arrival')

  expect(queueMod.getInspectionPanelVideoReadiness(submitted)).toEqual({
    ready: true,
    reason: null,
    skipInspectionPhotos: true,
  })
})

test('allows carry-forward restock items without proof photos and persists the next-checkout label', async () => {
  const api = require('./api') as {
    isRetryableApiError: jest.Mock
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  api.isRetryableApiError.mockReturnValue(false)
  api.saveRestockProof.mockResolvedValue({ ok: true })
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })

  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-carry-forward',
    cleaning_task_id: 'cleaning-task-carry-forward',
    property_id: 'property-1',
    property_code: 'A1201',
    snapshot: {
      ...baseSnapshot('task-carry-forward'),
      restock: [
        {
          item_id: 'dish_detergent',
          label: '洗洁精',
          qty: 2,
          status: 'carry_forward',
          source_photo_url: null,
          proof_media: [],
          note: '下次退房补',
          origin: 'manual',
        },
      ],
    },
  })

  await queueMod.submitInspectionPanelBatch('task-carry-forward')
  const result = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-carry'))

  expect(result).toEqual({ processed: 1, remaining: 0 })
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.saveRestockProof).toHaveBeenCalledWith(
    'token-carry',
    'cleaning-task-carry-forward',
    expect.objectContaining({
      items: [
        expect.objectContaining({
          item_id: 'dish_detergent',
          label: '洗洁精',
          status: 'carry_forward',
          proof_url: 'no_photo',
          proof_urls: [],
        }),
      ],
    }),
    expect.objectContaining({ skipAuthInvalidation: true }),
  )
})

test('keeps a submitted batch without cleaning task id and syncs after binding the action target', async () => {
  const api = require('./api') as {
    isRetryableApiError: jest.Mock
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  api.isRetryableApiError.mockReturnValue(false)
  api.saveRestockProof.mockResolvedValue({ ok: true })
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })

  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-wait-source',
    cleaning_task_id: '',
    snapshot: {
      ...baseSnapshot('task-wait-source'),
      cleaning_task_id: '',
      restock_confirmed_sufficient: true,
      room_photo_requirement: 'guest_arrival_confirmed',
    },
  })
  await queueMod.submitInspectionPanelBatch('task-wait-source')

  const waiting = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-wait'))

  expect(waiting).toEqual({ processed: 0, remaining: 1 })
  expect(api.saveRestockProof).not.toHaveBeenCalled()
  expect(api.saveInspectionPhotos).not.toHaveBeenCalled()
  expect(await queueMod.getInspectionPanelBatch('task-wait-source')).toMatchObject({
    status: 'pending_submit',
    cleaning_task_id: '',
    last_error: '已保存到本机，等待任务信息刷新后自动同步。',
  })

  await queueMod.bindInspectionPanelCleaningTaskId({
    task_id: 'task-wait-source',
    cleaning_task_id: 'cleaning-action-target',
    property_id: 'property-1',
    property_code: 'A1201',
  })
  const synced = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-wait'))

  expect(synced).toEqual({ processed: 1, remaining: 0 })
  expect(api.saveRestockProof).toHaveBeenCalledWith(
    'token-wait',
    'cleaning-action-target',
    expect.any(Object),
    { skipAuthInvalidation: true },
  )
  expect(api.saveInspectionPhotos).toHaveBeenCalledWith(
    'token-wait',
    'cleaning-action-target',
    expect.objectContaining({ items: [], guest_arrival_confirmed: true }),
    { skipAuthInvalidation: true },
  )
  expect((await queueMod.getInspectionPanelBatch('task-wait-source'))?.status).toBe('synced')
})

test('does not emit a queue update when binding the same action target again', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-stable-bind',
    cleaning_task_id: 'cleaning-task-stable-bind',
    snapshot: baseSnapshot('task-stable-bind'),
  })
  const listener = jest.fn()
  const unsubscribe = queueMod.subscribeInspectionPanelSubmitQueue(listener)

  await queueMod.bindInspectionPanelCleaningTaskId({
    task_id: 'task-stable-bind',
    cleaning_task_id: 'cleaning-task-stable-bind',
    property_id: 'property-1',
    property_code: 'A1201',
  })

  expect(listener).not.toHaveBeenCalled()
  unsubscribe()
})

test('never rewrites a non-empty source when binding receives a conflicting action target', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-conflicting-bind',
    cleaning_task_id: 'source-original',
    property_id: 'property-original',
    property_code: 'A1201',
    snapshot: {
      ...baseSnapshot('task-conflicting-bind'),
      cleaning_task_id: 'source-original',
      property_id: 'property-original',
      property_code: 'A1201',
    },
  })
  await queueMod.bindInspectionPanelCleaningTaskId({
    task_id: 'task-conflicting-bind',
    cleaning_task_id: 'source-different',
    property_id: 'property-different',
    property_code: 'B2202',
  })

  expect(await queueMod.getInspectionPanelBatch('task-conflicting-bind')).toMatchObject({
    cleaning_task_id: 'source-original',
    property_id: 'property-original',
    property_code: 'A1201',
    snapshot: {
      cleaning_task_id: 'source-original',
      property_id: 'property-original',
      property_code: 'A1201',
    },
  })
})

test('blocks a legacy pending batch with missing required photos before any API call', async () => {
  const api = require('./api') as {
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  await getAsyncStorage().setItem(require('./mediaCaptureIdentity').mediaCaptureStorageKey('mzstay.inspection_panel_submit_queue.v1'), JSON.stringify([{
    submit_id: 'legacy-submit-1',
    task_id: 'legacy-task-1',
    cleaning_task_id: 'legacy-cleaning-1',
    status: 'pending_submit',
    created_at: '2026-06-23T10:00:00.000Z',
    updated_at: '2026-06-23T10:00:00.000Z',
    snapshot: {
      ...baseSnapshot('legacy-task-1'),
      cleaning_task_id: 'legacy-cleaning-1',
      room_photo_requirement: 'required',
      restock_confirmed_sufficient: true,
    },
    steps: {
      upload_media: { status: 'pending' },
      save_restock_proof: { status: 'pending' },
      save_inspection_photos: { status: 'pending' },
      create_feedback_batch: { status: 'pending' },
      complete_feedback_projects: { status: 'pending' },
    },
  }]))
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  const result = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-legacy'))

  expect(result).toEqual({ processed: 0, remaining: 1 })
  expect((await queueMod.getInspectionPanelBatch('legacy-task-1'))).toMatchObject({
    status: 'failed',
    last_error: '请拍摄 客厅 检查照片',
  })
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.saveRestockProof).not.toHaveBeenCalled()
  expect(api.saveInspectionPhotos).not.toHaveBeenCalled()
})

test('migrates an oversized legacy submit id and retries only failed business steps', async () => {
  const api = require('./api') as {
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  api.saveRestockProof.mockResolvedValue({ ok: true })
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })

  const oversizedSubmitId = 'x'.repeat(121)
  await getAsyncStorage().setItem(require('./mediaCaptureIdentity').mediaCaptureStorageKey('mzstay.inspection_panel_submit_queue.v1'), JSON.stringify([{
    submit_id: oversizedSubmitId,
    task_id: 'legacy-task-long-submit-id',
    cleaning_task_id: 'legacy-cleaning-long-submit-id',
    status: 'partial_failed',
    created_at: '2026-07-25T10:00:00.000Z',
    updated_at: '2026-07-25T10:00:00.000Z',
    snapshot: {
      ...baseSnapshot('legacy-task-long-submit-id'),
      cleaning_task_id: 'legacy-cleaning-long-submit-id',
      restock_confirmed_sufficient: true,
    },
    steps: {
      upload_media: { status: 'succeeded' },
      save_restock_proof: { status: 'failed', error: 'String must contain at most 120 character(s)' },
      save_inspection_photos: { status: 'failed', error: 'String must contain at most 120 character(s)' },
      create_feedback_batch: { status: 'succeeded', output: {} },
      complete_feedback_projects: { status: 'succeeded', output: {} },
    },
  }]))

  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const result = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-legacy-long-submit-id'))

  expect(result).toEqual({ processed: 1, remaining: 0 })
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.saveRestockProof).toHaveBeenCalledTimes(1)
  expect(api.saveInspectionPhotos).toHaveBeenCalledTimes(1)
  const migratedSubmitId = api.saveRestockProof.mock.calls[0][2].submit_id
  expect(typeof migratedSubmitId).toBe('string')
  expect(migratedSubmitId.length).toBeLessThanOrEqual(96)
  expect(migratedSubmitId).not.toBe(oversizedSubmitId)
  expect(api.saveInspectionPhotos.mock.calls[0][2].submit_id).toBe(migratedSubmitId)
  expect((await queueMod.getInspectionPanelBatch('legacy-task-long-submit-id'))?.status).toBe('synced')

  const persisted = JSON.parse((await getAsyncStorage().getItem(require('./mediaCaptureIdentity').mediaCaptureStorageKey('mzstay.inspection_panel_submit_queue.v1'))) || '[]')
  expect(persisted).toHaveLength(1)
  expect(persisted[0]).toMatchObject({ status: 'synced', submit_id: migratedSubmitId })
})

test('generates a bounded submit id even when the task id is long', async () => {
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const taskId = `task-${'x'.repeat(180)}`

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: taskId,
    cleaning_task_id: `cleaning-${taskId}`,
    snapshot: baseSnapshot(taskId),
  })

  const batch = await queueMod.getInspectionPanelBatch(taskId)
  expect(batch?.submit_id.length).toBeLessThanOrEqual(96)
})

test('persists partial feedback mapping and retries only missing client_item_id items', async () => {
  const api = require('./api') as {
    completePropertyFeedbackProject: jest.Mock
    createPropertyFeedbackBatch: jest.Mock
    isRetryableApiError: jest.Mock
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  api.isRetryableApiError.mockReturnValue(false)
  api.uploadCleaningMedia.mockResolvedValue({ url: 'https://cdn.example.com/media.jpg' })
  api.saveRestockProof.mockResolvedValue({ ok: true })
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })
  api.completePropertyFeedbackProject.mockResolvedValue({ ok: true })
  api.createPropertyFeedbackBatch
    .mockResolvedValueOnce([
      { ok: true, response: { id: 'fb-1' } },
      { ok: false, error: 'daily failed' },
      { ok: true, response: { id: 'fb-3' } },
    ])
    .mockResolvedValueOnce([
      { ok: true, response: { id: 'fb-2' } },
    ])

  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-feedback',
    cleaning_task_id: 'cleaning-task-feedback',
    property_id: 'property-1',
    property_code: 'A1201',
    snapshot: {
      ...baseSnapshot('task-feedback'),
      feedback: {
        task_id: 'task-feedback',
        updated_at: '2026-06-23T10:00:00.000Z',
        kind: 'maintenance',
        maintenanceDrafts: [
          { clientId: 'm-1', client_item_id: 'm-1', area: 'kitchen', detail: 'fix tap', media: [], submitAsCompleted: false, completionNote: '', completionAfterPhotos: [] },
        ],
        deepCleaningDrafts: [
          { clientId: 'd-1', client_item_id: 'd-1', area: 'bedroom', detail: 'deep clean carpet', media: [], submitAsCompleted: false, completionNote: '', completionAfterPhotos: [], completionStartedAt: null, completionEndedAt: null },
        ],
        dailyDrafts: [
          { clientId: 'n-1', client_item_id: 'n-1', status: 'need_replace', itemName: 'Soap', qty: '1', note: '', media: [] },
        ],
        photo_meta: {},
      },
    },
  })
  await queueMod.submitInspectionPanelBatch('task-feedback')

  const first = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-1'))

  expect(first).toEqual({ processed: 0, remaining: 1 })
  const failedBatch = await queueMod.getInspectionPanelBatch('task-feedback')
  expect(failedBatch?.status).toBe('partial_failed')
  expect(failedBatch?.steps.create_feedback_batch.status).toBe('failed')
  expect(failedBatch?.steps.create_feedback_batch.output).toMatchObject({
    'm-1': { feedback_id: 'fb-1' },
    'n-1': { feedback_id: 'fb-3' },
  })
  expect(api.createPropertyFeedbackBatch).toHaveBeenNthCalledWith(1, 'token-1', expect.objectContaining({
    submit_id: failedBatch?.submit_id,
    step_key: 'create_feedback_batch',
    items: [
      expect.objectContaining({ client_item_id: 'm-1' }),
      expect.objectContaining({ client_item_id: 'd-1' }),
      expect.objectContaining({ client_item_id: 'n-1' }),
    ],
  }))

  const second = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-1'))

  expect(second).toEqual({ processed: 1, remaining: 0 })
  expect(api.createPropertyFeedbackBatch).toHaveBeenNthCalledWith(2, 'token-1', expect.objectContaining({
    items: [expect.objectContaining({ client_item_id: 'd-1' })],
  }))
  const syncedBatch = await queueMod.getInspectionPanelBatch('task-feedback')
  expect(syncedBatch?.status).toBe('synced')
  expect(syncedBatch?.steps.create_feedback_batch.status).toBe('succeeded')
  expect(syncedBatch?.steps.create_feedback_batch.output).toMatchObject({
    'm-1': { feedback_id: 'fb-1' },
    'd-1': { feedback_id: 'fb-2' },
    'n-1': { feedback_id: 'fb-3' },
  })
})

test('does not re-upload media when restock save retries after upload_media already succeeded', async () => {
  const api = require('./api') as {
    completePropertyFeedbackProject: jest.Mock
    createPropertyFeedbackBatch: jest.Mock
    isRetryableApiError: jest.Mock
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  api.isRetryableApiError.mockReturnValue(false)
  api.uploadCleaningMedia.mockResolvedValue({
    key: 'cleaning/restock-proof.jpg',
    url: 'https://private.r2.cloudflarestorage.com/bucket/cleaning/restock-proof.jpg',
  })
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })
  api.completePropertyFeedbackProject.mockResolvedValue({ ok: true })
  api.createPropertyFeedbackBatch.mockResolvedValue([])
  api.saveRestockProof
    .mockRejectedValueOnce(new Error('restock failed'))
    .mockResolvedValueOnce({ ok: true })
  const thumbnailCache = require('./inspectionThumbnailCache') as {
    createInspectionThumbnail: jest.Mock
    pruneInspectionThumbnailCache: jest.Mock
  }
  thumbnailCache.createInspectionThumbnail.mockResolvedValue('file:///cache/restock-proof-thumb.jpg')
  const localMedia = require('./localMediaDrafts') as {
    deleteDraftMedia: jest.Mock
  }

  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-restock',
    cleaning_task_id: 'cleaning-task-restock',
    property_id: 'property-1',
    property_code: 'A1201',
    snapshot: {
      ...baseSnapshot('task-restock'),
      restock: [
        {
          item_id: 'toilet-paper',
          label: 'Toilet Paper',
          qty: 2,
          status: 'restocked',
          source_photo_url: null,
          proof_media: [
            {
              id: 'proof-1',
              local_uri: 'file:///tmp/proof-1.heic',
              uploaded_url: null,
              name: 'proof-1.heic',
              mime_type: 'image/heic',
              captured_by_user_id: 'cleaner-1', captured_at: '2026-06-23T10:00:00.000Z',
              watermark_text: null,
              note: null,
            },
          ],
          note: '',
          origin: 'task',
        },
      ],
    },
  })
  await queueMod.submitInspectionPanelBatch('task-restock')

  const first = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-2'))

  expect(first).toEqual({ processed: 0, remaining: 1 })
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)
  expect(api.uploadCleaningMedia).toHaveBeenCalledWith(
    'token-2',
    expect.any(Object),
    expect.objectContaining({
      task_id: 'cleaning-task-restock',
      media_id: 'proof-1',
    }),
    { skipAuthInvalidation: true, skipImageCompression: true },
  )
  const failedBatch = await queueMod.getInspectionPanelBatch('task-restock')
  expect(failedBatch?.steps.upload_media.status).toBe('succeeded')
  expect(failedBatch?.snapshot.restock[0]?.proof_media[0]?.uploaded_key).toBe('cleaning/restock-proof.jpg')
  expect(api.saveRestockProof).toHaveBeenNthCalledWith(
    1,
    'token-2',
    'cleaning-task-restock',
    expect.objectContaining({
      items: [
        expect.objectContaining({
          proof_url: 'cleaning/restock-proof.jpg',
        }),
      ],
    }),
    { skipAuthInvalidation: true },
  )
  expect(failedBatch?.steps.save_restock_proof.status).toBe('failed')
  expect(api.saveInspectionPhotos).toHaveBeenCalledTimes(1)
  expect(failedBatch?.steps.save_inspection_photos.status).toBe('succeeded')
  expect(failedBatch?.status).toBe('partial_failed')

  const second = await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-2'))

  expect(second).toEqual({ processed: 1, remaining: 0 })
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(1)
  expect(api.saveRestockProof).toHaveBeenCalledTimes(2)
  const syncedBatch = await queueMod.getInspectionPanelBatch('task-restock')
  expect(syncedBatch?.status).toBe('synced')
  expect(syncedBatch?.steps.save_restock_proof.status).toBe('succeeded')
  expect(syncedBatch?.snapshot.restock[0]?.proof_media[0]).toMatchObject({
    local_uri: null,
    thumbnail_uri: 'file:///cache/restock-proof-thumb.jpg',
    uploaded_key: 'cleaning/restock-proof.jpg',
  })
  expect(localMedia.deleteDraftMedia).not.toHaveBeenCalled()
  expect(thumbnailCache.pruneInspectionThumbnailCache)
    .not.toHaveBeenCalled()
})

test('keeps the original file when thumbnail generation fails after sync', async () => {
  const api = require('./api') as {
    completePropertyFeedbackProject: jest.Mock
    createPropertyFeedbackBatch: jest.Mock
    isRetryableApiError: jest.Mock
    saveInspectionPhotos: jest.Mock
    saveRestockProof: jest.Mock
    uploadCleaningMedia: jest.Mock
  }
  api.isRetryableApiError.mockReturnValue(false)
  api.uploadCleaningMedia.mockResolvedValue({
    key: 'cleaning/living-room.jpg',
    url: 'https://private.r2.cloudflarestorage.com/bucket/cleaning/living-room.jpg',
  })
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })
  api.saveRestockProof.mockResolvedValue({ ok: true })
  api.completePropertyFeedbackProject.mockResolvedValue({ ok: true })
  api.createPropertyFeedbackBatch.mockResolvedValue([])
  const thumbnailCache = require('./inspectionThumbnailCache') as {
    createInspectionThumbnail: jest.Mock
  }
  thumbnailCache.createInspectionThumbnail.mockResolvedValue(null)
  const localMedia = require('./localMediaDrafts') as {
    deleteDraftMedia: jest.Mock
  }
  const queueMod = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')

  await queueMod.saveInspectionPanelDraftBatch({
    task_id: 'task-thumbnail-failed',
    cleaning_task_id: 'cleaning-thumbnail-failed',
    snapshot: {
      ...baseSnapshot('task-thumbnail-failed'),
      room_photos: {
        living: [{
          id: 'living-1',
          local_uri: 'file:///tmp/living-1.jpg',
          uploaded_url: null,
          name: 'living-1.jpg',
          mime_type: 'image/jpeg',
          captured_by_user_id: 'cleaner-1', captured_at: '2026-06-23T10:00:00.000Z',
        }],
        sofa: [],
        bedroom: [],
        kitchen: [],
        bathroom: [],
      },
    },
  })
  await queueMod.submitInspectionPanelBatch('task-thumbnail-failed')
  await queueMod.processInspectionPanelSubmitQueue(fixtureToken('token-3'))

  const syncedBatch = await queueMod.getInspectionPanelBatch('task-thumbnail-failed')
  expect(syncedBatch?.status).toBe('synced')
  expect(syncedBatch?.snapshot.room_photos.living[0]).toMatchObject({
    local_uri: 'file:///tmp/living-1.jpg',
    thumbnail_uri: null,
    uploaded_key: 'cleaning/living-room.jpg',
  })
  expect(localMedia.deleteDraftMedia).not.toHaveBeenCalled()
})


test('deep completed feedback denies before transfer, retains evidence and retries the same canonical report', async () => {
  const api = require('./api')
  api.saveInspectionPhotos.mockResolvedValue({ ok: true })
  api.saveRestockProof.mockResolvedValue({ ok: true })
  api.checkDeepCleaningRecordCompletionAccess.mockRejectedValueOnce(new Error('当前账号不能从检查反馈直接登记深清完工。照片和文字已保留。'))
  api.recordDeepCleaningCompletion.mockRejectedValueOnce(new Error('network unavailable')).mockResolvedValue({ ok: true, id: '11111111-1111-4111-8111-111111111111', workflow_status: 'pending_review' })
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  require('./mediaCaptureIdentity').setMediaCaptureSession('fixture-owner', 'fixture-token')
  const taskId = 'deep-atomic-queue'
  const before = [1, 2, 3].map((i) => `file:///fixture-before-${i}.jpg`)
  const after = [1, 2, 3].map((i) => `file:///fixture-after-${i}.jpg`)
  const remote = (uri: string) => `cleaning/${uri.split('/').pop()}`
  api.uploadCleaningMedia.mockImplementation(async (_token: string, file: { uri: string }) => ({ key: remote(file.uri), url: remote(file.uri) }))
  await queue.saveInspectionPanelDraftBatch({ task_id: taskId, cleaning_task_id: `cleaning-${taskId}`, snapshot: {
    ...baseSnapshot(taskId), deep_completion_source_task_id: 'fixture-cleaning-source', owner_user_id: 'fixture-owner', feedback: { task_id: taskId, updated_at: '', kind: 'deep_cleaning', maintenanceDrafts: [], dailyDrafts: [], photo_meta: Object.fromEntries([...before,...after].map((uri) => [uri,{captured_by_user_id:'fixture-owner'}])), deepCleaningDrafts: [{
      clientId: 'deep-client', client_item_id: 'deep-client', area: 'kitchen', detail: 'fixture deep', media: before, submitAsCompleted: true,
      completionNote: '', completionAfterPhotos: after, completionStartedAt: null, completionEndedAt: null,
      completionAssigneeId: 'actual-cleaner', completionRecordId: '11111111-1111-4111-8111-111111111111',
    }] },
  } })
  await queue.submitInspectionPanelBatch(taskId)
  await queue.processInspectionPanelSubmitQueue('fixture-token', 'fixture-owner')
  expect(api.checkDeepCleaningRecordCompletionAccess).toHaveBeenCalledWith('fixture-token', 'property-1', 'fixture-cleaning-source')
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect(api.saveInspectionPhotos).not.toHaveBeenCalled()
  expect(api.recordDeepCleaningCompletion).not.toHaveBeenCalled()
  expect((await queue.getInspectionPanelBatch(taskId))?.last_error).toContain('照片和文字已保留')
  expect((await queue.getInspectionPanelBatch(taskId))?.snapshot.feedback?.deepCleaningDrafts[0].completionAfterPhotos).toEqual(after)
  await queue.processInspectionPanelSubmitQueue('fixture-token', 'fixture-owner')
  expect(api.createPropertyFeedbackBatch).not.toHaveBeenCalled()
  expect(api.completePropertyFeedbackProject).not.toHaveBeenCalled()
  expect((await queue.getInspectionPanelBatch(taskId))?.snapshot.feedback?.deepCleaningDrafts[0].completionAssigneeId).toBe('actual-cleaner')
  await queue.processInspectionPanelSubmitQueue('fixture-token', 'fixture-owner')
  expect(api.uploadCleaningMedia).toHaveBeenCalledTimes(6)
  expect(api.recordDeepCleaningCompletion).toHaveBeenCalledTimes(2)
  expect(api.recordDeepCleaningCompletion.mock.calls[0][1]).toEqual(api.recordDeepCleaningCompletion.mock.calls[1][1])
  expect(api.recordDeepCleaningCompletion.mock.calls[1][1]).toMatchObject({ assigneeId: 'actual-cleaner', operationId: 'deep-report-11111111-1111-4111-8111-111111111111', sourceTaskId: 'fixture-cleaning-source', beforePhotos: before.map(remote), afterPhotos: after.map(remote) })
  expect((await queue.getInspectionPanelBatch(taskId))?.status).toBe('synced')
})


test('legacy completed deep batch without actual person blocks locally without network or evidence cleanup', async () => {
  const api = require('./api')
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  require('./mediaCaptureIdentity').setMediaCaptureSession('owner-1', 'fixture-token')
  const taskId = 'legacy-deep-missing-person'
  await queue.saveInspectionPanelDraftBatch({ task_id: taskId, cleaning_task_id: `cleaning-${taskId}`, snapshot: { ...baseSnapshot(taskId), feedback: { task_id: taskId, updated_at: '', kind: 'deep_cleaning', maintenanceDrafts: [], dailyDrafts: [], deepCleaningDrafts: [{ clientId: 'legacy', client_item_id: 'legacy', area: 'bathroom', detail: 'legacy fixture', media: ['cleaning/before.jpg'], submitAsCompleted: true, completionAfterPhotos: ['cleaning/after.jpg'], completionNote: '', completionStartedAt: null, completionEndedAt: null }] } } })
  await queue.submitInspectionPanelBatch(taskId)
  await queue.processInspectionPanelSubmitQueue('fixture-token')
  await queue.processInspectionPanelSubmitQueue('fixture-token')
  for (const name of ['createPropertyFeedbackBatch', 'completePropertyFeedbackProject', 'recordDeepCleaningCompletion', 'saveInspectionPhotos', 'saveRestockProof', 'uploadCleaningMedia']) expect(api[name]).not.toHaveBeenCalled()
  const item = await queue.getInspectionPanelBatch(taskId)
  expect(item?.last_error).toContain('已停止自动同步')
  expect(item?.snapshot.feedback?.deepCleaningDrafts[0].completionAfterPhotos).toEqual(['cleaning/after.jpg'])
  expect(require('./localMediaDrafts').deleteDraftMedia).not.toHaveBeenCalled()
})


async function seedDeepRecoveryBatch(queue: typeof import('./inspectionPanelSubmitQueue'), taskId: string, owner?: string, sourceId?: string) {
  require('./mediaCaptureIdentity').setMediaCaptureSession(owner || 'owner-1', 'fixture-token')
  await queue.saveInspectionPanelDraftBatch({ task_id: taskId, cleaning_task_id: `cleaning-${taskId}`, snapshot: { ...baseSnapshot(taskId), owner_user_id: owner, feedback: { task_id: taskId, updated_at: '', kind: 'deep_cleaning', maintenanceDrafts: [], dailyDrafts: [], deepCleaningDrafts: [{ clientId: 'recover-deep', client_item_id: 'recover-deep', area: 'bathroom', detail: 'fixture', media: ['cleaning/before.jpg'], submitAsCompleted: true, completionAfterPhotos: ['cleaning/after.jpg'], completionNote: '', completionStartedAt: null, completionEndedAt: null }] } } })
  await queue.submitInspectionPanelBatch(taskId)
  const item = await queue.getInspectionPanelBatch(taskId)
  if (!item) throw new Error('missing fixture')
  item.status = 'partial_failed'
  for (const key of ['upload_media', 'save_restock_proof', 'save_inspection_photos', 'create_feedback_batch'] as const) item.steps[key].status = 'succeeded'
  item.steps.upload_media.output = { fixture: { remote_key: 'cleaning/already-uploaded.jpg' } }
  item.steps.create_feedback_batch.output = sourceId ? { 'recover-deep': { feedback_id: sourceId } } : {}
  item.steps.complete_feedback_projects.status = 'failed'
  await getAsyncStorage().setItem(require('./mediaCaptureIdentity').mediaCaptureStorageKey('mzstay.inspection_panel_submit_queue.v1'), JSON.stringify([item]))
  return item
}

test('explicit same-owner deep supplement preserves refs, successful steps and stable identity', async () => {
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, 'own-deep-recovery', 'owner-1')
  const after = await queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })
  expect(after?.steps.upload_media).toEqual(before.steps.upload_media)
  expect(after?.steps.create_feedback_batch).toEqual(before.steps.create_feedback_batch)
  expect(after?.snapshot.feedback?.deepCleaningDrafts[0]).toMatchObject({ media: ['cleaning/before.jpg'], completionAfterPhotos: ['cleaning/after.jpg'], completionAssigneeId: 'actual-cleaner', completionOwnerId: 'owner-1', completionRecordId: expect.stringMatching(/^[a-f0-9-]{36}$/) })
  expect(after?.submit_id).toBe(before.submit_id)
  await expect(queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })).rejects.toThrow('已有完整提交身份')
})

test('unknown legacy owner without source mapping never guesses ownership or modifies the batch', async () => {
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, 'unknown-deep-recovery')
  await expect(queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })).rejects.toThrow('无法确认原提交账号')
  expect(await queue.getInspectionPanelBatch(before.task_id)).toMatchObject(before)
  expect(require('./api').recordDeepCleaningCompletion).not.toHaveBeenCalled()
})

test('legacy source with lost completion acknowledgment reconciles only after exact owner/source/photo proof', async () => {
  const api = require('./api')
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, 'legacy-ack-recovery', undefined, 'existing-source-id')
  api.getDeepCleaningRecoveryContext.mockResolvedValue({ record_id: 'existing-source-id', source_task_id: before.task_id, owner_user_id: 'owner-1', workflow_status: 'pending_review', can_resume: false, completion_photo_urls: ['cleaning/after.jpg'] })
  const after = await queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })
  expect(after?.steps.create_feedback_batch).toEqual(before.steps.create_feedback_batch)
  expect(after?.steps.complete_feedback_projects.output).toMatchObject({ 'recover-deep': { completed: true, feedback_id: 'existing-source-id' } })
  await queue.processInspectionPanelSubmitQueue('fixture-token')
  expect(api.recordDeepCleaningCompletion).not.toHaveBeenCalled()
  expect(api.createPropertyFeedbackBatch).not.toHaveBeenCalled()
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
  expect((await queue.getInspectionPanelBatch(before.task_id))?.status).toBe('synced')
})

test.each(['wrong-owner', 'wrong-source', 'wrong-photo'])('mapped legacy recovery rejects %s evidence', async (mismatch) => {
  const api = require('./api')
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, `legacy-${mismatch}`, undefined, 'existing-source-id')
  api.getDeepCleaningRecoveryContext.mockResolvedValue({ record_id: 'existing-source-id', source_task_id: mismatch === 'wrong-source' ? 'other-task' : before.task_id, owner_user_id: mismatch === 'wrong-owner' ? 'other-user' : 'owner-1', workflow_status: 'pending_review', can_resume: false, completion_photo_urls: mismatch === 'wrong-photo' ? ['cleaning/unrelated.jpg'] : ['cleaning/after.jpg'] })
  await expect(queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })).rejects.toThrow()
  expect(await queue.getInspectionPanelBatch(before.task_id)).toMatchObject(before)
})


test('owned deep batch is inert under another signed-in account and resumes under the owner', async () => {
  const api = require('./api')
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, 'account-switch-deep', 'owner-a')
  const restored = await queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-a', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })
  require('./mediaCaptureIdentity').setMediaCaptureSession('owner-b', 'other-token')
  await queue.processInspectionPanelSubmitQueue('other-token', 'owner-b')
  expect(api.recordDeepCleaningCompletion).not.toHaveBeenCalled()
  expect(await queue.getInspectionPanelBatch(before.task_id)).toBeNull()
  require('./mediaCaptureIdentity').setMediaCaptureSession('owner-a', 'owner-token')
  expect(await queue.getInspectionPanelBatch(before.task_id)).toEqual(restored)
  await queue.processInspectionPanelSubmitQueue('owner-token', 'owner-a')
  expect(api.recordDeepCleaningCompletion).toHaveBeenCalledTimes(1)
  expect(api.recordDeepCleaningCompletion.mock.calls[0][0]).toBe('owner-token')
})

test('legacy mapped source resumes same record only after server owner/source proof', async () => {
  const api = require('./api')
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, 'legacy-mapped-resume', undefined, 'existing-source-id')
  api.getDeepCleaningRecoveryContext.mockResolvedValue({ record_id: 'existing-source-id', source_task_id: before.task_id, owner_user_id: 'owner-1', workflow_status: 'pending_assignment', can_resume: true, completion_photo_urls: [] })
  await queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })
  await queue.processInspectionPanelSubmitQueue('fixture-token', 'owner-1')
  expect(api.recordDeepCleaningCompletion).toHaveBeenCalledWith('fixture-token', expect.objectContaining({ recordId: 'existing-source-id', existingRecord: true, assigneeId: 'actual-cleaner' }))
  expect(api.createPropertyFeedbackBatch).not.toHaveBeenCalled()
  expect(api.uploadCleaningMedia).not.toHaveBeenCalled()
})


test('ownerless completed identity cannot auto-submit or infer ownership', async () => {
  const queue = require('./inspectionPanelSubmitQueue') as typeof import('./inspectionPanelSubmitQueue')
  const before = await seedDeepRecoveryBatch(queue, 'ownerless-full-identity')
  const draft = before.snapshot.feedback!.deepCleaningDrafts[0]
  draft.completionAssigneeId = 'actual-cleaner'
  draft.completionRecordId = '11111111-1111-4111-8111-111111111111'
  await getAsyncStorage().setItem(require('./mediaCaptureIdentity').mediaCaptureStorageKey('mzstay.inspection_panel_submit_queue.v1'), JSON.stringify([before]))
  await queue.processInspectionPanelSubmitQueue('fixture-token', 'owner-1')
  expect(require('./api').recordDeepCleaningCompletion).not.toHaveBeenCalled()
  await expect(queue.supplementDeepCleaningBatchExecutor({ token: 'fixture-token', actorId: 'owner-1', taskId: before.task_id, clientItemId: 'recover-deep', assigneeId: 'actual-cleaner' })).rejects.toThrow('无法确认原提交账号')
})
