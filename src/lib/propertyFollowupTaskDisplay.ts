const DAILY_NECESSITIES_GENERIC_TITLES = new Set(['日用品更换', '补日用品', '日用品补充'])

function text(value: any) {
  return String(value ?? '').trim()
}

export function isPropertyFollowupTask(task: any) {
  const sourceType = text(task?.source_type)
  return sourceType === 'property_maintenance'
    || sourceType === 'property_deep_cleaning'
    || sourceType === 'property_daily_necessities'
}

const FOLLOWUP_AREAS = /^(厨房|洗手间|卫生间|浴室|阳台|露台|客厅|餐厅|玄关|走廊|洗衣房|卧室[1-9]?|主卧|次卧|车库|前门|储藏室|书房|花园|厨房水槽|kitchen|bathroom|balcony|living room|dining room|hallway|laundry|bedroom(?: [1-9])?|entry|garage|patio|study|garden)$/i

export function propertyRepairOrDeepCleaningIssue(task: any, summary: unknown) {
  const source = text(task?.source_type)
  if (source !== 'property_maintenance' && source !== 'property_deep_cleaning') return null
  // Only absence means an older API. An explicit null is a backend decision to
  // withhold the projection and must never reveal the raw legacy summary.
  const projected = task?.followup_issue !== undefined
  const legacy = projected ? '' : text(summary)
  const area = projected ? text(task.followup_issue?.area) : (FOLLOWUP_AREAS.test(legacy) ? legacy : '')
  const rawDescription = projected ? text(task.followup_issue?.description) : legacy
  const description = rawDescription && !FOLLOWUP_AREAS.test(rawDescription) && rawDescription !== area
    && (projected || !/^(?:\{|\[)/.test(rawDescription)) ? rawDescription : ''
  return {
    area,
    description,
    title: description.split(/\r?\n/)[0].trim(),
  }
}

function dailyNecessityItemName(task: any) {
  const rawTitle = text(task?.title)
  const propertyCode = text(task?.property?.code)
  if (!rawTitle || rawTitle === propertyCode || DAILY_NECESSITIES_GENERIC_TITLES.has(rawTitle)) return ''
  return rawTitle
}

export function propertyFollowupTaskTitle(task: any) {
  const sourceType = text(task?.source_type)
  if (sourceType === 'property_daily_necessities') {
    const itemName = dailyNecessityItemName(task)
    return itemName ? `补日用品：${itemName}` : '补日用品'
  }
  return ''
}

export function propertyFollowupTaskDetail(task: any, summary: any) {
  const issue = propertyRepairOrDeepCleaningIssue(task, summary)
  if (issue) return issue.description || '未填写具体事项'
  if (text(task?.source_type) !== 'property_daily_necessities') return text(summary)
  const title = propertyFollowupTaskTitle(task)
  const detail = text(summary)
  return [title, detail].filter(Boolean).join('，')
}
