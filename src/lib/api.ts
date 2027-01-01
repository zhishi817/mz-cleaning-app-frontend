import { API_BASE_URL } from '../config/env'
import { notifyAuthInvalidated } from './authEvents'
import { Directory, File, Paths } from 'expo-file-system'
import { recordTaskLoadStage } from './taskLoadDiagnostics'
import { beginAppRestartUnsafeOperation } from './appRestartSafety'
import type { ManagerTaskSaveReceipt } from './managerTaskSaveReceipt'

type Json = any
type AuthenticatedRequestOptions = {
  skipAuthInvalidation?: boolean
  skipImageCompression?: boolean
  fieldSelfWork?: boolean
}

function authenticatedHeaders(
  token: string,
  options?: AuthenticatedRequestOptions,
  extras?: Record<string, string>,
) {
  return {
    Authorization: `Bearer ${token}`,
    ...(options?.skipAuthInvalidation ? { 'X-Skip-Auth-Invalidation': '1' } : {}),
    ...(extras || {}),
  }
}

export class ApiError extends Error {
  status: number
  code?: string
  retryable: boolean

  constructor(message: string, status = 0, code?: string, retryable = false) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryable = retryable
  }
}

function normalizeBase(base: string) {
  return String(base || '').trim().replace(/\/+$/g, '')
}

function uniq(items: string[]) {
  return Array.from(new Set(items)).filter(Boolean)
}

function buildUrlCandidates(path: string) {
  const base = normalizeBase(API_BASE_URL)
  if (!base) return []
  const raw = base
  const stripAuth = raw.replace(/\/auth\/?$/g, '')
  const stripApi = stripAuth.replace(/\/api\/?$/g, '')
  const p = String(path || '').replace(/^\/+/g, '')
  const candidates = [
    `${raw}/${p}`,
    `${stripAuth}/${p}`,
    `${stripApi}/${p}`,
  ].map(u => u.replace(/([^:]\/)\/+/g, '$1'))
  return uniq(candidates)
}

function buildAuthUrlCandidates(endpoint: 'login' | 'me' | 'forgot') {
  const base = normalizeBase(API_BASE_URL)
  if (!base) return []
  const raw = base
  const stripAuth = raw.replace(/\/auth\/?$/g, '')
  const stripApi = stripAuth.replace(/\/api\/?$/g, '')
  const paths =
    endpoint === 'login'
      ? ['auth/login', 'login']
      : endpoint === 'forgot'
        ? ['auth/forgot', 'forgot']
        : ['auth/me', 'me']
  const candidates = [
    ...paths.map(p => `${raw}/${p}`),
    ...paths.map(p => `${stripAuth}/${p}`),
    ...paths.map(p => `${stripApi}/${p}`),
  ].map(u => u.replace(/([^:]\/)\/+/g, '$1'))
  return uniq(candidates)
}

async function trackedFetch(input: string, init: RequestInit = {}) {
  const method = String(init.method || 'GET').trim().toUpperCase()
  const mutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
  const uploading = mutation && typeof FormData !== 'undefined' && init.body instanceof FormData
  const finish = mutation
    ? beginAppRestartUnsafeOperation(`api:${method}`, {
        kind: uploading ? 'uploading' : 'submitting',
        message: uploading ? '照片或文件正在上传' : '数据正在提交，请等待完成',
      })
    : null
  try {
    return await fetch(input, init)
  } finally {
    finish?.()
  }
}

async function fetchWithTimeout(input: string, init: RequestInit, timeoutMs: number, exactRequestUrl = false) {
  const controller = new AbortController()
  const timer = setTimeout(() => {
    try {
      controller.abort()
    } catch {}
  }, timeoutMs)
  const headers = new Headers(init?.headers || {})
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-cache')
  if (!headers.has('Pragma')) headers.set('Pragma', 'no-cache')
  try {
    // RN's whatwg-fetch rewrites GET URLs by adding a cache-buster for cache:'no-store'.
    // Exact-path private media still requests no-store via headers, without rewriting the URL.
    const res = await trackedFetch(input, { ...init, headers, ...(exactRequestUrl ? {} : { cache: 'no-store' as const }), signal: controller.signal })
    const authHeader = headers.get('Authorization')
    const skipAuthInvalidation = String(headers.get('X-Skip-Auth-Invalidation') || '').trim() === '1'
    if (res.status === 401 && authHeader && !skipAuthInvalidation) notifyAuthInvalidated('session_expired')
    return res
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new ApiError('网络超时，请检查网络后重试', 0, 'TIMEOUT', true)
    if (e instanceof ApiError) throw e
    const msg = String(e?.message || '网络异常，请稍后重试')
    throw new ApiError(msg, 0, 'NETWORK_ERROR', true)
  } finally {
    try {
      clearTimeout(timer)
    } catch {}
  }
}

async function fetchTextWithTimeout(input: string, init: RequestInit, timeoutMs: number) {
  const controller = new AbortController()
  const headers = new Headers(init?.headers || {})
  if (!headers.has('Cache-Control')) headers.set('Cache-Control', 'no-cache')
  if (!headers.has('Pragma')) headers.set('Pragma', 'no-cache')
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      (async () => {
        const response = await trackedFetch(input, { ...init, headers, cache: 'no-store', signal: controller.signal })
        const authHeader = headers.get('Authorization')
        const skipAuthInvalidation = String(headers.get('X-Skip-Auth-Invalidation') || '').trim() === '1'
        if (response.status === 401 && authHeader && !skipAuthInvalidation) notifyAuthInvalidated('session_expired')
        return { response, text: await response.text() }
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try {
            controller.abort()
          } catch {}
          reject(new ApiError('网络超时，请检查网络后重试', 0, 'TIMEOUT', true))
        }, timeoutMs)
      }),
    ])
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new ApiError('网络超时，请检查网络后重试', 0, 'TIMEOUT', true)
    if (e instanceof ApiError) throw e
    const msg = String(e?.message || '网络异常，请稍后重试')
    throw new ApiError(msg, 0, 'NETWORK_ERROR', true)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function responseWithCapturedText(response: Response, text: string): Response {
  const captured: any = {
    ok: response.ok,
    status: response.status,
    headers: response.headers,
    url: response.url,
    text: async () => text,
    json: async () => JSON.parse(text),
  }
  captured.clone = () => responseWithCapturedText(response, text)
  return captured as Response
}

function toApiError(res: Response, message: string, errorCode?: string) {
  const status = Number(res.status || 0)
  if (status === 401) return new ApiError(message || '登录已失效，请重新登录', status, 'UNAUTHORIZED', false)
  if (status === 403) return new ApiError(message || '权限不足', status, 'FORBIDDEN', false)
  if (status === 409) return new ApiError(message || '提交内容已冲突，请重新提交', status, errorCode || 'IDEMPOTENCY_CONFLICT', false)
  if (status >= 500) return new ApiError(message || '服务器错误，请稍后重试', status, 'SERVER_ERROR', true)
  return new ApiError(message || `请求失败 (${status})`, status, errorCode, false)
}

async function responseErrorCode(res: Response) {
  try {
    const json = await res.clone().json() as any
    return String(json?.code || '').trim() || undefined
  } catch {
    return undefined
  }
}

async function toApiErrorFromResponse(res: Response) {
  const code = await responseErrorCode(res)
  const message = await parseErrorMessage(res)
  return toApiError(res, message, code)
}

export function isRetryableApiError(error: unknown) {
  return error instanceof ApiError ? error.retryable : false
}

export function isTerminalAuthApiError(error: unknown) {
  return error instanceof ApiError && (error.status === 401 || error.status === 403)
}

async function parseErrorMessage(res: Response) {
  try {
    const txt = await res.text()
    const rawTxt = String(txt || '')
    const cannot = rawTxt.match(/Cannot\s+(GET|POST|PUT|PATCH|DELETE)\s+([^\s<]+)/i)
    if (cannot) {
      const method = String(cannot[1] || '').toUpperCase()
      const path = String(cannot[2] || '')
      return `后端未部署该接口：${method} ${path}`
    }
    try {
      const json = JSON.parse(txt) as any
      const errorCode = String(json?.code || '').trim()
      if (errorCode === 'CLEANING_SUBMISSION_REQUIRED' || String(json?.message || '').trim() === 'cleaning_submission_required') {
        return '请先等待清洁提交补品记录和房源照片，再提交检查。'
      }
      if (errorCode === 'IMAGE_FORMAT_UNSUPPORTED' || String(json?.message || '').trim() === 'image_format_unsupported') {
        return '照片格式无法处理，请重新拍摄或选择 JPG/PNG 图片。'
      }
      if (errorCode === 'settlement_preview_changed') {
        return '本周工作量或预计金额已更新，请重新核对明细后再提交。'
      }
      const msg = json?.message
      if (typeof msg === 'string' && msg.trim()) {
        const raw = msg.trim()
        const m = raw.toLowerCase()
        if (res.status === 401) {
          if (m.includes('password') || m.includes('credential') || m.includes('invalid') || m.includes('login')) return '账号或密码错误'
          if (m.includes('expired') || m.includes('token')) return '登录已过期，请重新登录'
          if (m.includes('revoke') || m.includes('revoked')) return '登录已失效，请重新登录'
          return '登录已失效，请重新登录'
        }
        if (res.status === 403) return '权限不足'
        const existingId = String(json?.existing_id || '').trim()
        const errs = Array.isArray(json?.errors) ? json.errors.map((x: any) => String(x || '').trim()).filter(Boolean) : []
        const merged0 = errs.length ? `${raw}: ${errs.join(' | ')}` : raw
        const merged = msg.trim() === 'duplicate' && existingId ? `${merged0}:${existingId}` : merged0
        return merged.slice(0, 240)
      }
      const firstFromZod = (node: any): string | null => {
        if (!node) return null
        if (typeof node === 'string') return node.trim() || null
        if (Array.isArray(node)) {
          for (const it of node) {
            const got = firstFromZod(it)
            if (got) return got
          }
          return null
        }
        if (typeof node === 'object') {
          const errs = (node as any)._errors
          if (Array.isArray(errs) && errs.length) {
            const s = String(errs[0] || '').trim()
            if (s) return s
          }
          for (const k of Object.keys(node)) {
            if (k === '_errors') continue
            const got = firstFromZod((node as any)[k])
            if (got) return got
          }
          return null
        }
        return null
      }
      const zodMsg = firstFromZod(json)
      if (zodMsg) return `参数错误：${zodMsg}`.slice(0, 240)
    } catch {
      const t = String(txt || '').trim()
      const lower = t.toLowerCase()
      if (res.status === 401) {
        if (lower.includes('password') || lower.includes('credential') || lower.includes('invalid') || lower.includes('login')) return '账号或密码错误'
        if (lower.includes('expired') || lower.includes('token')) return '登录已过期，请重新登录'
        if (lower.includes('revoke') || lower.includes('revoked')) return '登录已失效，请重新登录'
        return '登录已失效，请重新登录'
      }
      if (res.status === 403) return '权限不足'
      if (res.status >= 500) return '服务器错误，请稍后重试'
      if (t) return t.slice(0, 180)
    }
  } catch {}
  return `请求失败 (${res.status})`
}

async function parseJsonOrThrow(res: Response) {
  const txt = await res.text()
  return parseJsonTextOrThrow(res.status, txt)
}

function parseJsonTextOrThrow(status: number, txt: string) {
  try {
    return JSON.parse(txt)
  } catch {
    const t = String(txt || '').trim()
    throw new Error(`后端返回非 JSON（${status}）：${t ? t.slice(0, 180) : 'empty body'}`)
  }
}

function taskListTimeoutError() {
  return new ApiError('网络超时，请检查网络后重试', 0, 'TIMEOUT', true)
}

async function readTaskListBodyBeforeDeadline(res: Response, deadline: number) {
  const remaining = Math.max(0, deadline - Date.now())
  if (remaining <= 0) throw taskListTimeoutError()
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      res.text(),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => reject(taskListTimeoutError()), remaining)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function decodeJwtPayload(token: string): any | null {
  try {
    const parts = String(token || '').split('.')
    if (parts.length < 2) return null
    const p = parts[1] || ''
    const b64 = p.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(p.length / 4) * 4, '=')
    const atobFn = (globalThis as any)?.atob
    const txt =
      typeof atobFn === 'function'
        ? atobFn(b64)
        : (globalThis as any)?.Buffer
          ? String((globalThis as any).Buffer.from(b64, 'base64').toString('utf8') || '')
          : ''
    if (!txt) return null
    return JSON.parse(txt)
  } catch {
    return null
  }
}

export async function loginApi(params: { username: string; password: string }) {
  const urls = buildAuthUrlCandidates('login')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }

  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  const data = (await parseJsonOrThrow(res)) as Json
  const token = String(data?.token || '')
  if (!token) throw new Error('登录成功但未返回 token')
  return { token }
}

export async function meApi(token: string) {
  const urls = buildAuthUrlCandidates('me')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      30000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as Json
  const username = String(data?.username || '')
  const role = String(data?.role || '')
  const roles = Array.isArray(data?.roles) ? data.roles.map((v: any) => String(v || '')).filter(Boolean) : (Array.isArray(decodeJwtPayload(token)?.roles) ? decodeJwtPayload(token)?.roles : undefined)
  const permissions = Array.isArray(data?.permissions) ? data.permissions.map((v: any) => String(v || '')).filter(Boolean) : undefined
  const payload = decodeJwtPayload(token)
  const id = String(data?.id || payload?.sub || payload?.user_id || payload?.uid || '') || (username ? `legacy:${username}` : '')
  if (!id || !username || !role) throw new Error('用户信息返回不完整')
  return { id, username, role, roles, permissions }
}

export async function forgotPasswordApi(params: { email: string }) {
  const urls = buildAuthUrlCandidates('forgot')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return { ok: true }
}

export type CleaningAppProperty = {
  id: string
  code: string
  address: string
  unit_type: string
  region?: string | null
  access_guide_link?: string | null
}

export type MzappExpenseScope = 'company' | 'property'

export type MzappExpenseCategoryOption = {
  value: string
  label: string
}

export type MzappExpensePropertyOption = {
  id: string
  code: string
  address?: string | null
  region?: string | null
}

export type MzappExpenseBootstrap = {
  permissions: string[]
  scopes: MzappExpenseScope[]
  categories: Record<MzappExpenseScope, MzappExpenseCategoryOption[]>
  properties: MzappExpensePropertyOption[]
}

export type MzappExpenseReceipt = {
  id: string
  url: string
  file_name?: string | null
  mime_type?: string | null
  file_size?: number | null
  created_at?: string | null
}

export type MzappExpenseListItem = {
  id: string
  scope: MzappExpenseScope
  property_id?: string | null
  property_code?: string | null
  property_address?: string | null
  property_region?: string | null
  occurred_at: string
  amount: number
  currency?: string | null
  category?: string | null
  category_detail?: string | null
  expense_name?: string | null
  note?: string | null
  invoice_url?: string | null
  created_at?: string | null
  created_by?: string | null
}

export type MzappExpenseDetail = MzappExpenseListItem & {
  due_date?: string | null
  paid_date?: string | null
  month_key?: string | null
  receipts: MzappExpenseReceipt[]
}

export type MzappExpenseOcrResult = {
  expense_name?: string | null
  amount?: number | null
  occurred_at?: string | null
}

export type MzappExpenseOcrResponse = {
  available?: boolean
  reason?: string
  suggestion: MzappExpenseOcrResult
}

export type MzappExpenseCreatePayload = {
  scope: MzappExpenseScope
  property_id?: string
  occurred_at: string
  amount: number
  category: string
  category_detail?: string
  expense_name?: string
  note?: string
  receipt_urls?: string[]
}

export type MzappExpenseUpdatePayload = Partial<Omit<MzappExpenseCreatePayload, 'scope'>> & {
  receipt_urls?: string[]
}

export type MzappExpenseReceiptImage = {
  id: string
  receipt_id?: string
  url: string
  sort_index?: number | null
  created_at?: string | null
  created_by?: string | null
}

export type MzappExpenseReceiptItem = {
  id?: string
  line_no?: number | null
  scope: MzappExpenseScope
  property_id?: string | null
  property_code?: string | null
  property_address?: string | null
  property_region?: string | null
  expense_name: string
  amount: number
  category: string
  category_detail?: string | null
  note?: string | null
  company_expense_id?: string | null
  property_expense_id?: string | null
}

export type MzappExpenseReceiptRecord = {
  id: string
  receipt_date: string
  receipt_total_amount: number
  currency?: string | null
  note?: string | null
  created_at?: string | null
  created_by?: string | null
  first_image_id?: string | null
  first_image_url?: string | null
  item_count: number
  scope_summary: string
}

export type MzappExpenseReceiptDetail = MzappExpenseReceiptRecord & {
  updated_at?: string | null
  generated_from?: string | null
  deleted_at?: string | null
  deleted_by?: string | null
  delete_source?: string | null
  images: MzappExpenseReceiptImage[]
  items: MzappExpenseReceiptItem[]
}

export type MzappExpenseReceiptCreatePayload = {
  receipt_date: string
  receipt_total_amount: number
  note?: string
  receipt_urls: string[]
  items: Array<{
    id?: string
    scope: MzappExpenseScope
    property_id?: string
    expense_name: string
    amount: number
    category: string
    category_detail?: string
    note?: string
  }>
}

