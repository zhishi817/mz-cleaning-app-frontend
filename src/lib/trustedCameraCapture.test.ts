import { trustedCameraShutterTime } from './trustedCameraCapture'

const launch = Date.parse('2026-11-22T01:00:00.250Z')
const received = Date.parse('2026-11-22T01:00:05.222Z')

test('uses explicit original offset, preserving shutter seconds/subseconds rather than callback time', () => {
  expect(trustedCameraShutterTime({ DateTimeOriginal: '2026:11:22 12:00:02', OffsetTimeOriginal: '+11:00', SubSecTimeOriginal: '410' }, launch, received))
    .toBe('2026-11-22T01:00:02.410Z')
  expect(trustedCameraShutterTime({ DateTimeOriginal: '2026-11-22T01:00:00Z' }, launch, received))
    .toBe('2026-11-22T01:00:00.000Z')
})

test.each([
  { DateTimeOriginal: '2026:11:22 12:00:02' },
  { DateTimeOriginal: '2026:11:22 12:00:06+11:00' },
  { DateTimeOriginal: '2026:11:22 11:59:59+11:00' },
  { DateTimeOriginal: '2026:11:22 01:00:02-00:00' },
  { DateTimeOriginal: '2026:11:22 12:00:02+11:00', OffsetTimeOriginal: '+10:00' },
  { DateTimeOriginal: '2026:11:22 12:00:02+11:00', SubSecTimeOriginal: 'not-a-fraction' },
  { DateTimeOriginal: '2026:11:22 12:00:00+11:00', SubSecTimeOriginal: '005' },
  { DateTimeDigitized: '2026:11:22 12:00:00+11:00', GPSDateStamp: '2026:11:22', GPSTimeStamp: [1, 0, 0] },
])('fails closed for unqualified or inconsistent time: %o', (exif) => {
  expect(trustedCameraShutterTime(exif, launch, received)).toBeNull()
})
