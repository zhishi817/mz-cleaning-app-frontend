import React from 'react'
import { Linking } from 'react-native'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import { getWorkerVisitContext } from '../../lib/api'
import WorkerVisitContextCard from './WorkerVisitContextCard'

jest.mock('../../lib/api', () => ({ getWorkerVisitContext: jest.fn() }))
const load = jest.mocked(getWorkerVisitContext)

beforeEach(() => load.mockReset())

test('shows only supplied internal details and explicitly identifies an unassigned role', async () => {
  load.mockResolvedValueOnce({ kind: 'internal', scheduled_date: '2026-11-22', property: {
    code: 'Test room', address: 'Test Street', admin: 'ignore this', access_guide_link: 'https://example.com/guide', wifi_ssid: 'Test WiFi', wifi_password: 'fake-network-pass',
  } as any, cleaners: ['Test cleaner'], inspectors: [] })
  const ui = render(<WorkerVisitContextCard taskId="test-task" token="test-token" focused />)
  await ui.findByText('上门信息')
  expect(ui.queryByText('Wi-Fi：Test WiFi')).toBeNull()
  fireEvent.press(ui.getByTestId('worker-visit-expand'))
  expect(ui.getByText('当天检查：未安排')).toBeTruthy()
  expect(ui.getByText('当天清洁：Test cleaner')).toBeTruthy()
  expect(ui.getByText('Wi-Fi：Test WiFi')).toBeTruthy()
  expect(ui.getByText('打开进楼／进房指南')).toBeTruthy()
  expect(ui.getByTestId('worker-visit-expand-icon')).toBeTruthy()
  expect(ui.getByTestId('visit-icon:当天清洁')).toBeTruthy()
  expect(ui.getByTestId('visit-icon:当天检查')).toBeTruthy()
  expect(ui.queryByRole('button', { name: /拨打/ })).toBeNull()
  expect(ui.queryByText('ignore this')).toBeNull()
})

test('external visit uses customer appointment fields, and loses sensitive data when screen blurs', async () => {
  load.mockResolvedValueOnce({ kind: 'external', scheduled_date: '2026-11-22', address: 'Test Street', contact_name: 'Test Person', contact_phone: '000', start_time: '10:00', end_time: '12:00' })
  const ui = render(<WorkerVisitContextCard taskId="test-task" token="test-token" focused />)
  expect(await ui.findByText('预约时间：2026-11-22 · 10:00 至 12:00')).toBeTruthy()
  expect(ui.queryByTestId('worker-visit-expand')).toBeNull()
  expect(ui.getByText('联系人：Test Person')).toBeTruthy()
  for (const label of ['上门地址', '预约时间', '联系人', '联系电话']) {
    expect(ui.getByTestId(`visit-icon:${label}`)).toBeTruthy()
  }
  expect(ui.queryByText('当天检查：未安排')).toBeNull()
  ui.rerender(<WorkerVisitContextCard taskId="test-task" token="test-token" focused={false} />)
  expect(ui.queryByText('联系人：Test Person')).toBeNull()
  expect(load).toHaveBeenCalledTimes(1)
})

test('does not surface data when the API declines authorization', async () => {
  load.mockResolvedValueOnce(null)
  const ui = render(<WorkerVisitContextCard taskId="test-task" token="test-token" focused />)
  await waitFor(() => expect(load).toHaveBeenCalledWith('test-token', 'test-task'))
  expect(ui.queryByTestId('worker-visit-context')).toBeNull()
})

test('an internal payload is never shown in external detail even if received unexpectedly', async () => {
  load.mockResolvedValueOnce({ kind: 'internal', scheduled_date: '2026-11-22', property: {
    code: 'Confidential internal', address: '', access_guide_link: '', wifi_ssid: '', wifi_password: 'fixture-secret',
  }, cleaners: [], inspectors: [] })
  const ui = render(<WorkerVisitContextCard layout="external" taskId="external-task" token="test-token" focused />)
  await waitFor(() => expect(load).toHaveBeenCalledWith('test-token','external-task'))
  expect(ui.queryByTestId('worker-visit-context')).toBeNull()
})

test('assigned contact dial action opens only the exact validated phone and vanishes after role session changes', async () => {
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined)
  const canOpen = jest.spyOn(Linking, 'canOpenURL')
  load.mockResolvedValueOnce({
    kind: 'internal', scheduled_date: '2026-11-22',
    property: { code: null, address: null, access_guide_link: null, wifi_ssid: null, wifi_password: null },
    cleaners: ['Same Name'], inspectors: ['No Number'],
    cleaner_contacts: [{ name: 'Same Name', phone_au: '+61400000111' }, { name: 'Same Name', phone_au: '+61400000222' }],
    inspector_contacts: [{ name: 'No Number', phone_au: null }, { name: 'Bad Number', phone_au: '+61400000222;123' }],
  }).mockResolvedValueOnce(null)
  const ui = render(<WorkerVisitContextCard taskId="test-task" token="test-token" focused />)
  try {
    fireEvent.press(await ui.findByRole('button', { name: '上门信息' }))
    const [first, second] = ui.getAllByRole('button', { name: '拨打当天清洁：Same Name' })
    expect(first).toBeTruthy()
    fireEvent.press(second)
    expect(openUrl).toHaveBeenCalledTimes(1)
    expect(openUrl).toHaveBeenCalledWith('tel:+61400000222')
    expect(canOpen).not.toHaveBeenCalled()
    expect(ui.queryByRole('button', { name: /拨打当天检查/ })).toBeNull()
    ui.rerender(<WorkerVisitContextCard taskId="test-task" token="changed-session" focused />)
    expect(ui.queryByRole('button', { name: /拨打/ })).toBeNull()
    await waitFor(() => expect(load).toHaveBeenCalledWith('changed-session', 'test-task'))
  } finally {
    openUrl.mockRestore()
    canOpen.mockRestore()
  }
})
