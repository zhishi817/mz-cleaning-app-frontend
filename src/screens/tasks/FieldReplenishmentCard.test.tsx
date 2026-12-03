import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import FieldReplenishmentCard from './FieldReplenishmentCard'

jest.mock('../../lib/api', () => ({
  getFieldReplenishmentAccess: jest.fn(), createFieldReplenishment: jest.fn(),
}))
jest.mock('../../lib/localMediaDrafts', () => ({
  draftFileExists: jest.fn(() => true), draftMimeTypeFrom: jest.fn(() => 'image/jpeg'),
  persistDraftMedia: jest.fn(() => 'file:///fixture.jpg'),
}))
jest.mock('../../lib/mediaCaptureIdentity', () => ({
  assertMediaCaptureSession: jest.fn(), getOwnedMediaJson: jest.fn(async () => null),
  setOwnedMediaJson: jest.fn(), removeOwnedMediaJson: jest.fn(),
}))
const scope = { token: 'fixture', actorId: 'actor', propertyId: 'p1', sourceTaskId: 'work_task:own' }
const api = require('../../lib/api')
const local = require('../../lib/mediaCaptureIdentity')
beforeEach(() => jest.clearAllMocks())

async function open() {
  const onOpenOriginal = jest.fn()
  const ui = render(<FieldReplenishmentCard {...scope} onOpenOriginal={onOpenOriginal} />)
  fireEvent.press(ui.getByText('登记已补日用品'))
  await waitFor(() => expect(ui.getByLabelText('补充品项')).toBeTruthy())
  fireEvent.changeText(ui.getByLabelText('补充品项'), '洗手液')
  fireEvent.changeText(ui.getByLabelText('实际数量'), '3')
  return { ui,onOpenOriginal }
}

test('uses the owned original without uploading or creating', async () => {
  api.getFieldReplenishmentAccess.mockResolvedValue({ existing_work_task_id:'restock',existing_quantity:3,blocked_by_existing:false })
  const { ui,onOpenOriginal } = await open()
  fireEvent.press(ui.getByText('核对并登记'))
  await waitFor(() => expect(ui.getByText('打开原补货任务')).toBeTruthy())
  fireEvent.press(ui.getByText('打开原补货任务'))
  expect(onOpenOriginal).toHaveBeenCalledWith('restock')
  expect(api.createFieldReplenishment).not.toHaveBeenCalled()
})

test('another or ambiguous original prevents new registration', async () => {
  api.getFieldReplenishmentAccess.mockResolvedValue({ existing_work_task_id:null,existing_quantity:null,blocked_by_existing:true })
  const { ui } = await open()
  fireEvent.press(ui.getByText('核对并登记'))
  await waitFor(() => expect(ui.getByText(/已有同品项待补记录/)).toBeTruthy())
  expect(ui.queryByText('打开原补货任务')).toBeNull()
  expect(api.createFieldReplenishment).not.toHaveBeenCalled()
})

test('same photo, actor and operation identity survive a failed request and clear only after receipt', async () => {
  api.getFieldReplenishmentAccess.mockResolvedValue({ existing_work_task_id:null,existing_quantity:null,blocked_by_existing:false })
  api.createFieldReplenishment.mockRejectedValueOnce(new Error('Network failed')).mockResolvedValueOnce({id:'r1',status:'replaced'})
  const { ui } = await open()
  fireEvent.press(ui.getByText('相册'))
  await waitFor(() => expect(ui.getByLabelText('凭证照片已保留')).toBeTruthy())
  fireEvent.press(ui.getByText('核对并登记'))
  await waitFor(() => expect(ui.getByText('重试同一登记')).toBeTruthy())
  expect(local.removeOwnedMediaJson).not.toHaveBeenCalled()
  fireEvent.press(ui.getByText('重试同一登记'))
  await waitFor(() => expect(ui.getByText('日用品补充已登记。')).toBeTruthy())
  expect(api.createFieldReplenishment).toHaveBeenCalledTimes(2)
  expect(api.createFieldReplenishment.mock.calls[0][1]).toEqual(api.createFieldReplenishment.mock.calls[1][1])
  expect(api.createFieldReplenishment.mock.calls[1][2]).toMatchObject({uri:'file:///fixture.jpg',captured_by_user_id:'actor'})
  expect(local.removeOwnedMediaJson).toHaveBeenCalledTimes(1)
})

test('a newly appeared original unlocks the draft for original navigation', async () => {
  api.getFieldReplenishmentAccess
    .mockResolvedValueOnce({ existing_work_task_id:null,existing_quantity:null,blocked_by_existing:false })
    .mockResolvedValueOnce({ existing_work_task_id:'restock-new',existing_quantity:2,blocked_by_existing:false })
  api.createFieldReplenishment.mockRejectedValueOnce(Object.assign(new Error('existing original'),{status:409,code:'field_replenishment_original_required'}))
  const { ui,onOpenOriginal } = await open()
  fireEvent.press(ui.getByText('拍照'))
  await waitFor(() => expect(ui.getByLabelText('凭证照片已保留')).toBeTruthy())
  fireEvent.press(ui.getByText('核对并登记'))
  await waitFor(() => expect(ui.getByText('打开原补货任务')).toBeTruthy())
  fireEvent.press(ui.getByText('打开原补货任务'))
  expect(onOpenOriginal).toHaveBeenCalledWith('restock-new')
  expect(ui.getByLabelText('凭证照片已保留')).toBeTruthy()
  expect(local.removeOwnedMediaJson).not.toHaveBeenCalled()
})