export type MzappExpenseReceiptUpdatePayload = MzappExpenseReceiptCreatePayload

export type CleaningAppTask = {
  id: string
  task_id: string
  date: string
  task_date: string
  task_type?: string | null
  status: string
  assignee_id: string | null
  cleaner_id?: string | null
  inspector_id: string | null
  inspection_mode?: 'pending_decision' | 'same_day' | 'deferred' | 'self_complete' | 'checked_done' | null
  inspection_due_date?: string | null
  cleaner_name?: string | null
  inspector_name?: string | null
  checkout_time: string | null
  checkin_time: string | null
  old_code: string | null
  new_code: string | null
  access_code: string | null
  property: CleaningAppProperty | null
}

export async function listCleaningAppTasks(
  token: string,
  params: { date_from: string; date_to: string; status?: string; assignee_id?: string | null },
) {
  const urls = buildUrlCandidates('cleaning-app/tasks')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  const qs = new URLSearchParams()
  qs.set('date_from', params.date_from)
  qs.set('date_to', params.date_to)
  if (params.status) qs.set('status', params.status)
  if (params.assignee_id) qs.set('assignee_id', params.assignee_id)
  const fullUrls = urls.map(u => `${u}?${qs.toString()}`)

  let lastRes: Response | null = null
  for (const url of fullUrls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  if (!Array.isArray(data)) throw new Error('任务列表返回格式不正确')
  return data as CleaningAppTask[]
}

export type WorkTaskProperty = {
  id: string
  code: string
  address: string
  unit_type: string
  region?: string | null
  access_guide_link?: string | null
  wifi_ssid?: string | null
  wifi_password?: string | null
  router_location?: string | null
}

export type GuestLuggageAcknowledgement = {
  user_id: string
  user_name: string
  acknowledged: boolean
  acknowledged_at?: string | null
}

export type GuestLuggageNotice = {
  id: string
  property_id: string
  task_date: string
  note?: string | null
  photo_urls: string[]
  version: number
  created_by?: string | null
  updated_by?: string | null
  created_at?: string | null
  updated_at?: string | null
  current_user_acknowledged: boolean
  acknowledgements: {
    cleaners: GuestLuggageAcknowledgement[]
    inspectors: GuestLuggageAcknowledgement[]
  }
}

export type WorkTaskActionId =
  | 'upload_key_photo'
  | 'fill_supplies'
  | 'submit_inspection'
  | 'upload_access_video'
  | 'complete_cleaning'
  | 'append_completion_photo'
  | 'report_issue'
  | 'mark_guest_checkout'
  | 'record_guest_ready_notified'
  | 'revoke_guest_ready_notified'
  | 'register_guest_ready_outside_key'
  | 'cancel_guest_ready_outside_key'

export type WorkTaskActionTarget =
  | 'TaskDetail'
  | 'SuppliesForm'
  | 'InspectionPanel'
  | 'InspectionComplete'
  | 'CleaningSelfComplete'
  | 'FeedbackForm'

export type WorkTaskAvailableAction = {
  id: WorkTaskActionId
  label: string
  placement: 'primary' | 'more'
  enabled: boolean
  disabled_reason?: string
  read_only?: boolean
  target?: WorkTaskActionTarget
  intent: 'cleaning' | 'inspection' | 'site_action' | 'completion' | 'issue' | 'manager'
  source_type?: string | null
  source_id?: string | null
}

export type WorkTaskParticipant = {
  user_id: string
  participant_role?: 'assignee' | 'cleaner' | 'inspector' | 'collaborator' | string | null
  action_ids?: (WorkTaskActionId | '*')[] | null
  source_relation?: 'legacy' | 'manual' | string | null
  source_type?: string | null
  source_id?: string | null
}

export type GuestReadyNotification = {
  source_type?: 'orders' | 'cleaning_tasks'
  source_id?: string
  order_id: string | null
  task_id?: string | null
  association_state?: 'order_bound' | 'manual_unlinked'
  status: 'not_notified' | 'notified'
  notified_at: string | null
  notified_by_user_id: string | null
  notified_by_name: string | null
  version: number
  requirement_reasons: Array<'early_arrival' | 'outside_key'>
  automatic_early_arrival: boolean
  outside_key_required: boolean
  eligible: boolean
  disabled_reason?: 'property_not_ready' | 'no_checkin_order' | 'checkin_order_changed' | 'key_handover_incomplete' | 'task_linked_to_order' | null
  prior_task_notification?: {
    task_id: string
    status: 'not_notified' | 'notified'
    notified_at: string | null
    notified_by_user_id: string | null
    notified_by_name: string | null
    version: number
    last_action: 'mark' | 'revoke'
    last_action_at: string
    last_actor_user_id: string
    last_actor_name: string
    read_only_reason: 'linked_to_order'
  } | null
}

export type GuestReadyOutsideKey = {
  order_id: string
  required: boolean
  registered_at: string | null
  registered_by_user_id: string | null
  registered_by_name: string | null
  version: number
}

export type WorkTask = {
  id: string
  business_identity?: string | null
  phase_history?: {
    source_id: string
    task_type: string | null
    role: 'cleaner' | 'inspector' | 'executor' | 'cleaning' | 'inspection' | 'execution'
    status: string | null
    scheduled_date: string | null
    work_record_state: string | null
    occurred_at: string | null
    actor_user_id: string | null
  }[] | null
  media_access_work_task_id?: string | null
  task_kind: string
  execution_role?: 'cleaning' | 'inspection' | 'execution' | 'mixed' | 'work' | string | null
  execution_semantics?: 'cleaning_execution' | 'checkin_inspection' | 'inspection_execution' | 'key_or_password_action' | 'mixed_cleaning_inspection' | 'work_task' | string | null
  source_type: string
  source_id: string
  source_ids?: string[]
  active_source_ids?: string[]
  superseded_source_ids?: string[]
  all_related_source_ids?: string[]
  cleaning_task_ids?: string[]
  inspection_task_ids?: string[]
  order_id?: string | null
  order_id_checkin?: string | null
  order_id_checkout?: string | null
  execution_list_visible?: boolean
  work_record_visible?: boolean
  work_record_state?: 'active' | 'pending_review' | 'completed' | 'cancelled' | 'rescheduled' | 'reassigned' | string | null
  work_record_date?: string | null
  work_record_list_date?: string | null
  original_scheduled_date?: string | null
  work_record_read_only?: boolean
  work_record_media_attributed?: boolean
  read_only_views?: {
    property_access: boolean
    guest_context?: boolean
    lock_codes?: boolean
    lockbox_video?: boolean
    cleaner_photos: boolean
    inspection_photos: boolean
    guest_key_photo: boolean
    media_scope: 'cleaner' | 'inspector' | 'manager' | 'none'
    media_source_ids?: string[]
    feedback_history?: boolean
    feedback_report?: boolean
    feedback_source_id?: string | null
  } | null
  counts_as_active_task?: boolean
  completed_at?: string | null
  completed_by_user_id?: string | null
  completed_by_name?: string | null
  rescheduled_to_date?: string | null
  rescheduled_at?: string | null
  daily_stats_group?: 'turnover' | 'offline' | null
  daily_stats_key?: string | null
  guest_ready_notification?: GuestReadyNotification | null
  guest_ready_outside_key?: GuestReadyOutsideKey | null
  property_id: string | null
  followup_issue?: { area: string | null; description: string | null } | null
  title: string
  summary: string | null
  has_checkin_task?: boolean
  checkin_time_note?: string | null
  scheduled_date: string | null
  start_time: string | null
  end_time: string | null
  task_type?: string | null
  assignee_id: string | null
  executor_id?: string | null
  executor_reorderable?: boolean
  cleaner_id?: string | null
  inspector_id?: string | null
  inspection_mode?: 'pending_decision' | 'same_day' | 'deferred' | 'self_complete' | 'checked_done' | null
  inspection_original_checkout_date?: string | null
  deferred_inspection_merged?: boolean
  deferred_inspection_effective_date?: string | null
  deferred_inspection_current_day_checkout?: boolean | null
  inspection_action_task_id?: string | null
  inspection_assignment_conflict?: {
    reasons: string[]
    planned_inspector_id?: string | null
    planned_inspector_name?: string | null
    checkin_inspector_id?: string | null
    checkin_inspector_name?: string | null
    checkin_assignee_id?: string | null
    checkin_assignee_name?: string | null
    deferred_task_id: string
    checkin_task_id: string
    checkin_task_ids?: string[]
  } | null
  inspection_scope?: 'inspect_and_hang' | 'password_only' | null
  inspection_due_date?: string | null
  status: string
  source_workflow_status?: string | null
  cleaning_status?: string | null
  cleaning_submission_ready?: boolean | null
  inspection_waiting_for_cleaning?: boolean
  inspection_status?: string | null
  self_complete_progress?: {
    authoritative: true
    source_task_id: string
    source_task_ids: string[]
    status: string
  } | null
  urgency: string
  sort_index?: number | null
  photo_urls?: string[] | null
  old_code?: string | null
  new_code?: string | null
  password_authority?: {
    old_code_status?: 'needs_review' | 'auto_derived' | 'source_linked' | 'manual_confirmed' | 'not_applicable' | string | null
    new_code_status?: 'needs_review' | 'auto_derived' | 'source_linked' | 'manual_confirmed' | 'not_applicable' | string | null
    old_code_source_task_id?: string | null
    old_code_source_order_id?: string | null
    old_code_source_field?: 'old_code' | 'new_code' | 'manual' | string | null
  } | null
  guest_special_request?: string | null
  guest_request_checkout?: string | null
  guest_request_checkin?: string | null
  guest_request_summary?: string | null
  guest_luggage?: GuestLuggageNotice | null
  note?: string | null
  completion_photo_urls?: string[] | null
  completion_note?: string | null
  completion_reason?: string | null
  deep_cleaning_workflow?: {
    status: string
    available_actions: string[]
  } | null
  maintenance_before_photo_urls?: string[] | null
  maintenance_workflow?: {
    domain: 'internal' | 'external'
    status: 'pending_assignment' | 'assigned' | 'in_progress' | 'pending_review' | 'closed' | 'cancelled' | string
    available_actions: string[]
  } | null
  keys_required?: number | null
  keys_required_checkout?: number | null
  keys_required_checkin?: number | null
  key_tags?: {
    checkout_sets: number | null
    checkin_sets: number | null
    show_checkout: boolean
    show_checkin: boolean
  } | null
  checked_out_at?: string | null
  assignee_name?: string | null
  executor_name?: string | null
  cleaner_name?: string | null
  inspector_name?: string | null
  key_photo_url?: string | null
  lockbox_video_url?: string | null
  key_handover?: {
    state: 'completed' | string
    source_task_id: string
    completed_at: string | null
    workflow_finalization_pending: boolean
    missing_requirements: string[]
  } | null
  living_room_photo_urls?: string[] | null
  living_room_photo_url?: string | null
  completion_photos_ok?: boolean
  stayed_nights?: number | null
  remaining_nights?: number | null
  is_late_checkout?: boolean
  is_early_checkin?: boolean
  is_late_checkin?: boolean
  display_conflicts?: Record<string, any>[]
  turnover_display?: {
    checkout_order_id?: string | null
    checkin_order_id?: string | null
    checkout_time?: string | null
    checkin_time?: string | null
    is_late_checkout?: boolean
    is_early_checkin?: boolean
    is_late_checkin?: boolean
    guest_request_checkout?: string | null
    guest_request_checkin?: string | null
    guest_request_summary?: string | null
    old_code?: string | null
    old_code_task_id?: string | null
    old_code_authority_status?: string | null
    old_code_source_task_id?: string | null
    old_code_source_order_id?: string | null
    old_code_source_field?: string | null
    new_code?: string | null
    new_code_task_id?: string | null
    new_code_authority_status?: string | null
    keys_required_checkout?: number | null
    keys_required_checkin?: number | null
    stayed_nights?: number | null
    remaining_nights?: number | null
    active_source_ids?: string[]
    superseded_source_ids?: string[]
    all_related_source_ids?: string[]
    conflicts?: Record<string, any>[]
  } | null
  restock_items?: Array<{
    item_id: string
    label: string
    qty: number | null
    note: string | null
    photo_url: string | null
    status: string
  }>
  capabilities?: Record<string, any> | null
  available_actions?: WorkTaskAvailableAction[] | null
  participants?: WorkTaskParticipant[] | null
  property: WorkTaskProperty | null
}

type CleaningTaskManagerFieldsParams = {
    operation_id: string
    task_ids: string[]
    items?: Array<{
      id: string
      checkout_time?: string | null
      checkin_time?: string | null
      guest_special_request?: string | null
    }>
    password_task_ids?: string[]
    checkout_time?: string | null
    checkin_time?: string | null
    old_code?: string | null
    new_code?: string | null
    guest_special_request?: string | null
    keys_required?: 1 | 2 | null
    password_verification?: {
      fields: Array<'old_code' | 'new_code'>
      request_id: string
      client: 'mobile'
    }
}

function managerFieldsUnsupportedStrictKeys(value: unknown) {
  const messages: string[] = []
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (!node || typeof node !== 'object') return
    for (const [key, item] of Object.entries(node as Record<string, unknown>)) {
      if (key === '_errors' && Array.isArray(item)) {
        for (const message of item) messages.push(String(message || ''))
      } else {
        visit(item)
      }
    }
  }
  visit(value)
  const keys = messages
    .filter((message) => /Unrecognized key/i.test(message))
    .flatMap((message) => Array.from(message.matchAll(/'([^']+)'/g), (match) => String(match[1] || '').trim()))
    .filter(Boolean)
  if (!keys.length || keys.some((key) => key !== 'operation_id' && key !== 'items')) return null
  return new Set(keys)
}

async function legacyManagerFieldsUnsupportedKeys(res: Response) {
  if (res.status !== 400) return null
  try {
    return managerFieldsUnsupportedStrictKeys(await res.clone().json())
  } catch {
    return null
  }
}

function legacyManagerFieldsPayload(params: CleaningTaskManagerFieldsParams, unsupportedKeys: Set<string>) {
  const legacy: Record<string, any> = { ...params }
  if (unsupportedKeys.has('items')) {
    for (const item of params.items || []) {
      for (const field of ['checkout_time', 'checkin_time', 'guest_special_request'] as const) {
        if (!Object.prototype.hasOwnProperty.call(item, field)) continue
        if (Object.prototype.hasOwnProperty.call(legacy, field) && legacy[field] !== item[field]) {
          throw new Error('旧后端无法安全表示多个任务的不同字段值，请先更新后端再重试')
        }
        legacy[field] = item[field]
      }
    }
    delete legacy.items
  }
  if (unsupportedKeys.has('operation_id')) delete legacy.operation_id
  return legacy
}

export async function updateCleaningTaskManagerFields(
  token: string,
  params: CleaningTaskManagerFieldsParams,
) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/manager-fields')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  let selectedUrl = ''
  let selectedMethod: 'PATCH' | 'POST' = 'PATCH'
  let exhausted = true
  for (const url of urls) {
    for (const method of ['PATCH', 'POST'] as const) {
      lastRes = await fetchWithTimeout(
        url,
        { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
        15000,
      )
      if (lastRes.status === 404 || lastRes.status === 405) continue
      exhausted = false
      selectedUrl = url
      selectedMethod = method
      break
    }
    if (!exhausted) break
  }
  let res = lastRes as Response
  if (exhausted) throw new Error('后端未部署“客服编辑任务”接口，请更新后端 Dev 后重试')
  const unsupportedKeys = await legacyManagerFieldsUnsupportedKeys(res)
  if (!res.ok && unsupportedKeys) {
    const legacyPayload = legacyManagerFieldsPayload(params, unsupportedKeys)
    res = await fetchWithTimeout(
      selectedUrl,
      {
        method: selectedMethod,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(legacyPayload),
      },
      15000,
    )
  }
  if (!res.ok) {
    const msg = await parseErrorMessage(res)
    if (res.status === 400 && msg.includes('Unrecognized key') && msg.includes('keys_required')) {
      throw new Error('后端未部署“两把钥匙”字段（keys_required），请更新后端后重试')
    }
    throw new Error(msg)
  }
  return (await parseJsonOrThrow(res)) as ManagerTaskSaveReceipt & { ok?: boolean; skipped?: string | null; replayed?: boolean }
}

export async function previewCleaningTaskPasswordAuthority(
  token: string,
  params: { task_ids: string[]; fields: Array<'old_code' | 'new_code'> },
) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/manager-fields/password-preview')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404 && lastRes.status !== 405) break
  }
  if (!lastRes || lastRes.status === 404 || lastRes.status === 405) throw new Error('后端未部署“密码来源核对”接口，请更新后端后重试')
  if (!lastRes.ok) throw new Error(await parseErrorMessage(lastRes))
  return (await parseJsonOrThrow(lastRes)) as {
    selected_task_ids: string[]
    fields: Array<'old_code' | 'new_code'>
    same_order_checkout_task_ids: string[]
    dependent_checkin_task_ids: string[]
    blocked_source_order_ids?: string[]
    manual_task_ids: string[]
    requires_manual_source_confirmation: boolean
    note?: string | null
  }
}

