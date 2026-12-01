import { workerCameraCaptureEvidence } from './trustedCameraCapture'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from './mediaCaptureIdentity'

export type CameraCaptureWindow = { launchedAt: string; returnedAt: string }
const knownIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
export function validCameraCaptureWindow(value: unknown): value is CameraCaptureWindow {
  const window = value as CameraCaptureWindow | undefined
  if (!window || typeof window.launchedAt !== 'string' || typeof window.returnedAt !== 'string'
    || !knownIso.test(window.launchedAt) || !knownIso.test(window.returnedAt)) return false
  const launched = Date.parse(window.launchedAt), returned = Date.parse(window.returnedAt)
  return Number.isFinite(launched) && Number.isFinite(returned)
    && new Date(launched).toISOString() === window.launchedAt && new Date(returned).toISOString() === window.returnedAt
    && returned >= launched && returned - launched <= 30 * 60_000
}

export type CorrectionSide = 'before' | 'after'
export type CorrectionPhoto = { reference: string } | {
  localUri: string; name: string; mimeType: string; capturedAt: string | null;
  mediaId: string; stage: CorrectionSide; captureEvidence?: typeof workerCameraCaptureEvidence; cameraWindow?: CameraCaptureWindow; reference?: string
}
export type CorrectionForm = { description: string; note: string; before: CorrectionPhoto[]; after: CorrectionPhoto[] }
export type CorrectionPickerIntent = { stage: CorrectionSide; slot: number; origin: 'camera' | 'library'; mediaId: string }
export type CorrectionDraft = { actorId: string; taskId: string; revision: string; form: CorrectionForm; pending?: CorrectionPickerIntent }
type Scope = { token: string; actorId: string; taskId: string }
const tailByTask = new Map<string, Promise<unknown>>()
const mediaIdPattern = /^[0-9a-f-]{36}$/
const mediaUriPattern = /^file:\/\/[^?#]*\/mzstay-worker-correction\/(before|after)-[^/?#]+$/

function runScoped<T>(scope: Scope, run: (key: string) => Promise<T>): Promise<T> {
  const key = `worker-correction.v1:${encodeURIComponent(scope.taskId)}`
  const lock = `${encodeURIComponent(scope.actorId)}:${key}`
  const next = (tailByTask.get(lock) || Promise.resolve()).catch(() => null).then(async () => {
    assertMediaCaptureSession(scope.token, scope.actorId)
    const value = await run(key)
    assertMediaCaptureSession(scope.token, scope.actorId)
    return value
  })
  tailByTask.set(lock, next)
  void next.finally(() => { if (tailByTask.get(lock) === next) tailByTask.delete(lock) }).catch(() => null)
  return next
}

const safeText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
function validDraft(value: unknown, scope: Scope): value is CorrectionDraft {
  const d = value as CorrectionDraft | null
  if (!d || d.actorId !== scope.actorId || d.taskId !== scope.taskId || !d.revision || !safeText(d.revision, 128)
    || !d.form || !safeText(d.form.description, 2500) || !safeText(d.form.note, 2500)) return false
  for (const stage of ['before', 'after'] as const) {
    const items = d.form[stage]
    if (!Array.isArray(items) || items.length > 16) return false
    for (const item of items) {
      if (!item || typeof item !== 'object') return false
      if ('localUri' in item) {
        if (!mediaUriPattern.test(item.localUri) || item.localUri.match(mediaUriPattern)?.[1] !== stage
          || item.stage !== stage || !mediaIdPattern.test(item.mediaId)
          || !safeText(item.name, 255) || !safeText(item.mimeType, 100)
          || !(item.capturedAt === null || safeText(item.capturedAt, 80))
          || (item.cameraWindow !== undefined && !validCameraCaptureWindow(item.cameraWindow))
          || (item.captureEvidence !== undefined && (item.captureEvidence !== workerCameraCaptureEvidence || !item.capturedAt))
          || (item.reference !== undefined && (!item.reference || !safeText(item.reference, 2400)))) return false
      } else if (!item.reference || !safeText(item.reference, 2400)) return false
    }
  }
  if (d.pending) {
    const { stage, slot, origin, mediaId } = d.pending
    if ((stage !== 'before' && stage !== 'after') || (origin !== 'camera' && origin !== 'library')
      || !Number.isInteger(slot) || slot < 0 || slot > d.form[stage].length || slot >= 16
      || !mediaIdPattern.test(mediaId)) return false
  }
  return true
}

export const loadCorrectionDraft = (scope: Scope) => runScoped(scope, async (key) => {
  const value = await getOwnedMediaJson<unknown>(key)
  return validDraft(value, scope) ? value : null
})
export const saveCorrectionDraft = (scope: Scope, value: CorrectionDraft) => runScoped(scope, async (key) => {
  if (!validDraft(value, scope)) throw new Error('WORKER_CORRECTION_DRAFT_INVALID')
  await setOwnedMediaJson(key, value)
})
export const removeCorrectionDraft = (scope: Scope) => runScoped(scope, removeOwnedMediaJson)
