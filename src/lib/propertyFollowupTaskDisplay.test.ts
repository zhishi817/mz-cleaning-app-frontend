import {
  isPropertyFollowupTask,
  propertyFollowupTaskDetail,
  propertyFollowupTaskTitle,
  propertyRepairOrDeepCleaningIssue,
} from './propertyFollowupTaskDisplay'

test('daily necessity task exposes item name and keeps quantity', () => {
  const task = {
    source_type: 'property_daily_necessities',
    title: '毛巾',
    summary: '数量 2',
    property: { code: 'A101' },
  }
  expect(isPropertyFollowupTask(task)).toBe(true)
  expect(propertyFollowupTaskTitle(task)).toBe('补日用品：毛巾')
  expect(propertyFollowupTaskDetail(task, task.summary)).toBe('补日用品：毛巾，数量 2')
})

test('generic daily necessity title remains readable', () => {
  const task = {
    source_type: 'property_daily_necessities',
    title: '日用品更换',
    summary: '数量 1',
    property: { code: 'A101' },
  }
  expect(propertyFollowupTaskTitle(task)).toBe('补日用品')
  expect(propertyFollowupTaskDetail(task, task.summary)).toBe('补日用品，数量 1')
})

test('maintenance and deep-cleaning tasks retain their existing detail', () => {
  expect(propertyFollowupTaskDetail({ source_type: 'property_maintenance' }, '更换水龙头')).toBe('更换水龙头')
  expect(propertyFollowupTaskDetail({ source_type: 'property_deep_cleaning' }, '蒸汽清洁床垫')).toBe('蒸汽清洁床垫')
})


test('deep-cleaning card uses original work and separates the area', () => {
  const task = { source_type: 'property_deep_cleaning', followup_issue: { area: '厨房', description: '烤箱需要清洁\n清理烤网' } }
  expect(propertyRepairOrDeepCleaningIssue(task, '厨房')).toEqual({
    area: '厨房', title: '烤箱需要清洁', description: '烤箱需要清洁\n清理烤网',
  })
  expect(propertyFollowupTaskDetail(task, '厨房')).toBe('烤箱需要清洁\n清理烤网')
})

test('area-only legacy records and malformed structured text are not described as the work', () => {
  const task = { source_type: 'property_deep_cleaning' }
  expect(propertyRepairOrDeepCleaningIssue(task, '厨房')).toEqual({ area: '厨房', title: '', description: '' })
  expect(propertyFollowupTaskDetail(task, '厨房')).toBe('未填写具体事项')
  expect(propertyFollowupTaskDetail(task, '[{"area":"厨房"}]')).toBe('未填写具体事项')
  expect(propertyFollowupTaskDetail({ ...task, followup_issue: { area: '厨房', description: null } }, '旧摘要')).toBe('未填写具体事项')
})


test('screened plain-text labels from the server are not mistaken for a JSON wrapper', () => {
  const t = { source_type: 'property_maintenance', followup_issue: { area: '厨房', description: '[维修] 烤箱门松动' } }
  expect(propertyRepairOrDeepCleaningIssue(t, '厨房')?.title).toBe('[维修] 烤箱门松动')
})

test('explicitly denied projections cannot fall back to private legacy text or area', () => {
  const base = { source_type: 'property_maintenance' }
  const denied = { ...base, followup_issue: null }
  expect(propertyRepairOrDeepCleaningIssue(denied, '合成私密摘要')).toEqual({ area: '', description: '', title: '' })
  expect(propertyRepairOrDeepCleaningIssue(denied, '厨房')).toEqual({ area: '', description: '', title: '' })
  expect(propertyRepairOrDeepCleaningIssue({ ...base, followup_issue: { area: null, description: null } }, '厨房')?.area).toBe('')
  expect(propertyFollowupTaskDetail(base, '更换水龙头')).toBe('更换水龙头')
  expect(propertyFollowupTaskDetail(denied, '合成私密摘要')).toBe('未填写具体事项')
})