export async function createManualCleaningTask(
  token: string,
  params: {
    request_id?: string
    create_mode: 'checkout' | 'checkin' | 'turnover' | 'stayover'
    task_date: string
    property_id: string
    status?: 'pending' | 'assigned'
    old_code?: string | null
    new_code?: string | null
    checkout_time?: string | null
    checkin_time?: string | null
    keys_required?: 1 | 2 | null
    nights_override?: number | null
    guest_special_request?: string | null
    linked_checkout_task_id?: string | null
    checkin_link_decision?: 'link' | 'independent' | null
    linked_checkin_task_id?: string | null
    checkout_link_decision?: 'link' | 'independent' | null
  },
) {
  const urls = buildUrlCandidates('cleaning/tasks')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as any
}

export type ManualCheckinLinkCandidate = {
  id: string
  property_id: string
  property_code: string | null
  task_date: string
  checkout_time: string | null
  status: string | null
}

export async function listManualCheckinLinkCandidates(
  token: string,
  params: { property_id: string; task_date: string },
): Promise<ManualCheckinLinkCandidate[]> {
  const sp = new URLSearchParams()
  sp.set('property_id', String(params.property_id || '').trim())
  sp.set('task_date', String(params.task_date || '').trim())
  const urls = buildUrlCandidates(`cleaning/tasks/checkin-link-candidates?${sp.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  const body = (await parseJsonOrThrow(res)) as { items?: unknown }
  if (!Array.isArray(body?.items)) {
    throw new ApiError('入住关联候选返回格式异常，请稍后重试', 0, 'INVALID_RESPONSE', true)
  }
  const items = body.items.map((item: any) => ({
    id: String(item?.id || '').trim(),
    property_id: String(item?.property_id || '').trim(),
    property_code: String(item?.property_code || '').trim() || null,
    task_date: String(item?.task_date || '').slice(0, 10),
    checkout_time: String(item?.checkout_time || '').trim() || null,
    status: String(item?.status || '').trim() || null,
  }))
  const expectedPropertyId = String(params.property_id || '').trim()
  const expectedTaskDate = String(params.task_date || '').trim()
  if (items.some((item) => !item.id
    || !item.property_id
    || !/^\d{4}-\d{2}-\d{2}$/.test(item.task_date)
    || item.property_id !== expectedPropertyId
    || item.task_date !== expectedTaskDate)) {
    throw new ApiError('入住关联候选与当前房源或日期不一致，请刷新后重试', 0, 'INVALID_RESPONSE', true)
  }
  return items
}

export type ManualCleaningTurnoverLinkCandidate = {
  id: string
  property_id: string
  property_code: string
  task_date: string
  checkout_time?: string | null
  checkin_time?: string | null
  status?: string | null
  inspection_scope?: 'inspect_and_hang' | 'password_only' | null
}

export async function listManualCheckoutLinkCandidates(
  token: string,
  params: { property_id: string; task_date: string },
): Promise<ManualCleaningTurnoverLinkCandidate[]> {
  const sp = new URLSearchParams()
  sp.set('property_id', String(params.property_id || '').trim())
  sp.set('task_date', String(params.task_date || '').trim())
  const urls = buildUrlCandidates(`cleaning/tasks/checkout-link-candidates?${sp.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  const body = (await parseJsonOrThrow(res)) as { items?: unknown }
  if (!Array.isArray(body?.items)) {
    throw new ApiError('退房关联候选返回格式异常，请稍后重试', 0, 'INVALID_RESPONSE', true)
  }
  const items = body.items.map((item: any) => ({
    id: String(item?.id || '').trim(),
    property_id: String(item?.property_id || '').trim(),
    property_code: String(item?.property_code || '').trim(),
    task_date: String(item?.task_date || '').slice(0, 10),
    checkin_time: String(item?.checkin_time || '').trim() || null,
    status: String(item?.status || '').trim() || null,
    inspection_scope: item?.inspection_scope === 'password_only'
      ? 'password_only' as const
      : item?.inspection_scope === 'inspect_and_hang'
        ? 'inspect_and_hang' as const
        : null,
  }))
  const expectedPropertyId = String(params.property_id || '').trim()
  const expectedTaskDate = String(params.task_date || '').trim()
  if (items.some((item) => !item.id
    || !item.property_id
    || !/^\d{4}-\d{2}-\d{2}$/.test(item.task_date)
    || item.property_id !== expectedPropertyId
    || item.task_date !== expectedTaskDate
    || item.inspection_scope === 'password_only')) {
    throw new ApiError('退房关联候选与当前房源、日期或检查模式不一致，请刷新后重试', 0, 'INVALID_RESPONSE', true)
  }
  return items
}

export async function linkManualCleaningTurnover(
  token: string,
  params: { checkout_task_id: string; checkin_task_id: string },
) {
  const urls = buildUrlCandidates('cleaning/tasks/turnover-links')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as {
    ok: true
    checkout_task_id: string
    checkin_task_id: string
    linked_checkout_task_id: string
    idempotent: boolean
  }
}

export async function createCleaningOfflineTask(
  token: string,
  params: {
    date: string
    task_type: 'property' | 'company' | 'other'
    title: string
    content?: string | null
    kind: string
    status: 'todo' | 'done'
    property_id?: string | null
    assignee_id?: string | null
  },
) {
  const urls = buildUrlCandidates('cleaning/offline-tasks')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function updateCleaningOfflineTask(
  token: string,
  id: string,
  params: {
    date?: string
    task_type?: 'property' | 'company' | 'other'
    title?: string
    content?: string | null
    kind?: string
    status?: 'todo' | 'done'
    property_id?: string | null
    assignee_id?: string | null
  },
) {
  const urls = buildUrlCandidates(`cleaning/offline-tasks/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function saveGuestLuggageNotice(
  token: string,
  params: { task_ids: string[]; note?: string | null; photo_urls: string[] },
) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/guest-luggage')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean; changed: boolean; guest_luggage: GuestLuggageNotice }
}

export async function deleteGuestLuggageNotice(token: string, noticeId: string) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/guest-luggage/${encodeURIComponent(noticeId)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean }
}

export async function acknowledgeGuestLuggageNotice(token: string, noticeId: string) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/guest-luggage/${encodeURIComponent(noticeId)}/ack`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean; guest_luggage: GuestLuggageNotice }
}

export async function updateCleaningOrderKeysRequired(token: string, params: { order_id: string; keys_required: 1 | 2 }) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/order-keys-required')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Skip-Auth-Invalidation': '1' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function markGuestCheckedOutByOrder(token: string, params: { order_id: string; action?: 'set' | 'unset' }) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/order-checked-out')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function markGuestCheckedOutByTasks(token: string, params: { task_ids: string[]; action?: 'set' | 'unset' }) {
  const task_ids = Array.from(new Set((Array.isArray(params.task_ids) ? params.task_ids : []).map((x) => String(x || '').trim()).filter(Boolean)))
  if (!task_ids.length) throw new Error('缺少任务ID')
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/guest-checked-out')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ task_ids, action: params.action }) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

// A one-use handoff keeps notification routing and the destination detail
// on the same authorized receipt without persisting it or changing list scope.
let followupNavigationReceipt: { token: string; id: string; view: 'mine' | 'all'; task: WorkTask; expiresAt: number } | null = null

export function rememberFollowupNavigationReceipt(token: string, id: string, view: 'mine' | 'all', task: WorkTask) {
  followupNavigationReceipt = { token, id, view, task, expiresAt: Date.now() + 5000 }
}

export function consumeFollowupNavigationReceipt(token: string, id: string, view: 'mine' | 'all') {
  const receipt = followupNavigationReceipt
  followupNavigationReceipt = null
  return receipt && receipt.expiresAt > Date.now() && receipt.token === token
    && receipt.id === id && receipt.view === view ? receipt.task : null
}

// A typed 404 means the exact endpoint checked visibility; an older server
// has no such route. Never use the broad fallback after a real denial.
export async function getFollowupWorkTask(token: string, id: string, view: 'mine' | 'all'): Promise<WorkTask | null> {
  const urls = buildUrlCandidates(`mzapp/work-tasks/detail/${encodeURIComponent(id)}?view=${view}`)
  for (const url of urls) {
    const response = await fetchWithTimeout(url, { headers: authenticatedHeaders(token) }, 10000)
    if (response.status === 404) {
      const body = await response.json().catch(() => null)
      if (body?.code === 'work_task_detail_not_found') return null
      continue
    }
    if (!response.ok) throw new ApiError('任务详情加载失败', response.status)
    const body = await parseJsonOrThrow(response)
    if (!body?.task || body.task.id !== id) throw new Error('任务详情返回格式不正确')
    return body.task as WorkTask
  }
  throw new ApiError('当前服务器不支持单条任务详情', 404, 'WORK_TASK_DETAIL_UNSUPPORTED')
}

export async function listWorkTasks(token: string, params: { date_from: string; date_to: string; view?: 'mine' | 'all' }) {
  const urls = buildUrlCandidates('mzapp/work-tasks')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const startedAt = Date.now()
  const deadline = startedAt + 15000
  recordTaskLoadStage('task_fetch.start')

  const qs = new URLSearchParams()
  qs.set('date_from', params.date_from)
  qs.set('date_to', params.date_to)
  if (params.view) qs.set('view', params.view)
  const fullUrls = urls.map(u => `${u}?${qs.toString()}`)

  let lastRes: Response | null = null
  for (const url of fullUrls) {
    const remaining = Math.max(0, deadline - Date.now())
    if (remaining <= 0) {
      recordTaskLoadStage('task_fetch.timeout', { elapsedMs: Date.now() - startedAt, errorClass: 'timeout' })
      throw taskListTimeoutError()
    }
    try {
      lastRes = await fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        },
        remaining,
      )
    } catch (error) {
      recordTaskLoadStage('task_fetch.error', {
        elapsedMs: Date.now() - startedAt,
        errorClass: (error as any)?.code === 'TIMEOUT' ? 'timeout' : 'network',
      })
      throw error
    }
    recordTaskLoadStage('task_fetch.headers', { elapsedMs: Date.now() - startedAt, status: lastRes.status })
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) {
    if (res.status === 401) {
      recordTaskLoadStage('task_fetch.permission_error', { elapsedMs: Date.now() - startedAt, status: 401, errorClass: 'auth' })
      throw new ApiError('登录已失效，请重新登录', 401, 'UNAUTHORIZED', false)
    }
    if (res.status === 403) {
      recordTaskLoadStage('task_fetch.permission_error', { elapsedMs: Date.now() - startedAt, status: 403, errorClass: 'auth' })
      throw new ApiError('权限不足', 403, 'FORBIDDEN', false)
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    const remaining = Math.max(0, deadline - Date.now())
    if (remaining <= 0) throw taskListTimeoutError()
    try {
      const message = await Promise.race([
        parseErrorMessage(res),
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => reject(taskListTimeoutError()), remaining)
        }),
      ])
      throw new Error(message)
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  recordTaskLoadStage('task_fetch.body_start', { elapsedMs: Date.now() - startedAt, status: res.status })
  const txt = await readTaskListBodyBeforeDeadline(res, deadline).catch((error) => {
    const timedOut = (error as any)?.code === 'TIMEOUT'
    recordTaskLoadStage(timedOut ? 'task_fetch.body_timeout' : 'task_fetch.body_error', {
      elapsedMs: Date.now() - startedAt,
      status: res.status,
      errorClass: timedOut ? 'timeout' : 'network',
    })
    throw error
  })
  // JSON.parse is synchronous and cannot be interrupted by a Promise timer.
  // Bound the accepted body size and reject an over-budget parse after it returns;
  // do not claim this is a pre-emptive CPU timeout.
  if (txt.length > 8_000_000) {
    recordTaskLoadStage('task_fetch.body_too_large', { elapsedMs: Date.now() - startedAt, status: res.status, errorClass: 'parse' })
    throw new Error('任务列表返回内容过大')
  }
  const data = parseJsonTextOrThrow(res.status, txt) as any
  if (Date.now() > deadline) {
    recordTaskLoadStage('task_fetch.parse_over_budget', { elapsedMs: Date.now() - startedAt, status: res.status, errorClass: 'timeout' })
    throw taskListTimeoutError()
  }
  recordTaskLoadStage('task_fetch.body_ok', { elapsedMs: Date.now() - startedAt, status: res.status })
  if (!Array.isArray(data)) throw new Error('任务列表返回格式不正确')
  return data as WorkTask[]
}

export async function changeGuestReadyNotification(
  token: string,
  params: {
    source_type?: 'orders' | 'cleaning_tasks'
    order_id?: string
    task_id?: string
    action: 'mark' | 'revoke' | 'register_outside_key' | 'cancel_outside_key'
    operation_id: string
    expected_version: number
  },
) {
  const sourceType = params.source_type === 'cleaning_tasks' ? 'cleaning_tasks' : 'orders'
  const urls = buildUrlCandidates(sourceType === 'cleaning_tasks'
    ? 'mzapp/guest-ready-task-notifications'
    : 'mzapp/guest-ready-notifications')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(sourceType === 'cleaning_tasks'
          ? {
              task_id: params.task_id,
              action: params.action,
              operation_id: params.operation_id,
              expected_version: params.expected_version,
            }
          : {
              order_id: params.order_id,
              action: params.action,
              operation_id: params.operation_id,
              expected_version: params.expected_version,
            }),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    ok: true
    operation_id: string
    changed: boolean
    idempotent_replay: boolean
    guest_ready_notification: GuestReadyNotification | null
    guest_ready_outside_key: GuestReadyOutsideKey | null
    available_actions: WorkTaskAvailableAction[]
  }
}

export type ChecklistItem = {
  id: string
  label: string
  kind: string
  required: boolean
  requires_photo_when_low: boolean
}

export async function listChecklistItems(token: string) {
  const urls = buildUrlCandidates('mzapp/checklist-items')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  if (!Array.isArray(data)) throw new Error('清单返回格式不正确')
  return data as ChecklistItem[]
}

export type PropertyFeedback = {
  id: string
  property_id: string
  source_task_id?: string | null
  kind: 'maintenance' | 'deep_cleaning' | 'daily_necessities'
  area?: string | null
  areas?: string[] | null
  category?: string | null
  detail: string
  invoice_description_en?: string | null
  item_name?: string | null
  quantity?: number | null
  note?: string | null
  media_urls?: string[] | null
  created_by?: string | null
  created_by_name?: string | null
  created_at: string
  status: 'open' | 'in_progress' | 'pending_review' | 'closed' | 'resolved' | 'cancelled' | 'need_replace' | 'replaced' | 'no_action'
  workflow_status?: 'pending_assignment' | 'assigned' | 'in_progress' | 'pending_review' | 'closed' | 'cancelled' | string | null
  resolved_at?: string | null
  completed_at?: string | null
  review_status?: 'pending' | 'approved' | 'rejected' | null
  completion_photo_urls?: string[] | null
  repair_photo_urls?: string[] | null
  repair_notes?: string | null
  project_items?: PropertyFeedbackProject[] | null
  capabilities?: {
    mutation_locked?: boolean
    can_edit_content: boolean
    can_edit_completion_content?: boolean
    can_correct_completion?: boolean
    can_delete: boolean
    can_move_category: boolean
  }
}

export type PropertyFeedbackProject = {
  id: string
  name: string
  area?: string | null
  category?: string | null
  detail?: string | null
  note?: string | null
  started_at?: string | null
  ended_at?: string | null
  duration_minutes?: number | null
  before_photos: string[]
  after_photos: string[]
  status: 'open' | 'completed'
  completed_by?: string | null
  completed_at?: string | null
}

export type DailyNecessityOption = {
  id: string
  category?: string | null
  item_name: string
  sku?: string | null
  unit?: string | null
  default_quantity?: number | null
}

export async function listDailyNecessityOptions(token: string, params?: { keyword?: string; limit?: number }) {
  const sp = new URLSearchParams()
  if (params?.keyword) sp.set('keyword', params.keyword)
  if (params?.limit != null) sp.set('limit', String(params.limit))
  const qs = sp.toString()
  const urls = buildUrlCandidates(`mzapp/daily-necessities-options${qs ? `?${qs}` : ''}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const res = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 8000)
    lastRes = res
    if (res.ok) {
      const data = (await res.json()) as any
      if (!Array.isArray(data)) throw new Error('日用品明细返回格式不正确')
      return data as DailyNecessityOption[]
    }
  }
  const msg = lastRes ? await parseErrorMessage(lastRes) : ''
  throw new Error(msg || '获取日用品明细失败')
}

export async function listPropertyFeedbacks(
  token: string,
  params: { property_id?: string; property_code?: string; source_task_id?: string; history_scope?: 'property'; status?: string[]; limit?: number; offset?: number },
) {
  const sp = new URLSearchParams()
  if (params.property_id) sp.set('property_id', params.property_id)
  if (params.property_code) sp.set('property_code', params.property_code)
  if (params.source_task_id) sp.set('source_task_id', params.source_task_id)
  if (params.history_scope) sp.set('history_scope', params.history_scope)
  if (params.status?.length) sp.set('status', params.status.join(','))
  if (params.limit) sp.set('limit', String(params.limit))
  if (params.offset != null) sp.set('offset', String(params.offset))
  const urls = buildUrlCandidates(`mzapp/property-feedbacks?${sp.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const res = await trackedFetch(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } })
    lastRes = res
    if (res.ok) return (await res.json()) as PropertyFeedback[]
  }
  const msg = lastRes ? await parseErrorMessage(lastRes) : ''
  throw new Error(msg || '获取失败')
}

