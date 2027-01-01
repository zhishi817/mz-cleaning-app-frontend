const text = (value: unknown) => String(value ?? '').trim()

export function isManagerFieldNotice(data: any) {
  return text(data?.kind) === 'cleaning_task_manager_fields_updated'
}

/** A manager-field event may refer to two bookings in one turnover. Do not guess a side. */
export function pickTaskRouteIdFromNoticeData(data: any): string {
  const ids = Array.from(new Set<string>((Array.isArray(data?.task_ids) ? data.task_ids : []).map(text).filter(Boolean)))
  const direct = text(data?.task_id)
  const entity = text(data?.entity)
  const entityId = entity === 'cleaning_task' || entity === 'work_task'
    ? text(data?.entityId || data?.entity_id) : ''
  if (!isManagerFieldNotice(data)) return ids[0] || direct || entityId
  const changed = text(data?.changed_task_id)
  if (changed) return changed
  if (ids.length === 1) return ids[0]
  if (ids.length > 1 || (direct && entityId && direct !== entityId)) return ''
  return direct || entityId
}
