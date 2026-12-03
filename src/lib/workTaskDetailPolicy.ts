const FOLLOWUP_SOURCES = new Set(['property_deep_cleaning', 'property_maintenance', 'external_maintenance_orders', 'property_daily_necessities'])

export function exactFollowupRouteId(id: string, cached?: { id?: string; source_type?: string; work_record_read_only?: boolean } | null) {
  if (cached?.work_record_read_only) return null
  if (cached && FOLLOWUP_SOURCES.has(String(cached.source_type)) && cached.id) return cached.id
  const canonical = id.replace(/^work_task:/, '')
  return /^[A-Za-z0-9_-]+$/.test(canonical.split(':')[1] || '')
    && canonical.split(':').length === 2
    && FOLLOWUP_SOURCES.has(canonical.split(':')[0]) ? canonical : null
}

export function canKeepTaskListOnFocus(snapshot: {
  ready: boolean
  bucketKey: string | null
  projectionKey: string | null
  lastFullSyncTimestamp: string | null
  dirtyBuckets: Record<string, string>
  sseConnectionState: string
}, bucketKey: string | null, projectionKey: string | null) {
  return !!bucketKey && !!projectionKey && snapshot.ready
    && snapshot.bucketKey === bucketKey && snapshot.projectionKey === projectionKey
    && snapshot.sseConnectionState === 'open'
    && !!snapshot.lastFullSyncTimestamp && !!snapshot.dirtyBuckets && !snapshot.dirtyBuckets[bucketKey]
}