export async function createPropertyFeedback(
  token: string,
  params:
    | {
        kind: 'maintenance'
        property_id: string
        source_task_id?: string
        submit_id?: string
        step_key?: string
        client_item_id?: string
        area?: string
        category?: string
        detail?: string
        media_urls?: string[]
        items?: Array<{ area: string; category: string; detail: string; media_urls?: string[] }>
      }
    | {
        kind: 'deep_cleaning'
        property_id: string
        source_task_id?: string
        submit_id?: string
        step_key?: string
        client_item_id?: string
        areas?: string[]
        detail?: string
        media_urls?: string[]
      }
    | {
        kind: 'daily_necessities'
        property_id: string
        source_task_id?: string
        submit_id?: string
        step_key?: string
        client_item_id?: string
        status: 'need_replace' | 'replaced' | 'no_action'
        item_name: string
        quantity: number
        note?: string
        media_urls?: string[]
      },
) {
  const urls = buildUrlCandidates('mzapp/property-feedbacks')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const result = await fetchTextWithTimeout(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }, 30000)
    const res = responseWithCapturedText(result.response, result.text)
    lastRes = res
    if (res.ok) return parseJsonTextOrThrow(res.status, result.text) as any
  }
  if (lastRes) throw await toApiErrorFromResponse(lastRes)
  throw new Error('提交失败')
}

export async function createPropertyFeedbackBatch(
  token: string,
  params:
    | Array<
        | {
            kind: 'maintenance'
            property_id: string
            source_task_id?: string
            submit_id?: string
            step_key?: string
            client_item_id?: string
            area?: string
            category?: string
            detail?: string
            media_urls?: string[]
            items?: Array<{ area: string; category: string; detail: string; media_urls?: string[] }>
          }
        | {
            kind: 'deep_cleaning'
            property_id: string
            source_task_id?: string
            submit_id?: string
            step_key?: string
            client_item_id?: string
            areas?: string[]
            detail?: string
            media_urls?: string[]
          }
        | {
            kind: 'daily_necessities'
            property_id: string
            source_task_id?: string
            submit_id?: string
            step_key?: string
            client_item_id?: string
            status: 'need_replace' | 'replaced' | 'no_action'
            item_name: string
            quantity: number
            note?: string
            media_urls?: string[]
          }
      >
    | {
        submit_id?: string
        step_key?: string
        items: Array<
          | {
              kind: 'maintenance'
              property_id: string
              source_task_id?: string
              submit_id?: string
              step_key?: string
              client_item_id?: string
              area?: string
              category?: string
              detail?: string
              media_urls?: string[]
              items?: Array<{ area: string; category: string; detail: string; media_urls?: string[] }>
            }
          | {
              kind: 'deep_cleaning'
              property_id: string
              source_task_id?: string
              submit_id?: string
              step_key?: string
              client_item_id?: string
              areas?: string[]
              detail?: string
              media_urls?: string[]
            }
          | {
              kind: 'daily_necessities'
              property_id: string
              source_task_id?: string
              submit_id?: string
              step_key?: string
              client_item_id?: string
              status: 'need_replace' | 'replaced' | 'no_action'
              item_name: string
              quantity: number
              note?: string
              media_urls?: string[]
            }
        >
      },
) {
  const batchSubmitId = Array.isArray(params) ? '' : String(params.submit_id || '').trim()
  const batchStepKey = Array.isArray(params) ? '' : String(params.step_key || '').trim()
  const items = Array.isArray(params) ? params : params.items
  const results: Array<{ ok: boolean; response?: any; error?: string }> = []
  for (const item of items) {
    try {
      const response = await createPropertyFeedback(token, {
        ...item,
        submit_id: String((item as any)?.submit_id || batchSubmitId || '').trim() || undefined,
        step_key: String((item as any)?.step_key || batchStepKey || '').trim() || undefined,
      } as any)
      results.push({ ok: true, response })
    } catch (e: any) {
      results.push({ ok: false, error: String(e?.message || '提交失败') })
    }
  }
  return results
}

export async function updatePropertyFeedback(
  token: string,
  kind: 'maintenance' | 'deep_cleaning' | 'daily_necessities',
  feedbackId: string,
  params:
    | {
        kind?: 'maintenance'
        area?: string
        category?: string
        detail?: string
        note?: string
        media_urls?: string[]
        repair_photo_urls?: string[]
      }
    | {
        kind?: 'deep_cleaning'
        areas?: string[]
        detail?: string
        note?: string
        media_urls?: string[]
        repair_photo_urls?: string[]
      }
    | {
        kind?: 'daily_necessities'
        status?: 'need_replace' | 'replaced' | 'no_action'
        item_name?: string
        quantity?: number
        note?: string
        media_urls?: string[]
      },
  access?: { source_task_id: string; history_scope: 'property' },
) {
  const urls = buildUrlCandidates(`mzapp/property-feedbacks/${encodeURIComponent(kind)}/${encodeURIComponent(feedbackId)}${access ? `?source_task_id=${encodeURIComponent(access.source_task_id)}&history_scope=property` : ''}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const res = await trackedFetch(url, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    lastRes = res
    if (res.ok) return (await res.json()) as { ok: boolean; row?: PropertyFeedback | null }
  }
  const msg = lastRes ? await parseErrorMessage(lastRes) : ''
  throw new Error(msg || '更新反馈失败')
}

export async function correctPropertyMaintenanceCompletion(
  token: string,
  feedbackId: string,
  params: {
    completion_photo_urls: string[]
    completion_note?: string | null
    reason: string
    operation_id: string
  },
) {
  const urls = buildUrlCandidates(`maintenance/workflow/internal/${encodeURIComponent(feedbackId)}/correct_completion`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: true; status: string; available_actions: string[] }
}

export async function deletePropertyFeedback(
  token: string,
  kind: 'maintenance' | 'deep_cleaning' | 'daily_necessities',
  feedbackId: string,
  access?: { source_task_id: string; history_scope: 'property' },
) {
  const urls = buildUrlCandidates(`mzapp/property-feedbacks/${encodeURIComponent(kind)}/${encodeURIComponent(feedbackId)}${access ? `?source_task_id=${encodeURIComponent(access.source_task_id)}&history_scope=property` : ''}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const res = await trackedFetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    lastRes = res
    if (res.ok) return (await res.json()) as { ok: boolean; deleted?: boolean }
  }
  const msg = lastRes ? await parseErrorMessage(lastRes) : ''
  throw new Error(msg || '删除反馈失败')
}

export async function movePropertyFeedback(
  token: string,
  kind: 'maintenance' | 'deep_cleaning' | 'daily_necessities',
  feedbackId: string,
  targetKind: 'maintenance' | 'deep_cleaning' | 'daily_necessities',
) {
  const urls = buildUrlCandidates(`mzapp/property-feedbacks/${encodeURIComponent(kind)}/${encodeURIComponent(feedbackId)}/move`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const res = await trackedFetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_kind: targetKind }),
    })
    lastRes = res
    if (res.ok) return (await res.json()) as { ok: boolean; row?: PropertyFeedback | null }
  }
  const msg = lastRes ? await parseErrorMessage(lastRes) : ''
  throw new Error(msg || '调整反馈类型失败')
}

export async function createPropertyFeedbackProject(
  token: string,
  kind: 'maintenance' | 'deep_cleaning',
  feedbackId: string,
  params: {
    name: string
    area?: string
    category?: string
    detail?: string
    note?: string
    submit_id?: string
    step_key?: string
    client_item_id?: string
  },
) {
  const urls = buildUrlCandidates(`mzapp/property-feedbacks/${encodeURIComponent(kind)}/${encodeURIComponent(feedbackId)}/projects`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const result = await fetchTextWithTimeout(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }, 30000)
    const res = responseWithCapturedText(result.response, result.text)
    lastRes = res
    if (res.ok) return parseJsonTextOrThrow(res.status, result.text) as { ok: boolean; item: PropertyFeedbackProject; row: PropertyFeedback }
  }
  if (lastRes) throw await toApiErrorFromResponse(lastRes)
  throw new Error('新增项目失败')
}

export async function updatePropertyFeedbackProject(
  token: string,
  kind: 'maintenance' | 'deep_cleaning',
  feedbackId: string,
  projectId: string,
  params: { name?: string; area?: string; category?: string; detail?: string; note?: string },
) {
  const urls = buildUrlCandidates(`mzapp/property-feedbacks/${encodeURIComponent(kind)}/${encodeURIComponent(feedbackId)}/projects/${encodeURIComponent(projectId)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const res = await trackedFetch(url, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })
    lastRes = res
    if (res.ok) return (await res.json()) as { ok: boolean; item: PropertyFeedbackProject; row: PropertyFeedback }
  }
  const msg = lastRes ? await parseErrorMessage(lastRes) : ''
  throw new Error(msg || '更新项目失败')
}

export async function completePropertyFeedbackProject(
  token: string,
  kind: 'maintenance' | 'deep_cleaning',
  feedbackId: string,
  projectId: string,
  params: {
    assignee_id?: string
    note?: string
    detail?: string
    source_task_id?: string
    started_at?: string
    ended_at?: string
    before_photos?: string[]
    after_photos: string[]
    submit_id?: string
    step_key?: string
    client_item_id?: string
  },
) {
  const urls = buildUrlCandidates(`mzapp/property-feedbacks/${encodeURIComponent(kind)}/${encodeURIComponent(feedbackId)}/projects/${encodeURIComponent(projectId)}/complete`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    const result = await fetchTextWithTimeout(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }, 30000)
    const res = responseWithCapturedText(result.response, result.text)
    lastRes = res
    if (res.ok) return parseJsonTextOrThrow(res.status, result.text) as { ok: boolean; item: PropertyFeedbackProject; row: PropertyFeedback }
  }
  if (lastRes) throw await toApiErrorFromResponse(lastRes)
  throw new Error('提交完成失败')
}

function jpegNameFrom(name: string) {
  const value = String(name || '').trim()
  const base = value.replace(/\.[^./]+$/, '').trim() || 'photo'
  return `${base}.jpg`
}

async function prepareImageUpload(file: { uri: string; name: string; mimeType: string }) {
  const sourceUri = String(file.uri || '').trim()
  if (!sourceUri) throw new Error('missing uri')
  const mod = await import('./imageCompression')
  const fn = (mod as any)?.compressImageForUpload
  if (typeof fn !== 'function') throw new Error('照片压缩模块不可用，请重新拍摄')
  const compressedUri = String(await fn(sourceUri) || '').trim()
  if (!compressedUri) throw new Error('照片格式转换失败，请重新拍摄')
  const converted = compressedUri !== sourceUri
  return {
    uri: compressedUri,
    name: converted ? jpegNameFrom(file.name) : file.name,
    mimeType: converted ? 'image/jpeg' : file.mimeType,
  }
}

export async function uploadCleaningMedia(
  token: string,
  file: { uri: string; name: string; mimeType: string },
  meta?: Record<string, string | undefined | null>,
  options?: AuthenticatedRequestOptions,
) {
  const urls = buildUrlCandidates(options?.fieldSelfWork ? 'cleaning-app/field-self-work/upload' : 'cleaning-app/upload')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const preparedFile = options?.skipImageCompression ? file : await prepareImageUpload(file)
  if (!new File(preparedFile.uri).exists) throw new ApiError('本地文件已丢失，请重新拍摄', 0, 'MISSING_LOCAL_FILE', false)
  const form = new FormData()
  if (meta) {
    for (const [k, v] of Object.entries(meta)) {
      const vv = String(v ?? '').trim()
      if (vv) form.append(k, vv)
    }
  }
  form.append('file', { uri: preparedFile.uri, name: preparedFile.name, type: preparedFile.mimeType } as any)

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: authenticatedHeaders(token, options),
        body: form as any,
      },
      30000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  const data = (await parseJsonOrThrow(res)) as any
  const u = String(data?.url || '').trim()
  const key = String(data?.key || '').trim()
  if (!u) throw new ApiError('上传成功但未返回 url', 0, 'MISSING_URL', false)
  return { url: u, key: key || null }
}

export async function uploadCleaningVideo(
  token: string,
  file: { uri: string; name: string; mimeType: string },
  meta?: Record<string, string | undefined | null>,
) {
  const urls = buildUrlCandidates('cleaning-app/upload')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  if (!new File(file.uri).exists) throw new ApiError('本地文件已丢失，请重新拍摄', 0, 'MISSING_LOCAL_FILE', false)
  const form = new FormData()
  if (meta) {
    for (const [key, value] of Object.entries(meta)) {
      const normalized = String(value ?? '').trim()
      if (normalized) form.append(key, normalized)
    }
  }
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form as any,
      },
      60000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  const u = String(data?.url || '').trim()
  if (!u) throw new ApiError('上传成功但未返回 url', 0, 'MISSING_URL', false)
  return { url: u }
}

export async function startCleaningTask(token: string, taskId: string, params: { media_url: string; captured_at?: string }) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(taskId)}/start`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      30000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function deleteKeyPhoto(token: string, taskId: string) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(taskId)}/key-photo`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404 && lastRes.status !== 405) break
  }
  const res = lastRes as Response
  if (res.ok) return (await parseJsonOrThrow(res)) as any
  if (res.status === 404 || res.status === 405) {
    const urls2 = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(taskId)}/key-photo/delete`)
    let lastRes2: Response | null = null
    for (const url of urls2) {
      lastRes2 = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }, 15000)
      if (lastRes2.status !== 404 && lastRes2.status !== 405) break
    }
    const res2 = lastRes2 as Response
    if (!res2.ok) throw new Error(await parseErrorMessage(res2))
    return (await parseJsonOrThrow(res2)) as any
  }
  throw new Error(await parseErrorMessage(res))
}

