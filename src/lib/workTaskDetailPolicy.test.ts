import { canKeepTaskListOnFocus, exactFollowupRouteId } from './workTaskDetailPolicy'

test.each(['property_deep_cleaning', 'property_maintenance', 'external_maintenance_orders', 'property_daily_necessities'])(
  '%s uses the canonical ID for both copied and cold notice links',
  (source) => {
    expect(exactFollowupRouteId('old-id', { source_type: source, id: `${source}:A-1` })).toBe(`${source}:A-1`)
    expect(exactFollowupRouteId(`work_task:${source}:A-1`)).toBe(`${source}:A-1`)
  },
)

test('does not convert historical or cleaning routes into current follow-up tasks', () => {
  expect(exactFollowupRouteId('property_maintenance:A-1', {
    id: 'property_maintenance:A-1', source_type: 'property_maintenance', work_record_read_only: true,
  })).toBeNull()
  expect(exactFollowupRouteId('cleaning_tasks:Q1')).toBeNull()
  expect(exactFollowupRouteId('property_deep_cleaning:A-1:historical')).toBeNull()
})

test('reuses only an already synced, clean and realtime-connected list in the current scope', () => {
  const ready = {
    ready: true, bucketKey: 'mine:today', projectionKey: 'mine:role', lastFullSyncTimestamp: '2026-11-30',
    dirtyBuckets: {}, sseConnectionState: 'open',
  }
  const keeps = (snapshot: typeof ready) => canKeepTaskListOnFocus(snapshot, 'mine:today', 'mine:role')
  expect(keeps(ready)).toBe(true)
  expect(keeps({ ...ready, dirtyBuckets: { 'mine:today': 'refresh required' } })).toBe(false)
  expect(keeps({ ...ready, ready: false })).toBe(false)
  expect(keeps({ ...ready, sseConnectionState: 'error' })).toBe(false)
  expect(keeps({ ...ready, projectionKey: 'all:previous-role' })).toBe(false)
  expect(keeps({ ...ready, bucketKey: 'mine:yesterday' })).toBe(false)
})
