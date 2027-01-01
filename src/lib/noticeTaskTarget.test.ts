import { pickTaskRouteIdFromNoticeData } from './noticeTaskTarget'

const update = { kind: 'cleaning_task_manager_fields_updated', entity: 'cleaning_task', entityId: 'checkout' }

test('MZ-130 chooses explicit arrival even if checkout is first in the related list', () => {
  expect(pickTaskRouteIdFromNoticeData({
    ...update, changed_task_id: 'arrival', changed_order_id: 'incoming', task_ids: ['checkout', 'arrival'],
  })).toBe('arrival')
})

test('MZ-130 resolves a single legacy changed task, but does not guess between two', () => {
  expect(pickTaskRouteIdFromNoticeData({ ...update, task_ids: ['arrival'] })).toBe('arrival')
  expect(pickTaskRouteIdFromNoticeData({ ...update, task_ids: ['checkout', 'arrival'] })).toBe('')
  expect(pickTaskRouteIdFromNoticeData({ ...update, task_id: 'arrival' })).toBe('')
})

test('normal checkout and work-task navigation remain unchanged', () => {
  expect(pickTaskRouteIdFromNoticeData({ ...update, kind: 'guest_checked_out', task_ids: ['checkout'] })).toBe('checkout')
  expect(pickTaskRouteIdFromNoticeData({ entity: 'work_task', entityId: 'repair' })).toBe('repair')
})