export async function listDayEndBackupKeys(token: string, params: { date: string; user_id?: string }) {
  const sp = new URLSearchParams()
  sp.set('date', String(params.date || '').slice(0, 10))
  if (params.user_id) sp.set('user_id', String(params.user_id))
  const urls = buildUrlCandidates(`cleaning-app/day-end/backup-keys?${sp.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { items: Array<{ id: string; url: string; captured_at?: string | null; created_at?: string | null }> }
}

export async function uploadDayEndBackupKeys(token: string, params: { date: string; items: Array<{ url: string; captured_at?: string }> }) {
  const urls = buildUrlCandidates('cleaning-app/day-end/backup-keys')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function listDayEndHandover(token: string, params: { date: string; user_id?: string }) {
  const sp = new URLSearchParams()
  sp.set('date', String(params.date || '').slice(0, 10))
  if (params.user_id) sp.set('user_id', String(params.user_id))
  const urls = buildUrlCandidates(`cleaning-app/day-end/handover?${sp.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    key_photos: Array<{ id: string; url: string; captured_at?: string | null; created_at?: string | null }>
    dirty_linen_photos: Array<{ id: string; url: string; captured_at?: string | null; created_at?: string | null }>
    return_wash_photos: Array<{ id: string; url: string; captured_at?: string | null; created_at?: string | null }>
    warehouse_key_photos: Array<{ id: string; url: string; captured_at?: string | null; created_at?: string | null }>
    consumable_photos: Array<{ id: string; url: string; captured_at?: string | null; created_at?: string | null }>
    reject_items: Array<{
      id: string
      linen_type: string
      quantity: number
      used_room: string
      photos: Array<{ id?: string; url: string; captured_at?: string | null }>
      created_at?: string | null
      updated_at?: string | null
    }>
    no_dirty_linen: boolean
    no_warehouse_key: boolean
    submitted_at?: string | null
    key_submitted_at?: string | null
    dirty_linen_submitted_at?: string | null
    warehouse_key_submitted_at?: string | null
    consumable_submitted_at?: string | null
    reject_submitted_at?: string | null
    updated_at?: string | null
  }
}

export async function listCleaningAppLinenTypes(token: string) {
  const urls = buildUrlCandidates('cleaning-app/linen-types')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as Array<{ code: string; name: string; sort_order?: number }>
}

export async function listCleaningAppPropertyCodes(token: string, params?: { q?: string }) {
  const sp = new URLSearchParams()
  if (params?.q) sp.set('q', String(params.q || '').trim())
  const urls = buildUrlCandidates(`cleaning-app/property-codes${sp.toString() ? `?${sp.toString()}` : ''}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as Array<{ id: string; code: string; region?: string | null }>
}

export async function uploadDayEndHandover(
  token: string,
  params: {
    date: string
    section?: 'all' | 'key' | 'dirty_linen' | 'return_wash' | 'warehouse_key' | 'consumable' | 'reject'
    key_photos?: Array<{ url: string; captured_at?: string }>
    dirty_linen_photos?: Array<{ url: string; captured_at?: string }>
    return_wash_photos?: Array<{ url: string; captured_at?: string }>
    warehouse_key_photos?: Array<{ url: string; captured_at?: string }>
    consumable_photos?: Array<{ url: string; captured_at?: string }>
    reject_items?: Array<{
      linen_type: string
      quantity: number
      used_room: string
      photos: Array<{ url: string; captured_at?: string }>
    }>
    no_dirty_linen?: boolean
    no_warehouse_key?: boolean
  },
) {
  const urls = buildUrlCandidates('cleaning-app/day-end/handover')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export type WarehouseKeyAction = 'borrow' | 'return' | 'handover'

export type WarehouseKeyStatus = {
  key: {
    key_code: string
    label: string
    status: string
    holder_user_id: string | null
    holder_name: string | null
    holder_phone_au?: string | null
    updated_at: string | null
    updated_by?: string | null
  }
  events: {
    id: string
    key_code: string
    action: WarehouseKeyAction | string
    actor_user_id: string
    actor_name: string
    from_user_id?: string | null
    from_name?: string | null
    to_user_id?: string | null
    to_name?: string | null
    note?: string | null
    task_date?: string | null
    created_at?: string | null
  }[]
  candidates: { id: string; name: string; role?: string }[]
}

export async function getWarehouseKeyStatus(token: string, params?: { key_code?: string; date?: string }) {
  const sp = new URLSearchParams()
  sp.set('key', String(params?.key_code || 'msq'))
  if (params?.date) sp.set('date', String(params.date || '').slice(0, 10))
  const urls = buildUrlCandidates(`cleaning-app/warehouse-key/status?${sp.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as WarehouseKeyStatus
}

export async function createWarehouseKeyEvent(
  token: string,
  params: { key_code?: string; action: WarehouseKeyAction; to_user_id?: string; note?: string; task_date?: string },
) {
  const urls = buildUrlCandidates('cleaning-app/warehouse-key/events')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function uploadLockboxVideo(token: string, cleaningTaskId: string, params: { media_url: string; operation_id?: string }) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/lockbox-video`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function deleteLockboxVideo(token: string, cleaningTaskId: string) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/lockbox-video`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404 && lastRes.status !== 405) break
  }
  const res = lastRes as Response
  if (res.ok) return (await parseJsonOrThrow(res)) as any
  if (res.status === 404 || res.status === 405) {
    const urls2 = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/lockbox-video/delete`)
    let lastRes2: Response | null = null
    for (const url of urls2) {
      lastRes2 = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }, 15000)
      if (lastRes2.status !== 404 && lastRes2.status !== 405) break
    }
    const res2 = lastRes2 as Response
    if (!res2.ok) throw new Error(await parseErrorMessage(res2))
    return (await parseJsonOrThrow(res2)) as any
  }
  throw new Error(await parseErrorMessage(res))
}

export async function uploadSelfLockboxVideo(token: string, cleaningTaskId: string, params: { media_url: string; operation_id?: string; captured_at?: string }) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(cleaningTaskId)}/lockbox-video`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export type InspectionPhotoArea = 'toilet' | 'living' | 'sofa' | 'bedroom' | 'kitchen' | 'bathroom' | 'shower_drain' | 'unclean'

export type WorkTaskFormPhotoRecord = {
  id: string
  task_id: string
  source: 'inspection' | 'completion' | 'key' | 'lockbox_video' | 'restock' | 'consumable' | 'issue' | string
  area?: string | null
  item_id?: string | null
  label?: string | null
  url: string
  uploaded_key?: string | null
  captured_at?: string | null
  created_at?: string | null
  uploader_id?: string | null
  status?: 'synced' | 'synced_unlabeled' | string
}

export async function getWorkTaskFormPhotos(
  token: string,
  workTaskRef: string,
  sourceIds: string[] = [],
  scope?: 'cleaner' | 'inspector' | 'manager',
  options?: { includeVideos?: boolean },
) {
  const params = new URLSearchParams()
  const ids = Array.from(new Set(sourceIds.map((item) => String(item || '').trim()).filter(Boolean))).slice(0, 50)
  if (ids.length) params.set('source_ids', ids.join(','))
  if (scope) params.set('scope', scope)
  if (options?.includeVideos) params.set('include_videos', '1')
  const query = params.toString()
  const path = `mzapp/work-tasks/${encodeURIComponent(workTaskRef)}/form-photos${query ? `?${query}` : ''}`
  const urls = buildUrlCandidates(path)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    task_ids?: string[]
    items: WorkTaskFormPhotoRecord[]
  }
}

export async function getInspectionPhotos(token: string, cleaningTaskId: string) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/inspection-photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    items: Array<{ area: string; url: string; note?: string | null; captured_at?: string | null; created_at?: string | null }>
    formal_submission?: {
      status: 'submitted' | 'none' | 'unavailable'
      submit_id: string | null
      saved_at: string | null
      guest_arrival_confirmed?: boolean
    }
  }
}

export async function saveInspectionPhotos(
  token: string,
  cleaningTaskId: string,
  params: {
    items: Array<{ area: InspectionPhotoArea; url: string; note?: string | null; captured_at?: string }>
    guest_arrival_confirmed?: boolean
    submit_id?: string
    step_key?: string
  },
  options?: AuthenticatedRequestOptions,
) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(cleaningTaskId)}/inspection-photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: authenticatedHeaders(token, options, { 'Content-Type': 'application/json' }), body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as any
}

export async function appendInspectionIssuePhotos(
  token: string,
  cleaningTaskId: string,
  params: {
    items: { url: string; note?: string | null; captured_at?: string }[]
    submit_id: string
    step_key: string
  },
  options?: AuthenticatedRequestOptions,
) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(cleaningTaskId)}/inspection-issue-photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: authenticatedHeaders(token, options, { 'Content-Type': 'application/json' }), body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as any
}

export async function getRestockProof(token: string, cleaningTaskId: string) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/restock-proof`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    items: Array<{ item_id: string; proof_url: string | null; proof_urls?: string[]; status?: string | null; qty?: number | null; note?: string | null; created_at?: string | null }>
    confirmed_sufficient?: boolean
    confirmed_at?: string | null
  }
}

export async function saveRestockProof(
  token: string,
  cleaningTaskId: string,
  params: {
    items: Array<{ item_id: string; label?: string | null; status: 'restocked' | 'carry_forward' | 'unavailable'; qty?: number | null; note?: string | null; proof_url: string | null; proof_urls?: string[] }>
    confirmed_sufficient?: boolean
    submit_id?: string
    step_key?: string
  },
  options?: AuthenticatedRequestOptions,
) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/restock-proof`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: authenticatedHeaders(token, options, { 'Content-Type': 'application/json' }), body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as any
}

export type CompletionPhotoArea = 'toilet' | 'living' | 'sofa' | 'bedroom' | 'kitchen' | 'shower_drain' | 'remote_tv' | 'remote_ac' | 'vacuum_used' | 'remote_controls'

export async function getCompletionPhotos(token: string, cleaningTaskId: string) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/completion-photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    items: Array<{ area: string; url: string; note?: string | null; captured_at?: string | null; created_at?: string | null }>
  }
}

export async function saveCompletionPhotos(
  token: string,
  cleaningTaskId: string,
  params: {
    items: Array<{ area: CompletionPhotoArea; url: string; note?: string | null; captured_at?: string }>
    submit_id?: string
    step_key?: string
  },
) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(cleaningTaskId)}/completion-photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as any
}

