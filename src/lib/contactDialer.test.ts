import * as Clipboard from 'expo-clipboard'
import { Alert, Linking } from 'react-native'
import { openContactDialer } from './contactDialer'

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }))

afterEach(() => {
  jest.clearAllMocks()
  jest.restoreAllMocks()
})

test.each([
  ['0491 570 156', '+61491570156'],
  ['(02) 5550-1234', '+61255501234'],
  ['+44 7700 900123', '+447700900123'],
])('opens a dialer directly for valid formatted numbers: %s', async (input, expected) => {
  const canOpen = jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(false)
  const launch = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openContactDialer(input)
  expect(canOpen).not.toHaveBeenCalled()
  expect(launch).toHaveBeenCalledTimes(1)
  expect(launch).toHaveBeenCalledWith(`tel:${expected}`)
  expect(alert).not.toHaveBeenCalled()
})

test.each([
  [null, '未找到号码'],
  ['   ', '未找到号码'],
  ['abc', '号码格式无效'],
  ['++61491570156', '号码格式无效'],
  ['0491570156;ext=2', '号码格式无效'],
  ['12', '号码格式无效'],
  ['0412345', '号码格式无效'],
  ['+61 0491 570 156', '号码格式无效'],
  ['+1234567890123456', '号码格式无效'],
])('does not launch a dialer or offer to copy invalid numbers: %s', async (input, message) => {
  const launch = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openContactDialer(input)
  expect(launch).not.toHaveBeenCalled()
  expect(alert).toHaveBeenCalledWith('无法拨打', message)
})

test('offers opt-in copying only when OS launch fails and reports copy failure', async () => {
  const launch = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no dialer'))
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const copy = jest.mocked(Clipboard.setStringAsync)
  copy.mockReset().mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('clipboard unavailable'))

  await openContactDialer('0491 570 156')
  expect(launch).toHaveBeenCalledWith('tel:+61491570156')
  expect(copy).not.toHaveBeenCalled()
  expect(alert.mock.calls[0][0]).toBe('无法打开拨号器')
  const buttons = alert.mock.calls[0][2] ?? []
  expect(buttons.find((button) => button.style === 'cancel')?.onPress).toBeUndefined()
  const copyButton = buttons.find((button) => button.text === '复制号码')
  expect(copyButton?.onPress).toBeDefined()
  copyButton?.onPress?.()
  expect(copy).toHaveBeenCalledWith('+61491570156')
  copyButton?.onPress?.()
  await Promise.resolve()
  expect(alert).toHaveBeenLastCalledWith('无法复制号码', '请手动记录联系人号码。')
})
