export const workerCameraCaptureEvidence = 'exif_datetime_original_offset_v1' as const

function offset(raw: string) {
  if (raw === 'Z') return 0
  const part = /^([+-])(\d{2}):?(\d{2})$/.exec(raw)
  if (!part || raw === '-00:00' || raw === '-0000') return null
  const hours = Number(part[2]), minutes = Number(part[3])
  if (minutes > 59 || hours > 14 || (hours === 14 && minutes)) return null
  return (part[1] === '-' ? -1 : 1) * (hours * 60 + minutes)
}

/**
 * A direct, live picker must report the original capture timestamp and an
 * explicit offset. Never infer the zone from the phone or substitute the JS
 * callback time, file timestamps, DateTimeDigitized, or GPS time.
 */
export function trustedCameraShutterTime(exif: Record<string, unknown> | null | undefined, launchedAt: number, returnedAt: number): string | null {
  if (!Number.isFinite(launchedAt) || !Number.isFinite(returnedAt) || returnedAt < launchedAt
    || typeof exif?.DateTimeOriginal !== 'string') return null
  const part = /^(\d{4})(?:[:\-])(\d{2})(?:[:\-])(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?\s*(Z|[+\-]\d{2}:?\d{2})?$/.exec(exif.DateTimeOriginal.trim())
  if (!part) return null
  const [year, month, day, hours, minutes, seconds] = part.slice(1, 7).map(Number)
  const inline = part[8] ? offset(part[8]) : null
  const taggedRaw = exif.OffsetTimeOriginal
  const tagged = typeof taggedRaw === 'string' ? offset(taggedRaw.trim()) : null
  if ((part[8] && inline === null) || (taggedRaw != null && tagged === null) || (inline !== null && tagged !== null && inline !== tagged)) return null
  const minutesOffset = inline ?? tagged
  if (minutesOffset === null) return null
  const subSecondsRaw = exif.SubSecTimeOriginal
  if (subSecondsRaw != null && (typeof subSecondsRaw !== 'string' || !/^\d{1,9}$/.test(subSecondsRaw.trim()))) return null
  const subSecondsTag = typeof subSecondsRaw === 'string' ? subSecondsRaw.trim() : ''
  const milli = (digits: string) => Number(digits.padEnd(3, '0').slice(0, 3))
  if (part[7] && subSecondsTag && milli(part[7]) !== milli(subSecondsTag)) return null
  const digits = part[7] || subSecondsTag
  const wallClock = Date.UTC(year, month - 1, day, hours, minutes, seconds, milli(digits))
  const wallDate = new Date(wallClock)
  if (wallDate.getUTCFullYear() !== year || wallDate.getUTCMonth() + 1 !== month || wallDate.getUTCDate() !== day
    || wallDate.getUTCHours() !== hours || wallDate.getUTCMinutes() !== minutes || wallDate.getUTCSeconds() !== seconds) return null
  const capture = wallClock - minutesOffset * 60_000
  // Seconds-only EXIF is rounded down by its producer; allow only its own
  // reported second to overlap the launch instant, not an arbitrary grace period.
  const earliest = digits ? launchedAt : Math.floor(launchedAt / 1000) * 1000
  if (capture < earliest || capture > returnedAt) return null
  return new Date(capture).toISOString()
}
