import { API_BASE_URL } from '../config/env'
import { beginAppRestartUnsafeOperation } from './appRestartSafety'

type FieldMaintenanceCompletion = {
  propertyId: string
  sourceTaskId: string
  operationId: string
  existingRecordId?: string | null
  area?: string
  detail?: string
  beforePhotos?: string[]
  afterPhotos: string[]
  note?: string | null
}
export type ExistingFieldMaintenance = { id: string; area: string; detail: string }
type Receipt = { ok: true; id: string; workflow_status: 'pending_review' }
const unavailable = '暂时不能核实维修登记权限或保存结果，文字和照片已保留，请稍后重试。'

const responseText: Record<string, string> = {
  maintenance_self_report_invalid: '维修登记信息不完整，检查后重试。',
  maintenance_self_report_source_forbidden: '当前账号没有这张任务的维修登记权限，文字和照片已保留。',
  maintenance_self_report_record_forbidden: '这张工单不能由你登记完工，原工单未改动。',
  maintenance_self_report_existing_record_required: '这项维修已有工单，请返回原工单登记，不要重复新增。',
  maintenance_self_report_photo_scope: '部分照片不属于当前账号或当前任务，资料已保留，请核对后重试。',
  maintenance_self_report_conflict: '提交编号与上一次提交不一致，资料已保留，请核对原记录后再试。',
}

class FieldMaintenanceRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message) }
}

async function request(token: string, path: string, body?: unknown) {
  const base = String(API_BASE_URL || '').trim().replace(/\/+$/g, '')
  const withoutAuth = base.replace(/\/auth\/?$/g, '')
  const bases = [...new Set([base, withoutAuth, withoutAuth.replace(/\/api\/?$/g, '')])].filter(Boolean)
  const finish = body === undefined ? null : beginAppRestartUnsafeOperation('api:POST', {
    kind: 'submitting', message: '维修完工记录正在提交，请等待完成',
  })
  try {
    for (const current of bases) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), body === undefined ? 15000 : 30000)
      try {
        const response = await fetch(`${current}/${path}`, {
          method: body === undefined ? 'GET' : 'POST',
          signal: controller.signal,
          cache: 'no-store',
          headers: {
            Authorization: `Bearer ${token}`,
            'Cache-Control': 'no-cache',
            ...(body === undefined ? {} : {'Content-Type': 'application/json'}),
          },
          ...(body === undefined ? {} : {body: JSON.stringify(body)}),
        })
        if (response.status === 404) continue
        const result = await response.json().catch(() => null)
        if (!response.ok) {
          const code = typeof result?.code === 'string' ? result.code : undefined
          throw new FieldMaintenanceRequestError(
            response.status === 401 ? '当前登录已失效，资料已保留，请使用原账号重新登录。' : responseText[code || ''] || unavailable,
            response.status,
            code,
          )
        }
        return result
      } catch (error) {
        if (error instanceof FieldMaintenanceRequestError) throw error
        throw new FieldMaintenanceRequestError(unavailable, 0)
      } finally { clearTimeout(timeout) }
    }
    throw new FieldMaintenanceRequestError(unavailable, 404)
  } finally { finish?.() }
}

export async function getFieldMaintenanceAccess(token: string, propertyId: string, sourceTaskId: string, existingRecordId?: string | null) {
  if (!propertyId || !sourceTaskId) throw new FieldMaintenanceRequestError('无法确认维修对应的任务，资料已保留。', 400)
  const ids = `property_id=${encodeURIComponent(propertyId)}&source_task_id=${encodeURIComponent(sourceTaskId)}`
  const existingQuery = existingRecordId ? `&existing_record_id=${encodeURIComponent(existingRecordId)}` : ''
  const result = await request(token, `maintenance/workflow/internal/self-record-access?${ids}${existingQuery}`)
  if (result?.can_record_completion !== true) throw new FieldMaintenanceRequestError(unavailable, 0)
  const existing: ExistingFieldMaintenance[] = Array.isArray(result.existing)
    ? result.existing.slice(0,30).flatMap((row: any) => typeof row?.id === 'string' && row.id
      ? [{id:row.id,area:String(row.area || ''),detail:String(row.detail || '')}] : [])
    : []
  return { can_record_completion: true as const, existing }
}

export async function recordFieldMaintenanceCompletion(token: string, params: FieldMaintenanceCompletion): Promise<Receipt> {
  const result = await request(token, 'maintenance/workflow/internal/self-record', {
    property_id: params.propertyId,
    source_task_id: params.sourceTaskId,
    operation_id: params.operationId,
    ...(params.existingRecordId ? { existing_record_id: params.existingRecordId } : {}),
    ...(params.area !== undefined ? { area: params.area } : {}),
    ...(params.detail !== undefined ? { detail: params.detail } : {}),
    before_photo_urls: params.beforePhotos || [],
    completion_photo_urls: params.afterPhotos,
    completion_note: params.note || null,
  })
  if (result?.ok !== true || typeof result.id !== 'string' || !result.id || result.workflow_status !== 'pending_review') {
    throw new FieldMaintenanceRequestError(unavailable, 0)
  }
  return {ok:true,id:result.id,workflow_status:'pending_review'}
}