export async function selfCompleteCleaningTask(token: string, cleaningTaskId: string) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(cleaningTaskId)}/self-complete`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }, 20000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function markGuestCheckedOut(token: string, cleaningTaskId: string, params?: { action?: 'set' | 'unset' }) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(cleaningTaskId)}/guest-checked-out`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: params ? JSON.stringify(params) : undefined,
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function markGuestCheckedOutBulk(token: string, params: { task_ids: string[]; action?: 'set' | 'unset' }) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/guest-checked-out')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function registerExpoPushToken(token: string, params: { expo_push_token: string; platform?: string; device_id?: string; ua?: string }) {
  const urls = buildUrlCandidates('notifications/expo/register')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function unregisterExpoPushToken(token: string, params: { expo_push_token: string }) {
  const urls = buildUrlCandidates('notifications/expo/unregister')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export type InboxNotificationItem = {
  id: string
  event_id: string
  type: string
  entity: string
  entity_id: string
  changes: string[]
  title: string
  body: string
  data: any
  priority: 'high' | 'medium' | 'low' | string
  created_at: string | null
  read_at: string | null
}

export async function listInboxNotifications(token: string, params?: { limit?: number; cursor?: string | null; unread_only?: boolean }) {
  const urls = buildUrlCandidates('notifications/inbox')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  const qs = new URLSearchParams()
  if (params?.limit != null) qs.set('limit', String(params.limit))
  if (params?.cursor) qs.set('cursor', String(params.cursor))
  if (params?.unread_only) qs.set('unread_only', 'true')

  let lastRes: Response | null = null
  for (const url0 of urls) {
    const url = qs.toString() ? `${url0}?${qs.toString()}` : url0
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 30000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  const items = Array.isArray(data?.items) ? (data.items as any[]) : []
  const next_cursor = data?.next_cursor == null ? null : String(data.next_cursor)
  return { items: items as InboxNotificationItem[], next_cursor }
}

export async function getInboxUnreadCount(token: string) {
  const urls = buildUrlCandidates('notifications/unread-count')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 30000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  return { unread: Number(data?.unread || 0) }
}

export async function markInboxNotificationsRead(token: string, params: { ids?: string[]; all?: boolean }) {
  const urls = buildUrlCandidates('notifications/mark-read')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')

  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      30000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  await parseJsonOrThrow(res)
  return { ok: true }
}

export async function submitCleaningConsumables(
  token: string,
  taskId: string,
  params: {
    living_room_photo_url?: string | null
    living_room_photo_urls?: string[]
    items: Array<{ item_id: string; status: 'ok' | 'low'; qty?: number; note?: string; photo_url?: string; photo_urls?: string[] }>
    submit_id?: string
  },
) {
  const urls = buildUrlCandidates(`cleaning-app/tasks/${encodeURIComponent(taskId)}/consumables`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function getCleaningConsumables(
  token: string,
  taskId: string,
) {
  const urls = buildUrlCandidates(`mzapp/cleaning-tasks/${encodeURIComponent(taskId)}/consumables`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw toApiError(res, await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    living_room_photo_urls?: string[]
    living_room_photo_url?: string | null
    items: Array<{ id: string; item_id: string; qty: number; need_restock: boolean; note?: string | null; status?: string | null; photo_url?: string | null; photo_urls?: string[]; item_label?: string | null; created_at?: string | null }>
  }
}

export async function listUsers(token: string) {
  const urls = buildUrlCandidates('users/contacts')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as Array<{
    id: string
    contact_nickname?: string | null
    username: string
    role: string
    phone_au?: string | null
    display_name?: string | null
    avatar_url?: string | null
  }>
}

export type CompanyOfflinePassword = {
  id: string
  title: string
  property_code?: string | null
  property_codes?: string[] | null
  property_ids?: string[] | null
  secret_kind?: string | null
  box_number?: string | null
  location?: string | null
  rotation_interval_days?: number | null
  next_rotation_at?: string | null
  note?: string | null
  status?: 'active' | 'inactive' | string | null
  secret?: string | null
  has_key?: boolean | null
  updated_at?: string | null
}

export async function listCompanySecretsForApp(token: string) {
  const urls = buildUrlCandidates('cms/company/secrets/app-list')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as CompanyOfflinePassword[]
}

export type CompanyContentAudienceScope = 'all_staff' | 'cleaners' | 'warehouse_staff' | 'maintenance_staff' | 'managers'
export type CompanyContentPageType = 'announce' | 'doc' | 'warehouse'
export type CompanyContentCategory = 'company_rule' | 'starter_guide' | 'role_guide' | 'work_guide' | 'customer_service_manual'
export type CompanyGuideRole = 'cleaner' | 'cleaning_inspector'

export type CompanyContentItem = {
  id: string
  slug?: string | null
  title?: string | null
  content?: string | null
  published_at?: string | null
  updated_at?: string | null
  pinned?: boolean | null
  urgent?: boolean | null
  audience_scope?: CompanyContentAudienceScope | null
  page_type?: CompanyContentPageType | null
  category?: CompanyContentCategory | null
  guide_role?: CompanyGuideRole | null
  expires_at?: string | null
  created_at?: string | null
}

export type CompanyAnnouncement = CompanyContentItem & { page_type?: 'announce' | null }
export type CompanyDocument = CompanyContentItem & { page_type?: 'doc' | null; category?: CompanyContentCategory | null }
export type CompanyGuide = CompanyDocument
export type CustomerServiceManual = CompanyContentItem & { page_type?: 'doc' | null; category?: 'customer_service_manual' | null }
export type WarehouseGuide = CompanyContentItem & { page_type?: 'warehouse' | null }

async function listCompanyContentForApp(
  token: string,
  params: { type: CompanyContentPageType; category?: CompanyContentCategory },
) {
  const query = new URLSearchParams({ type: params.type })
  if (params.category) query.set('category', params.category)
  const urls = buildUrlCandidates(`cms/company/pages/app-list?${query.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as CompanyContentItem[]
}

export async function listCompanyAnnouncementsForApp(token: string) {
  return (await listCompanyContentForApp(token, { type: 'announce' })) as CompanyAnnouncement[]
}

export async function listCompanyDocsForApp(token: string) {
  return (await listCompanyContentForApp(token, { type: 'doc' })) as CompanyDocument[]
}

export async function listWorkGuidesForApp(token: string) {
  return (await listCompanyContentForApp(token, { type: 'doc', category: 'work_guide' })) as CompanyGuide[]
}

function parseCompanyContentBlocks(content: string | null | undefined): any[] {
  const raw = String(content || '').trim()
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : [{ type: 'legacy_html', html: raw }]
  } catch {
    return [{ type: 'legacy_html', html: raw }]
  }
}

function customerServiceManualSortValue(row: CustomerServiceManual) {
  const slug = String(row.slug || '').trim().toLowerCase()
  if (slug === 'cs-manual:overview') return 0
  if (slug === 'cs-manual:quick-nav') return 1
  const numbered = slug.match(/^cs-manual:(\d+)(?:-(\d+))?/)
  if (numbered) return Number(numbered[1]) * 100 + Number(numbered[2] || 0)
  const reply = slug.match(/^cs-manual:t(\d+)/)
  if (reply) return 12000 + Number(reply[1])
  const review = slug.match(/^cs-manual:r(\d+)/)
  if (review) return 13000 + Number(review[1])
  return 99000
}

function customerServiceManualHeadingLevel(row: CustomerServiceManual) {
  const title = String(row.title || '').trim()
  const slug = String(row.slug || '').trim().toLowerCase()
  if (/^cs-manual:(11|12|13|14)-/.test(slug)) return 3
  if (/^cs-manual:[tr]\d{2}/.test(slug)) return 3
  if (/^\d+\./.test(title) || /^[TR]\d{2}\b/i.test(title)) return 3
  return 2
}

function normalizeCustomerServiceManuals(rows: CustomerServiceManual[]) {
  const persisted = rows.find((row) => String(row.slug || '').trim() === 'cs-manual')
  if (persisted) return [persisted]
  if (rows.length <= 1) return rows
  const sorted = [...rows].sort((a, b) => customerServiceManualSortValue(a) - customerServiceManualSortValue(b))
  const blocks: any[] = []
  for (const row of sorted) {
    const title = String(row.title || '').trim()
    if (title) blocks.push({ type: 'heading', text: title, level: customerServiceManualHeadingLevel(row) })
    blocks.push(...parseCompanyContentBlocks(row.content))
  }
  const updatedAt = sorted.map((row) => String(row.updated_at || '')).filter(Boolean).sort().pop()
  return [{
    id: 'cs-manual-combined',
    slug: 'cs-manual',
    title: sorted.find((row) => String(row.title || '').includes('客服培训与实操手册'))?.title || '客服培训与实操手册',
    content: JSON.stringify(blocks),
    status: 'published',
    audience_scope: 'managers',
    page_type: 'doc',
    category: 'customer_service_manual',
    updated_at: updatedAt || sorted[0]?.updated_at || null,
  } as CustomerServiceManual]
}

export async function listCustomerServiceManualsForApp(token: string) {
  const rows = (await listCompanyContentForApp(token, { type: 'doc', category: 'customer_service_manual' })) as CustomerServiceManual[]
  return normalizeCustomerServiceManuals(rows)
}

export async function listWarehouseGuidesForApp(token: string) {
  return (await listCompanyContentForApp(token, { type: 'warehouse' })) as WarehouseGuide[]
}

export async function logCopyCompanySecretForApp(token: string, secretId: string) {
  const urls = buildUrlCandidates(`cms/company/secrets/${encodeURIComponent(secretId)}/log-copy-app`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` } },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export type ProfileDocumentType = 'photo_id' | 'visa_document'

type MyProfileResponse = {
  id: string
  username: string
  role: string
  phone_au?: string | null
  display_name?: string | null
  avatar_url?: string | null
  legal_name?: string | null
  bank_account_name?: string | null
  bank_bsb?: string | null
  bank_account_number?: string | null
  personal_abn?: string | null
  photo_id_uploaded?: boolean
  visa_document_uploaded?: boolean
  visa_grant_number?: string | null
}

export type MyPersonnelSettlementProfileResponse = {
  user_id: string
  legal_name?: string | null
  supplier_business_name?: string | null
  personal_abn?: string | null
  gst_status?: 'unconfirmed' | 'registered' | 'not_registered'
  gst_effective_from?: string | null
  bank_account_name?: string | null
  bank_bsb?: string | null
  bank_account_number?: string | null
  settlement_profile_available?: boolean
}

export type PersonnelClaimType =
  | 'warehouse_hour'
  | 'trial_task'
  | 'trial_day'
  | 'trial_hour'
  | 'external_task'
  | 'external_day'
  | 'external_hour'
  | 'subsidy_amount'
  | 'overtime_hour'
  | 'new_property_task'
  | 'custom_amount'

export type PersonnelClaimInputMode = 'amount' | 'quantity' | 'day' | 'time_range'

export type PersonnelClaimOption = {
  business_type: 'warehouse' | 'overtime' | 'subsidy' | 'new_property' | 'external' | 'custom'
  claim_type: PersonnelClaimType
  label: string
  calculation_label: string
  input_mode: PersonnelClaimInputMode
  evidence_required: boolean
  property_required: boolean
  rule_configured: boolean
}

export type MyPersonnelClaimOptionsResponse = {
  service_date: string
  rule_id: string | null
  rule_name: string | null
  options: PersonnelClaimOption[]
}

export type PersonnelClaimEstimate = {
  available: boolean
  reason: string | null
  rule_id?: string | null
  rule_name?: string | null
  effective_from?: string
  price_basis?: 'inclusive_gst' | 'exclusive_gst'
  unit_rate_cents?: number
  gst_status?: 'unconfirmed' | 'registered' | 'not_registered'
  quantity_numerator?: number
  quantity_denominator?: number
  subtotal_cents?: number
  gst_cents?: number
  total_cents?: number
}

export type PersonnelClaimEvidence = {
  id: string
  claim_id: string
  media_id: string
  mime_type: string
  byte_size?: number | null
  original_file_name?: string | null
  created_at?: string | null
}

export type PersonnelWorkloadClaim = {
  id: string
  status: 'draft' | 'submitted' | 'approved' | 'rejected' | 'returned'
  service_date: string
  claim_type: PersonnelClaimType
  property_id?: string | null
  cleaning_task_id?: string | null
  started_at?: string | null
  ended_at?: string | null
  duration_minutes?: number | null
  approved_duration_minutes?: number | null
  requested_quantity?: string | null
  approved_quantity?: string | null
  requested_amount_cents?: number | null
  approved_amount_cents?: number | null
  note: string
  review_note?: string | null
  evidence_count: number
  evidence?: PersonnelClaimEvidence[]
  available_actions?: ('edit' | 'submit')[]
  updated_at?: string | null
}

export type PersonnelClaimPayload = {
  client_request_id?: string | null
  expected_updated_at?: string | null
  service_date: string
  claim_type: PersonnelClaimType
  property_id?: string | null
  started_at?: string | null
  ended_at?: string | null
  duration_minutes?: number | null
  requested_quantity?: number | string | null
  requested_amount_cents?: number | null
  note: string
}

export type PersonnelSettlementWorkItem = {
  execution_key?: string
  audit_id?: string | null
  task_id?: string
  component_type?: string
  service_date?: string | null
  performed_at?: string | null
  performed_by_user_id?: string | null
  performed_by_name?: string | null
  property_id?: string | null
  property_label?: string | null
  scheduled_service_date?: string | null
  current_scheduled_service_date?: string | null
  inspection_due_date?: string | null
  inspection_mode?: string | null
  evidence_count?: number
  status?: 'completed' | 'payable' | 'expected' | 'rescheduled' | 'incomplete' | 'management_closed' | 'legacy_completed_unverified' | 'cancelled' | string
  status_reason?: string
  included_in_amount?: boolean
  requires_manual_review?: boolean
}

export type PersonnelSettlementLine = {
  id: string
  component_type: string
  service_date: string
  source_type?: string | null
  source_id?: string | null
  description?: string | null
  quantity_numerator: number
  quantity_denominator: number
  unit_rate_cents: number
  subtotal_cents: number
  gst_cents: number
  total_cents: number
  price_basis?: 'inclusive_gst' | 'exclusive_gst'
  evidence_count: number
  calculation_snapshot?: {
    executed_property_count?: number
    executed_task_count?: number
    work_items?: PersonnelSettlementWorkItem[]
    carry_adjustment?: {
      source_settlement_id?: string
      source_adjustment_id?: string
      source_week_start?: string
      source_week_end?: string
      recorded_subtotal_difference_cents?: number
      recorded_gst_difference_cents?: number
      recorded_total_difference_cents?: number
      previously_applied_subtotal_cents?: number
      previously_applied_gst_cents?: number
      previously_applied_total_cents?: number
      applied_subtotal_cents?: number
      applied_gst_cents?: number
      applied_total_cents?: number
      applied_by?: string
      applied_at?: string
    }
  } | null
}

export type PersonnelSettlementPendingPricingItem = {
  id: string
  source_type: string
  source_id: string
  component_type: string
  service_date: string
  description: string
  code: string
  task_id?: string | null
  property_id?: string | null
  property_label?: string | null
  work_items?: PersonnelSettlementWorkItem[]
}

export type PersonnelSettlementDocument = {
  id: string
  settlement_id: string
  document_stage: 'awaiting_confirmation' | 'confirmed' | 'finance_approved' | 'paid'
  document_kind: 'settlement_draft' | 'tax_invoice' | 'invoice'
  document_label: string
  version: number
  invoice_number: string | null
  mime_type: string
  byte_size: number
  generated_at: string | null
  file_name: string
}

export type PersonnelWeeklySettlement = {
  id: string
  week_start: string
  week_end: string
  status: 'draft' | 'awaiting_confirmation' | 'confirmed' | 'disputed' | 'finance_approved' | 'paid' | 'void'
  subtotal_cents: number
  gst_cents: number
  total_cents: number
  currency: string
  line_count: number
  evidence_count: number
  calculation_status?: 'complete' | 'partial'
  pending_pricing_count?: number
  pending_pricing_items?: PersonnelSettlementPendingPricingItem[]
  profile_snapshot?: {
    gst_status?: 'unconfirmed' | 'registered' | 'not_registered'
  } | null
  dispute_note?: string | null
  available_actions?: string[]
  lines?: PersonnelSettlementLine[]
  work_checklist?: PersonnelSettlementWorkItem[]
  documents?: PersonnelSettlementDocument[]
  phase5_schema_ready?: boolean
}

export type PersonnelSettlementSubmissionPreview = {
  week_start: string
  week_end: string
  status: PersonnelWeeklySettlement['status'] | 'not_submitted'
  settlement: PersonnelWeeklySettlement | null
  subtotal_cents: number
  gst_cents: number
  total_cents: number
  line_count: number
  lines: PersonnelSettlementLine[]
  calculation_status: 'complete' | 'partial'
  pending_pricing_count: number
  pending_pricing_items: PersonnelSettlementPendingPricingItem[]
  work_checklist?: PersonnelSettlementWorkItem[]
  blocking_issues: { source_type?: string; source_id?: string; code: string }[]
  confirmation_token: string
  amount_state?: 'current_calculation' | 'frozen_awaiting_confirmation' | 'historical_frozen_pending_verification' | 'frozen_existing_settlement'
}

export async function getMyProfile(token: string) {
  const urls = buildUrlCandidates('users/me')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MyProfileResponse
}

export function profileDocumentImageSource(token: string | null | undefined, type: ProfileDocumentType) {
  const uri = buildUrlCandidates(`users/me/profile-documents/${type}`)[0] || ''
  return {
    uri,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  }
}

export async function updateMyProfile(
  token: string,
  params: {
    phone_au?: string | null
    display_name?: string
    avatar_url?: string | null
    legal_name?: string | null
    bank_account_name?: string | null
    bank_bsb?: string | null
    bank_account_number?: string | null
    personal_abn?: string | null
    photo_id_url?: string | null
    visa_document_url?: string | null
    visa_grant_number?: string | null
  },
) {
  const urls = buildUrlCandidates('users/me')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MyProfileResponse
}

export async function getMyPersonnelSettlementProfile(token: string) {
  const urls = buildUrlCandidates('finance/settlements/my-profile')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MyPersonnelSettlementProfileResponse
}

export async function updateMyPersonnelSettlementProfile(
  token: string,
  params: {
    effective_date: string
    legal_name?: string | null
    supplier_business_name?: string | null
    personal_abn?: string | null
    gst_status?: 'unconfirmed' | 'registered' | 'not_registered'
    bank_account_name?: string | null
    bank_bsb?: string | null
    bank_account_number?: string | null
  },
) {
  const urls = buildUrlCandidates('finance/settlements/my-profile')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MyPersonnelSettlementProfileResponse
}

async function personnelSettlementJsonRequest<T>(
  token: string,
  path: string,
  init: { method?: string; body?: unknown } = {},
) {
  const urls = buildUrlCandidates(`finance/settlements/${String(path || '').replace(/^\/+/, '')}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, {
      method: init.method || 'GET',
      headers: authenticatedHeaders(token, undefined, init.body === undefined ? undefined : { 'Content-Type': 'application/json' }),
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }, 20000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as T
}

export function listMyPersonnelClaims(token: string) {
  return personnelSettlementJsonRequest<PersonnelWorkloadClaim[]>(token, 'my-claims')
}

export function getMyPersonnelClaimOptions(token: string, serviceDate: string) {
  return personnelSettlementJsonRequest<MyPersonnelClaimOptionsResponse>(
    token,
    `my-claim-options?service_date=${encodeURIComponent(serviceDate)}`,
  )
}

export function getMyPersonnelClaimEstimate(
  token: string,
  params: {
    service_date: string
    claim_type: PersonnelClaimType
    duration_minutes?: number
    requested_quantity?: string
    requested_amount_cents?: number
  },
) {
  const query = new URLSearchParams({
    service_date: params.service_date,
    claim_type: params.claim_type,
  })
  if (params.duration_minutes != null) query.set('duration_minutes', String(params.duration_minutes))
  if (params.requested_quantity) query.set('requested_quantity', params.requested_quantity)
  if (params.requested_amount_cents != null) query.set('requested_amount_cents', String(params.requested_amount_cents))
  return personnelSettlementJsonRequest<PersonnelClaimEstimate>(token, `my-claim-estimate?${query.toString()}`)
}

export function getMyPersonnelClaim(token: string, claimId: string) {
  return personnelSettlementJsonRequest<PersonnelWorkloadClaim>(token, `my-claims/${encodeURIComponent(claimId)}`)
}

export function createMyPersonnelClaim(token: string, payload: PersonnelClaimPayload) {
  return personnelSettlementJsonRequest<PersonnelWorkloadClaim>(token, 'my-claims', { method: 'POST', body: payload })
}

export function updateMyPersonnelClaim(token: string, claimId: string, payload: PersonnelClaimPayload) {
  const { client_request_id: _clientRequestId, ...editable } = payload
  return personnelSettlementJsonRequest<PersonnelWorkloadClaim>(token, `my-claims/${encodeURIComponent(claimId)}`, { method: 'PATCH', body: editable })
}

export async function uploadMyPersonnelClaimEvidence(
  token: string,
  claimId: string,
  mediaId: string,
  file: { uri: string; name: string; mimeType: string },
) {
  const urls = buildUrlCandidates(`finance/settlements/my-claims/${encodeURIComponent(claimId)}/evidence`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  if (!new File(file.uri).exists) throw new ApiError('本地证明照片已丢失，请重新拍摄', 0, 'MISSING_LOCAL_FILE', false)
  const form = new FormData()
  form.append('media_id', mediaId)
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, {
      method: 'POST',
      headers: authenticatedHeaders(token),
      body: form as any,
    }, 30000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw await toApiErrorFromResponse(res)
  return (await parseJsonOrThrow(res)) as PersonnelClaimEvidence
}

export function submitMyPersonnelClaim(token: string, claimId: string) {
  return personnelSettlementJsonRequest<PersonnelWorkloadClaim>(token, `my-claims/${encodeURIComponent(claimId)}/submit`, { method: 'POST', body: {} })
}

export function listMyPersonnelSettlements(token: string) {
  return personnelSettlementJsonRequest<PersonnelWeeklySettlement[]>(token, 'my-settlements')
}

export function getMyPersonnelSettlementSubmissionPreview(token: string, weekStart: string) {
  return personnelSettlementJsonRequest<PersonnelSettlementSubmissionPreview>(
    token,
    `my-settlements-preview?week_start=${encodeURIComponent(weekStart)}`,
  )
}

export function submitMyPersonnelSettlementWeek(token: string, weekStart: string, confirmationToken: string) {
  return personnelSettlementJsonRequest<PersonnelWeeklySettlement>(token, 'my-settlements-submit', {
    method: 'POST',
    body: { week_start: weekStart, confirmation_token: confirmationToken },
  })
}

export function getMyPersonnelSettlement(token: string, settlementId: string) {
  return personnelSettlementJsonRequest<PersonnelWeeklySettlement>(token, `my-settlements/${encodeURIComponent(settlementId)}`)
}

export async function downloadMyPersonnelSettlementDocument(
  token: string,
  settlementId: string,
  document: Pick<PersonnelSettlementDocument, 'id' | 'file_name'>,
) {
  const urls = buildUrlCandidates(`finance/settlements/my-settlements/${encodeURIComponent(settlementId)}/documents/${encodeURIComponent(document.id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const directory = new Directory(Paths.cache, 'personnel-settlements')
  directory.create({ idempotent: true, intermediates: true })
  const safeName = String(document.file_name || `settlement-${document.id}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_')
  const target = new File(directory, safeName)
  let lastError: unknown = null
  for (const url of urls) {
    try {
      const downloaded = await File.downloadFileAsync(url, target, {
        headers: authenticatedHeaders(token),
        idempotent: true,
      })
      if (!downloaded.exists || downloaded.size <= 0) throw new Error('结算文件下载不完整')
      return downloaded.uri
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('结算文件下载失败')
}

export function confirmMyPersonnelSettlement(token: string, settlementId: string) {
  return personnelSettlementJsonRequest<PersonnelWeeklySettlement>(token, `my-settlements/${encodeURIComponent(settlementId)}/confirm`, {
    method: 'POST',
    body: { note: '工作量及金额正确' },
  })
}

export function disputeMyPersonnelSettlement(token: string, settlementId: string, reason: string) {
  return personnelSettlementJsonRequest<PersonnelWeeklySettlement>(token, `my-settlements/${encodeURIComponent(settlementId)}/dispute`, {
    method: 'POST',
    body: { reason },
  })
}

export function submitMyPersonnelSettlementClaimForReconciliation(
  token: string,
  settlementId: string,
  claimId: string,
  reason: string,
) {
  return personnelSettlementJsonRequest<PersonnelWeeklySettlement>(
    token,
    `my-settlements/${encodeURIComponent(settlementId)}/claims/${encodeURIComponent(claimId)}/submit-for-reconciliation`,
    { method: 'POST', body: { reason } },
  )
}

export async function changeMyPassword(token: string, params: { old_password: string; new_password: string }) {
  const urls = buildUrlCandidates('users/me/change-password')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean }
}

export type MzappAlert = {
  id: string
  kind: string
  level: string
  date?: string | null
  position?: number | null
  payload: any
  created_at: string
  read_at?: string | null
}

export async function listMzappAlerts(token: string, params?: { unread?: boolean; kind?: string; limit?: number }) {
  const q = new URLSearchParams()
  if (params?.unread) q.set('unread', '1')
  if (params?.kind) q.set('kind', params.kind)
  if (params?.limit) q.set('limit', String(params.limit))
  const suffix = q.toString() ? `mzapp/alerts?${q.toString()}` : 'mzapp/alerts'
  const urls = buildUrlCandidates(suffix)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappAlert[]
}

export async function markMzappAlertRead(token: string, alertId: string) {
  const urls = buildUrlCandidates(`mzapp/alerts/${encodeURIComponent(alertId)}/read`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean }
}

export async function reorderCleaningTasks(
  token: string,
  params: { kind: 'cleaner' | 'inspector'; date: string; groups: string[][] },
) {
  const urls = buildUrlCandidates('mzapp/cleaning-tasks/reorder')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function reorderWorkTasks(
  token: string,
  params: { date: string; task_ids: string[] },
) {
  const task_ids = Array.from(new Set((Array.isArray(params.task_ids) ? params.task_ids : []).map((x) => String(x || '').trim()).filter(Boolean)))
  if (!task_ids.length) throw new Error('缺少任务ID')
  const urls = buildUrlCandidates('mzapp/work-tasks/reorder')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: params.date, task_ids }),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export type MixedWorkTaskReorderItem = {
  kind: 'work' | 'cleaner' | 'inspector' | 'executor'
  ids: string[]
  sort_index: number
}

export async function reorderMixedWorkTasks(
  token: string,
  params: { date: string; items: MixedWorkTaskReorderItem[] },
) {
  const items = (Array.isArray(params.items) ? params.items : [])
    .map((item) => ({
      kind: item.kind,
      ids: Array.from(new Set((Array.isArray(item.ids) ? item.ids : []).map((x) => String(x || '').trim()).filter(Boolean))),
      sort_index: Number(item.sort_index),
    }))
    .filter((item) => (item.kind === 'work' || item.kind === 'cleaner' || item.kind === 'inspector' || item.kind === 'executor') && item.ids.length && Number.isInteger(item.sort_index) && item.sort_index > 0)
  if (!items.length) throw new Error('缺少任务顺序')
  const urls = buildUrlCandidates('mzapp/work-tasks/mixed-reorder')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: params.date, items }),
      },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function uploadMzappMedia(
  token: string,
  file: { uri: string; name: string; mimeType: string },
  meta?: Record<string, string | undefined | null>,
  options?: { skipImageCompression?: boolean },
) {
  const urls = buildUrlCandidates('mzapp/upload')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const preparedFile = options?.skipImageCompression ? file : await prepareImageUpload(file)
  const form = new FormData()
  if (meta) {
    for (const [k, v] of Object.entries(meta)) {
      const vv = String(v ?? '').trim()
      if (vv) form.append(k, vv)
    }
  }
  form.append('file', { uri: preparedFile.uri, name: preparedFile.name, type: preparedFile.mimeType } as any)
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form as any },
      30000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  const u = String(data?.url || '').trim()
  if (!u) throw new Error('上传成功但未返回 url')
  const key = String(data?.key || '').trim()
  const remoteReference = String(data?.remote_reference || '').trim()
  return { url: u, key: key || undefined, remoteReference: remoteReference || undefined }
}

export async function getMzappExpenseBootstrap(token: string) {
  const urls = buildUrlCandidates('mzapp/expenses/bootstrap')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseBootstrap
}

export async function uploadMzappExpenseReceipt(
  token: string,
  file: { uri: string; name: string; mimeType: string },
) {
  const urls = buildUrlCandidates('mzapp/expenses/receipts/upload')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const preparedFile = await prepareImageUpload(file)
  const form = new FormData()
  form.append('file', { uri: preparedFile.uri, name: preparedFile.name, type: preparedFile.mimeType } as any)
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form as any }, 30000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { url: string }
}

export async function ocrMzappExpenseReceipt(
  token: string,
  params: { scope: MzappExpenseScope; receipt_url: string },
) {
  const urls = buildUrlCandidates('mzapp/expenses/ocr')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      },
      30000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  const data = (await parseJsonOrThrow(res)) as any
  return {
    available: data?.available,
    reason: data?.reason,
    suggestion: (data?.suggestion || {}) as MzappExpenseOcrResult,
  } as MzappExpenseOcrResponse
}

export async function createMzappExpense(token: string, payload: MzappExpenseCreatePayload) {
  const urls = buildUrlCandidates('mzapp/expenses')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseDetail
}

export async function listMyMzappExpenses(
  token: string,
  params?: { scope?: MzappExpenseScope; limit?: number; offset?: number },
) {
  const urls = buildUrlCandidates('mzapp/expenses/mine')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const qs = new URLSearchParams()
  if (params?.scope) qs.set('scope', params.scope)
  if (params?.limit != null) qs.set('limit', String(params.limit))
  if (params?.offset != null) qs.set('offset', String(params.offset))
  const fullUrls = urls.map((url) => (qs.size ? `${url}?${qs.toString()}` : url))
  let lastRes: Response | null = null
  for (const url of fullUrls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { items: MzappExpenseListItem[]; total: number }
}

export async function getMyMzappExpense(token: string, scope: MzappExpenseScope, id: string) {
  const urls = buildUrlCandidates(`mzapp/expenses/mine/${encodeURIComponent(scope)}/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseDetail
}

export async function updateMyMzappExpense(
  token: string,
  scope: MzappExpenseScope,
  id: string,
  payload: MzappExpenseUpdatePayload,
) {
  const urls = buildUrlCandidates(`mzapp/expenses/mine/${encodeURIComponent(scope)}/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseDetail
}

export async function deleteMyMzappExpense(token: string, scope: MzappExpenseScope, id: string) {
  const urls = buildUrlCandidates(`mzapp/expenses/mine/${encodeURIComponent(scope)}/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: true }
}

export async function getMzappExpenseReceiptBootstrap(token: string) {
  const urls = buildUrlCandidates('mzapp/expense-receipts/bootstrap')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseBootstrap
}

export async function uploadMzappExpenseReceiptImage(
  token: string,
  file: { uri: string; name: string; mimeType: string },
) {
  const urls = buildUrlCandidates('mzapp/expense-receipts/images/upload')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const preparedFile = await prepareImageUpload(file)
  const form = new FormData()
  form.append('file', { uri: preparedFile.uri, name: preparedFile.name, type: preparedFile.mimeType } as any)
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form as any }, 30000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { url: string }
}

export async function createMzappExpenseReceipt(token: string, payload: MzappExpenseReceiptCreatePayload) {
  const urls = buildUrlCandidates('mzapp/expense-receipts')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseReceiptDetail
}

export async function listMyMzappExpenseReceipts(
  token: string,
  params?: { limit?: number; offset?: number },
) {
  const urls = buildUrlCandidates('mzapp/expense-receipts/mine')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const qs = new URLSearchParams()
  if (params?.limit != null) qs.set('limit', String(params.limit))
  if (params?.offset != null) qs.set('offset', String(params.offset))
  const fullUrls = urls.map((url) => (qs.size ? `${url}?${qs.toString()}` : url))
  let lastRes: Response | null = null
  for (const url of fullUrls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { items: MzappExpenseReceiptRecord[]; total: number }
}

export async function getMyMzappExpenseReceipt(token: string, id: string) {
  const urls = buildUrlCandidates(`mzapp/expense-receipts/mine/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseReceiptDetail
}

export async function updateMyMzappExpenseReceipt(
  token: string,
  id: string,
  payload: MzappExpenseReceiptUpdatePayload,
) {
  const urls = buildUrlCandidates(`mzapp/expense-receipts/mine/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      20000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as MzappExpenseReceiptDetail
}

export async function deleteMyMzappExpenseReceipt(token: string, id: string) {
  const urls = buildUrlCandidates(`mzapp/expense-receipts/mine/${encodeURIComponent(id)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: true }
}

export async function markWorkTask(
  token: string,
  taskId: string,
  params: { action: 'done' | 'defer'; photo_url?: string | null; photo_urls?: string[] | null; note?: string | null; reason?: string | null; defer_to?: string | null },
) {
  const urls = buildUrlCandidates(`mzapp/work-tasks/${encodeURIComponent(taskId)}/mark`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as any
}

export async function listDeepCleaningExecutors(token: string): Promise<Array<{ id: string; name: string }>> {
  const urls = buildUrlCandidates('deep-cleaning/executors')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let response: Response | null = null
  for (const url of urls) {
    response = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (response.status !== 404) break
  }
  if (!response?.ok) throw new Error(await parseErrorMessage(response as Response))
  const rows = await parseJsonOrThrow(response)
  if (!Array.isArray(rows)) throw new Error('清洁人员名单暂不可用')
  return rows.map((row: any) => ({ id: String(row.id || ''), name: String(row.name || row.id || '') })).filter((row) => row.id)
}

export async function checkDeepCleaningRecordCompletionAccess(token: string, propertyId: string, sourceTaskId: string, allowSelf = false,
  existingRecordId?: string | null, onExisting?: (items: Array<{id:string;areas:string[];detail:string}>) => void) {
  const unavailable = '暂时无法核实深清完工权限，照片和文字已保留，请联网后重试。'
  if (!propertyId || !sourceTaskId) throw new Error('无法确认深清对应的检查任务，照片和文字已保留。请返回原任务核对。')
  const paths = buildUrlCandidates(`deep-cleaning/record-completion-access?property_id=${encodeURIComponent(propertyId)}&source_task_id=${encodeURIComponent(sourceTaskId)}${allowSelf ? '&self_report=1' : ''}${existingRecordId ? `&existing_record_id=${encodeURIComponent(existingRecordId)}` : ''}`)
  try {
    for (const url of paths) {
      const response = await fetchWithTimeout(url, { method: 'GET', headers: { Authorization: `Bearer ${token}`, 'X-Skip-Auth-Invalidation': '1' } }, 15000)
      if (response.status === 404) continue
      if (response.status === 403) throw new ApiError('', 403, await responseErrorCode(response))
      if (!response.ok) throw await toApiErrorFromResponse(response)
      const body = await parseJsonOrThrow(response)
      if (body?.can_record_completion === true) {
        if (body.self_report === true && onExisting) onExisting((Array.isArray(body.existing) ? body.existing : []).filter((item:any) =>
          typeof item?.id === 'string' && typeof item.detail === 'string' && Array.isArray(item.areas) && item.areas.every((area:unknown) => typeof area === 'string')))
        return body.self_report === true ? 'self' as const : undefined
      }
      break
    }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      throw new Error('当前登录已失效，深清照片和文字仍保留。请用原账号重新登录后再试。')
    }
    if (error instanceof ApiError && error.code === 'deep_cleaning_action_forbidden') {
      throw new Error('当前账号不能从检查反馈直接登记深清完工。照片和文字已保留，请联系管理员或线下经理协助登记。')
    }
    if (error instanceof ApiError && error.code === 'property_feedback_source_task_forbidden') {
      throw new Error('当前账号无权从这张检查任务登记深清完工。照片和文字已保留，请核对原任务。')
    }
  }
  throw new Error(unavailable)
}

export async function getDeepCleaningRecoveryContext(token: string, recordId: string, sourceTaskId: string) {
  const urls = buildUrlCandidates(`deep-cleaning/records/${encodeURIComponent(recordId)}/recovery-context?source_task_id=${encodeURIComponent(sourceTaskId)}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let response: Response | null = null
  for (const url of urls) {
    response = await fetchWithTimeout(url, { headers: { Authorization: `Bearer ${token}` } }, 15000)
    if (response.status !== 404) break
  }
  if (!response?.ok) throw await toApiErrorFromResponse(response as Response)
  return await parseJsonOrThrow(response) as { record_id: string; source_task_id: string; owner_user_id: string; workflow_status: string; can_resume: boolean; completion_photo_urls: string[] }
}

export async function recordDeepCleaningCompletion(token: string, params: {
  recordId: string; operationId: string; assigneeId: string; propertyId: string; areas: string[]; detail: string
  beforePhotos: string[]; afterPhotos: string[]; note?: string | null
  sourceTaskId?: string | null; clientItemId?: string | null; existingRecord?: boolean; selfReport?: boolean; startedAt?: string | null; endedAt?: string | null
}) {
  const urls = buildUrlCandidates(`deep-cleaning/records/${encodeURIComponent(params.recordId)}/workflow/record_complete`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let response: Response | null = null
  for (const url of urls) {
    response = await fetchWithTimeout(url, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation_id: params.operationId, assignee_id: params.assigneeId,
        completion_photo_urls: params.afterPhotos,
        ...(params.selfReport ? {self_report:{property_id:params.propertyId,source_task_id:params.sourceTaskId},
          ...(params.existingRecord && params.beforePhotos.length ? {before_photo_urls:params.beforePhotos} : {})} : {}), completion_note: params.note || null,
        ...(params.startedAt ? { started_at: params.startedAt } : {}), ...(params.endedAt ? { ended_at: params.endedAt } : {}),
        ...(!params.existingRecord ? { initial_report: { property_id: params.propertyId, areas: params.areas, detail: params.detail, photo_urls: params.beforePhotos,
          ...(params.sourceTaskId ? { source_task_id: params.sourceTaskId } : {}), ...(params.clientItemId ? { client_item_id: params.clientItemId } : {}) } } : {}) }),
    }, 30000)
    if (response.status !== 404) break
  }
  if (!response?.ok) throw await toApiErrorFromResponse(response as Response)
  return await parseJsonOrThrow(response) as { ok: true; id: string; status: string; workflow_status: string; repair_photo_urls: string[] }
}

export async function submitDeepCleaningCompletion(
  token: string,
  params: { recordId: string; completionPhotoUrls: string[]; beforePhotoUrls?: string[]; completionNote?: string | null; operationId: string },
) {
  const recordId = String(params.recordId || '').trim()
  if (!recordId) throw new Error('缺少深清记录ID')
  const urls = buildUrlCandidates(`deep-cleaning/records/${encodeURIComponent(recordId)}/workflow/complete`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        completion_photo_urls: params.completionPhotoUrls,
        ...(params.beforePhotoUrls ? { before_photo_urls: params.beforePhotoUrls } : {}),
        completion_note: params.completionNote ?? null,
        operation_id: params.operationId,
      }),
    }, 15000)
    if (lastRes.status !== 404) break
  }
  if (!lastRes?.ok) throw new Error(await parseErrorMessage(lastRes as Response))
  return await parseJsonOrThrow(lastRes) as {
    ok: true; status: string; workflow_status: string; available_actions: string[]
    photo_urls?: string[]; repair_photo_urls?: string[]; completion_photo_urls?: string[]; completed_at?: string | null
    work_record_visible?: boolean; work_record_state?: string | null; work_record_date?: string | null
    work_record_read_only?: boolean; counts_as_active_task?: boolean
  }
}

export type MaintenanceExecutorWorkflowAction = 'executor_complete' | 'executor_unfinished'

export async function submitMaintenanceExecutorAction(
  token: string,
  params: {
    domain: 'internal' | 'external'
    recordId: string
    action: MaintenanceExecutorWorkflowAction
    completionPhotoUrls?: string[]
    completionNote?: string | null
    reason?: string | null
    operationId: string
  },
) {
  const recordId = String(params.recordId || '').trim()
  if (!recordId) throw new Error('缺少维修记录ID')
  const urls = buildUrlCandidates(`maintenance/workflow/${params.domain}/${encodeURIComponent(recordId)}/${params.action}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const body = {
    completion_photo_urls: Array.isArray(params.completionPhotoUrls) ? params.completionPhotoUrls : [],
    completion_note: String(params.completionNote || '').trim() || null,
    reason: String(params.reason || '').trim() || null,
    operation_id: String(params.operationId || '').trim(),
  }
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as {
    ok: true
    status: string
    available_actions: string[]
    completed_at?: string | null
    work_record_visible?: boolean
    work_record_state?: string | null
    work_record_date?: string | null
    work_record_read_only?: boolean
    counts_as_active_task?: boolean
  }
}

export async function appendWorkTaskCompletionPhotos(
  token: string,
  taskId: string,
  params: { photo_urls: string[] },
) {
  const urls = buildUrlCandidates(`mzapp/work-tasks/${encodeURIComponent(taskId)}/completion-photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean; completion_photo_urls: string[] }
}

export type WorkerVisitContact = { name: string; phone_au: string | null }

export type WorkerVisitContext =
  | { kind: 'internal'; scheduled_date: string | null; property: { code: string | null; address: string | null; access_guide_link: string | null; wifi_ssid: string | null; wifi_password: string | null }; cleaners: string[]; inspectors: string[]; cleaner_contacts?: WorkerVisitContact[]; inspector_contacts?: WorkerVisitContact[] }
  | { kind: 'external'; scheduled_date: string | null; address: string | null; contact_name: string | null; contact_phone: string | null; start_time: string | null; end_time: string | null }

export async function getWorkerVisitContext(token: string, taskId: string): Promise<WorkerVisitContext | null> {
  const urls = buildUrlCandidates(`mzapp/work-tasks/${encodeURIComponent(taskId)}/worker-visit-context`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  for (let index = 0; index < urls.length; index += 1) {
    const res = await fetchWithTimeout(urls[index], { method: 'GET', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }, 15000)
    if (res.status === 404 && index + 1 < urls.length) continue
    if (res.status === 403 || res.status === 404) return null
    if (!res.ok) throw await toApiErrorFromResponse(res)
    const result = await parseJsonOrThrow(res) as WorkerVisitContext
    if (result?.kind === 'external' || (result?.kind === 'internal' && result.property && Array.isArray(result.cleaners) && Array.isArray(result.inspectors))) return result
    return null
  }
  return null
}

export type WorkerCorrection = {
  revision: string
  description: string
  note: string
  before_photo_urls: string[]
  after_photo_urls: string[]
}

export type WorkerCorrectionPatch = Pick<WorkerCorrection, 'revision'> & Partial<Omit<WorkerCorrection, 'revision'>>

export async function workerCorrection(token: string, taskId: string, patch?: WorkerCorrectionPatch): Promise<WorkerCorrection | null> {
  const urls = buildUrlCandidates(`mzapp/work-tasks/${encodeURIComponent(taskId)}/worker-correction`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  for (let index = 0; index < urls.length; index += 1) {
    const res = await fetchWithTimeout(urls[index], {
      method: patch ? 'PATCH' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(patch ? { 'Content-Type': 'application/json' } : {}) },
      ...(patch ? { body: JSON.stringify(patch) } : {}),
    }, 15000)
    if (res.status === 404 && index + 1 < urls.length) continue
    if (!patch && (res.status === 403 || res.status === 404)) return null
    if (!res.ok) throw await toApiErrorFromResponse(res)
    const result = await parseJsonOrThrow(res) as WorkerCorrection
    if (typeof result?.revision !== 'string' || !result.revision || typeof result.description !== 'string' || typeof result.note !== 'string'
      || !Array.isArray(result.before_photo_urls) || !result.before_photo_urls.every((value) => typeof value === 'string')
      || !Array.isArray(result.after_photo_urls) || !result.after_photo_urls.every((value) => typeof value === 'string')) {
      throw new Error('任务编辑数据格式异常，请刷新后重试')
    }
    return result
  }
  return null
}

const repairBeforePath = (taskId: string) => `mzapp/work-tasks/${encodeURIComponent(taskId)}/repair-before-photos`

export async function canAppendRepairBeforePhoto(token: string, taskId: string): Promise<boolean> {
  const urls = buildUrlCandidates(repairBeforePath(taskId))
  for (let index = 0; index < urls.length; index += 1) {
    const res = await fetchWithTimeout(urls[index], { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' }, 12000)
    if (res.status === 404 && index + 1 < urls.length) continue
    if (!res.ok) return false
    return (await parseJsonOrThrow(res))?.can_append === true
  }
  return false
}

export type RepairBeforePhotoOrigin = { origin: 'gallery' } | {
  origin: 'camera'; captured_by_user_id: string; camera_launched_at: string; camera_returned_at: string
}

export async function appendRepairBeforePhoto(token: string, taskId: string, file: { uri: string; name: string; mimeType: string }, mediaId: string, origin: RepairBeforePhotoOrigin): Promise<string[]> {
  const urls = buildUrlCandidates(repairBeforePath(taskId))
  for (let index = 0; index < urls.length; index += 1) {
    const body = new FormData()
    body.append('media_id', mediaId)
    for (const [key, value] of Object.entries(origin)) body.append(key, value)
    body.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)
    const res = await fetchWithTimeout(urls[index], { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body }, 30000)
    if (res.status === 404 && index + 1 < urls.length) continue
    if (!res.ok) throw await toApiErrorFromResponse(res)
    const result = await parseJsonOrThrow(res) as { reference?: string; before_photo_urls?: string[] }
    if (!result?.reference?.startsWith('mzapp/worker-repair-before/') || !Array.isArray(result.before_photo_urls)
      || !result.before_photo_urls.every(value => typeof value === 'string') || !result.before_photo_urls.includes(result.reference)) {
      throw new Error('维修前照片保存未确认')
    }
    return result.before_photo_urls
  }
  throw new Error('没有可用的照片保存地址')
}

export async function uploadWorkerCorrectionPhoto(
  token: string,
  taskId: string,
  file: { uri: string; name: string; mimeType: string },
  fields: { stage: 'before' | 'after'; media_id: string } & (
    { origin: 'gallery' } | ({ origin: 'camera'; captured_by_user_id: string } & (
      { captured_at: string; camera_launched_at?: never; camera_returned_at?: never }
      | { captured_at?: string; camera_launched_at: string; camera_returned_at: string }
    ))
  ),
): Promise<string> {
  const urls = buildUrlCandidates(`mzapp/work-tasks/${encodeURIComponent(taskId)}/worker-correction/photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  for (let index = 0; index < urls.length; index += 1) {
    const body = new FormData()
    for (const [key, value] of Object.entries(fields)) body.append(key, value)
    body.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)
    const res = await fetchWithTimeout(urls[index], { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body }, 30000)
    if (res.status === 404 && index + 1 < urls.length) continue
    if (!res.ok) throw await toApiErrorFromResponse(res)
    const result = await parseJsonOrThrow(res) as { reference?: string }
    if (typeof result?.reference !== 'string' || !result.reference) throw new Error('照片上传未返回可用引用')
    return result.reference
  }
  throw new Error('没有可用的照片上传地址')
}

export async function updateWorkTaskPhotos(
  token: string,
  taskId: string,
  params: { photo_urls: string[] },
) {
  const urls = buildUrlCandidates(`mzapp/work-tasks/${encodeURIComponent(taskId)}/photos`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(
      url,
      { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(params) },
      15000,
    )
    if (lastRes.status !== 404) break
  }
  const res = lastRes as Response
  if (!res.ok) throw new Error(await parseErrorMessage(res))
  return (await parseJsonOrThrow(res)) as { ok: boolean; photo_urls: string[] }
}

export type WorkerIntakeCategory = 'maintenance' | 'deep_cleaning'
export type WorkerIntakeIssue = {
  id: string; title: string; description_preview?: string | null; category?: WorkerIntakeCategory; area: string | null; date: string | null;
  status: string; action: 'complete' | 'supplement' | 'view'; ownership?: 'mine' | 'colleague'; batch_completion_allowed?: true
}
export type WorkerDeepCleanIntakeProperty = { id: string; code: string; assigned_tasks: WorkerIntakeIssue[]; issues_truncated?: boolean }
export type WorkerDeepCleanIntakeItem =
  | { item_id: string; category: WorkerIntakeCategory; related_decision: 'new_work'; area: string; description: string; note: string; before_photo_urls: string[]; after_photo_urls: string[] }
  | { item_id: string; category: 'deep_cleaning'; related_decision: 'complete_original'; work_task_id: string; note?: string; before_photo_urls?: string[]; after_photo_urls: string[] }
  | { item_id: string; category: 'maintenance'; related_decision: 'complete_original'; work_task_id: string; note?: string; after_photo_urls: string[] }
export type WorkerDeepCleanIntakeReceipt = { item_id: string; category: WorkerIntakeCategory; record_id: string; task_id: string; status: 'pending_review' }

async function workerIntakeRequest(token: string, route: string, init: RequestInit, timeout: number) {
  const urls = buildUrlCandidates(`mzapp/worker-deep-clean-intake${route}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  for (let index = 0; index < urls.length; index += 1) {
    const res = await fetchWithTimeout(urls[index], { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }, timeout)
    if (res.status === 404 && index + 1 < urls.length) continue
    if (!res.ok) throw await toApiErrorFromResponse(res)
    return await parseJsonOrThrow(res)
  }
  throw new Error('没有可用的任务服务地址')
}

export async function searchWorkerDeepCleanIntake(token: string, query: string) {
  const result = await workerIntakeRequest(token, `/options?q=${encodeURIComponent(query)}`, { method: 'GET', cache: 'no-store' }, 15000)
  if (!Array.isArray(result?.properties)) throw new Error('房源数据暂不可用')
  return result.properties as WorkerDeepCleanIntakeProperty[]
}

export async function searchWorkerIntakeRooms(token: string, query: string) {
  const result = await workerIntakeRequest(token, `/options?q=${encodeURIComponent(query)}&room_only=1`, { method: 'GET', cache: 'no-store' }, 15000)
  if (!Array.isArray(result?.properties)) throw new Error('房源数据暂不可用')
  return result.properties.flatMap((room: any) => typeof room?.id === 'string' && room.id && typeof room.code === 'string' && room.code
    ? [{ id: room.id, code: room.code }] : []) as Pick<WorkerDeepCleanIntakeProperty, 'id' | 'code'>[]
}

export async function loadWorkerIntakeRoomIssues(token: string, propertyId: string) {
  const result = await workerIntakeRequest(token, `/issues?property_id=${encodeURIComponent(propertyId)}`, { method: 'GET', cache: 'no-store' }, 15000)
  if (result?.id !== propertyId || typeof result.code !== 'string' || !Array.isArray(result.assigned_tasks)) {
    throw new Error('未获得该房源的问题记录')
  }
  return result as WorkerDeepCleanIntakeProperty
}

export async function uploadWorkerIntakePhoto(token: string, file: { uri: string; name: string; mimeType: string }, fields: {
  property_id: string; visit_id: string; item_id: string; media_id: string; stage: 'before' | 'after'
} & WorkerIntakeIssuePhotoOrigin) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.append(key, value)
  body.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)
  const result = await workerIntakeRequest(token, '/photos', { method: 'POST', body }, 30000)
  if (typeof result?.reference !== 'string' || !result.reference) throw new Error('未获得照片引用')
  return result.reference as string
}

export type WorkerIntakeIssueBeforePhoto = { id: string; url: string }
export type WorkerIntakeIssueDetail = { id: string; description: string | null; before_photos: WorkerIntakeIssueBeforePhoto[] }
const workerIssueBeforeUri = (taskId: string, propertyId: string, photoId: string) =>
  `/mzapp/worker-deep-clean-intake/issues/${encodeURIComponent(taskId)}/before-photos/${photoId}?property_id=${encodeURIComponent(propertyId)}`

export async function loadWorkerIntakeIssueDetail(token: string, taskId: string, propertyId: string): Promise<WorkerIntakeIssueDetail> {
  const result = await workerIntakeRequest(token, `/issues/${encodeURIComponent(taskId)}/detail?property_id=${encodeURIComponent(propertyId)}`, { method: 'GET', cache: 'no-store' }, 15000)
  if (result?.id !== taskId || (result.description !== null && typeof result.description !== 'string') || !Array.isArray(result.before_photos)
    || result.before_photos.length > 32 || result.before_photos.some((photo: any) => typeof photo?.id !== 'string'
      || !/^[a-f0-9]{64}$/.test(photo.id) || photo.url !== workerIssueBeforeUri(taskId, propertyId, photo.id))) {
    throw new Error('未获得该问题的原始内容')
  }
  return { id: taskId, description: result.description, before_photos: result.before_photos.map(({ id, url }: WorkerIntakeIssueBeforePhoto) => ({ id, url })) }
}

function parseWorkerIssueImageLocation(value: string) {
  // RN's stock URL implementation preserves the native-reported spelling rather
  // than normalizing every component. Parse the small allowed URL form explicitly.
  const parts = /^(https?):\/\/([a-z0-9.-]+(?::[0-9]{1,5})?|\[[0-9a-f:]+\](?::[0-9]{1,5})?)(\/[^?#]+)\?([^?#]+)$/i.exec(value)
  if (!parts) return null
  try {
    const segments = parts[3].slice(1).split('/').map(segment => decodeURIComponent(segment))
    if (segments.some(segment => !segment || segment === '.' || segment === '..' || /[\\/%?#\s\x00-\x1f\x7f]/.test(segment))) return null
    // The issued media link has exactly one property_id. Enforce the same
    // parameter name and value; reject duplicate, extra and malformed queries.
    const query = /^property_id=([^&=]+)$/.exec(parts[4])
    if (!query) return null
    const propertyId = decodeURIComponent(query[1])
    if (!propertyId || /[\\/%?#&=+\s\x00-\x1f\x7f]/.test(propertyId)) return null
    return [parts[1].toLowerCase(), parts[2].toLowerCase(), segments, propertyId]
  } catch {
    return null
  }
}

function matchesWorkerIssueImageLocation(expected: string, actual: string) {
  const left = parseWorkerIssueImageLocation(expected)
  const right = parseWorkerIssueImageLocation(actual)
  return !!left && !!right && JSON.stringify(left) === JSON.stringify(right)
}

export async function loadWorkerIntakeIssueBeforeImage(token: string, taskId: string, propertyId: string, photo: WorkerIntakeIssueBeforePhoto) {
  if (!/^[a-f0-9]{64}$/.test(photo.id) || photo.url !== workerIssueBeforeUri(taskId, propertyId, photo.id)) throw new Error('照片范围不匹配')
  // Access is evaluated for every viewing session. Do not use the generic proxy, file cache,
  // user-provided absolute URLs or URL fallbacks for cross-staff original issue media.
  const [uri] = buildUrlCandidates(photo.url)
  if (!uri || !/^https?:\/\//i.test(uri)) throw new Error('照片地址暂不可用')
  const response = await fetchWithTimeout(uri, {
    method: 'GET', redirect: 'error', headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-store, no-cache' },
  }, 15000, true)
  if (!response.ok) throw await toApiErrorFromResponse(response)
  if (response.redirected || !response.url || !matchesWorkerIssueImageLocation(uri, response.url)) throw new Error('照片响应位置不匹配')
  if (!/^image\/jpeg(?:;|$)/i.test(response.headers.get('Content-Type') || '')) throw new Error('照片响应类型无效')
  const declared = Number(response.headers.get('Content-Length') || 0)
  if (declared > 2_000_000) throw new Error('照片缩略图过大')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length < 4 || bytes.length > 2_000_000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) {
    throw new Error('照片缩略图无效')
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const parts: string[] = []
  let chunk = ''
  for (let idx = 0; idx < bytes.length; idx += 3) {
    const last = idx + 1 >= bytes.length, penultimate = idx + 2 >= bytes.length
    const triplet = (bytes[idx] << 16) | (!last ? bytes[idx + 1] << 8 : 0) | (!penultimate ? bytes[idx + 2] : 0)
    chunk += alphabet[triplet >>> 18] + alphabet[(triplet >>> 12) & 63] + (last ? '=' : alphabet[(triplet >>> 6) & 63]) + (penultimate ? '=' : alphabet[triplet & 63])
    if (chunk.length >= 8192) { parts.push(chunk); chunk = '' }
  }
  return 'data:image/jpeg;base64,' + parts.join('') + chunk
}

export type WorkerIntakeIssuePhotoOrigin = { origin: 'gallery' } | {
  origin: 'camera'; captured_by_user_id: string; camera_launched_at: string; camera_returned_at: string
}

export async function uploadWorkerIntakeIssuePhoto(token: string, taskId: string, file: { uri: string; name: string; mimeType: string }, fields: {
  property_id: string; supplement_id: string; media_id: string
} & WorkerIntakeIssuePhotoOrigin) {
  const body = new FormData()
  for (const [key, value] of Object.entries(fields)) body.append(key, value)
  body.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)
  const result = await workerIntakeRequest(token, `/issues/${encodeURIComponent(taskId)}/photos`, { method: 'POST', body }, 30000)
  if (typeof result?.reference !== 'string' || !result.reference) throw new Error('未获得照片引用')
  return result.reference as string
}

export async function submitWorkerIntakeIssueSupplement(token: string, taskId: string, payload: {
  property_id: string; supplement_id: string; note?: string; after_photo_urls?: string[]
}) {
  const result = await workerIntakeRequest(token, `/issues/${encodeURIComponent(taskId)}/supplements`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }, 30000)
  if (result?.supplement_id !== payload.supplement_id || result?.task_id !== taskId || result?.status !== 'saved') {
    throw new Error('暂时无法确认保存结果，请重试同一份补充。')
  }
  return result as { supplement_id: string; task_id: string; status: 'saved' }
}

export async function submitWorkerDeepCleanIntake(token: string, payload: { property_id: string; visit_id: string; items: WorkerDeepCleanIntakeItem[] }) {
  const result = await workerIntakeRequest(token, '', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }, 30000)
  const receipts = result?.items
  if (!Array.isArray(receipts) || receipts.length !== payload.items.length || payload.items.some((item) =>
    receipts.filter((r: WorkerDeepCleanIntakeReceipt) => r?.item_id === item.item_id && (r.category ?? 'deep_cleaning') === item.category && !!r.record_id && !!r.task_id && (item.related_decision !== 'complete_original' || r.task_id === item.work_task_id) && r.status === 'pending_review').length !== 1)) {
    throw new Error('提交结果暂不能确认，请重试同一份填报')
  }
  return receipts.map((r: WorkerDeepCleanIntakeReceipt) => ({ ...r, category: r.category ?? 'deep_cleaning' })) as WorkerDeepCleanIntakeReceipt[]
}

type FieldReplenishmentContext = { propertyId: string; sourceTaskId: string; itemName: string }
export type FieldReplenishmentAccess = {
  existing_work_task_id: string | null
  blocked_by_existing: boolean
  existing_quantity: number | null
}

export async function getFieldReplenishmentAccess(token: string, fields: FieldReplenishmentContext): Promise<FieldReplenishmentAccess> {
  const query = new URLSearchParams({
    property_id: fields.propertyId, source_task_id: fields.sourceTaskId, item_name: fields.itemName.trim(),
  })
  const urls = buildUrlCandidates(`mzapp/field-replenishments?${query.toString()}`)
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, { method: 'GET', headers: authenticatedHeaders(token, { skipAuthInvalidation: true }) }, 15000)
    if (lastRes.status !== 404) break
  }
  if (!lastRes?.ok) throw await toApiErrorFromResponse(lastRes as Response)
  const data = await parseJsonOrThrow(lastRes)
  if (typeof data?.blocked_by_existing !== 'boolean'
    || !(data.existing_work_task_id === null || typeof data.existing_work_task_id === 'string')
    || !(data.existing_quantity === null || typeof data.existing_quantity === 'number')) {
    throw new Error('暂时无法核实补充记录，请保留草稿后重试')
  }
  return data
}

export async function createFieldReplenishment(
  token: string,
  fields: FieldReplenishmentContext & { quantity: number; note?: string; operationId: string },
  file: { uri: string; name: string; mimeType: string },
): Promise<{ id: string; status: 'replaced' }> {
  const urls = buildUrlCandidates('mzapp/field-replenishments')
  if (!urls.length) throw new Error('后端地址未配置（EXPO_PUBLIC_API_BASE_URL）')
  const form = new FormData()
  form.append('property_id', fields.propertyId)
  form.append('source_task_id', fields.sourceTaskId)
  form.append('item_name', fields.itemName.trim())
  form.append('quantity', String(fields.quantity))
  if (fields.note?.trim()) form.append('note', fields.note.trim())
  form.append('operation_id', fields.operationId)
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any)
  let lastRes: Response | null = null
  for (const url of urls) {
    lastRes = await fetchWithTimeout(url, {
      method: 'POST', headers: authenticatedHeaders(token, { skipAuthInvalidation: true }), body: form,
    }, 30000)
    if (lastRes.status !== 404) break
  }
  if (!lastRes?.ok) throw await toApiErrorFromResponse(lastRes as Response)
  const data = await parseJsonOrThrow(lastRes)
  if (data?.status !== 'replaced' || typeof data.id !== 'string' || !data.id.trim()) {
    throw new Error('补充记录回执不完整，请保留草稿和提交编号后重试')
  }
  return data
}
