import React from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react-native'
import * as ImagePicker from 'expo-image-picker'
import { appendRepairBeforePhoto, canAppendRepairBeforePhoto } from '../../lib/api'
import { assertMediaCaptureSession, getOwnedMediaJson, removeOwnedMediaJson, setOwnedMediaJson } from '../../lib/mediaCaptureIdentity'
import { draftFileExists, persistDraftMedia } from '../../lib/localMediaDrafts'
import RepairBeforeGallery from './RepairBeforeGallery'

jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(), launchCameraAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() }))
jest.mock('../../lib/api', () => ({ appendRepairBeforePhoto: jest.fn(), canAppendRepairBeforePhoto: jest.fn() }))
jest.mock('../../lib/mediaCaptureIdentity', () => ({
  assertMediaCaptureSession: jest.fn(), getOwnedMediaJson: jest.fn(), removeOwnedMediaJson: jest.fn(), setOwnedMediaJson: jest.fn(),
}))
jest.mock('../../lib/localMediaDrafts', () => ({
  deleteDraftMedia: jest.fn(), draftFileExists: jest.fn(), draftMimeTypeFrom: () => 'image/jpeg', persistDraftMedia: jest.fn(),
}))
beforeEach(() => {
  jest.resetAllMocks()
  jest.mocked(canAppendRepairBeforePhoto).mockResolvedValue(true)
  jest.mocked(draftFileExists).mockReturnValue(true)
  jest.mocked(ImagePicker.requestCameraPermissionsAsync).mockResolvedValue({ granted: true } as any)
})
const uri = 'file:///tmp/mzstay-repair-before/before-a.jpg'
const taskId = 'external_maintenance_orders:a'
const picker = jest.mocked(ImagePicker.launchImageLibraryAsync)
const append = jest.mocked(appendRepairBeforePhoto)
const onSaved = jest.fn()

test('no affordance while assignment authorization is denied', async () => {
  jest.mocked(canAppendRepairBeforePhoto).mockResolvedValue(false)
  const ui = render(<RepairBeforeGallery token="auth" userId="worker" taskId={taskId} onSaved={onSaved} />)
  await waitFor(() => expect(canAppendRepairBeforePhoto).toHaveBeenCalled())
  expect(ui.queryByTestId('repair-before-gallery')).toBeNull()
  expect(getOwnedMediaJson).not.toHaveBeenCalled()
})

test('persists same gallery bytes and immutable operation on unknown response and reopen', async () => {
  picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/asset.jpg', width: 30, height: 30 }] })
  jest.mocked(persistDraftMedia).mockReturnValue(uri)
  append.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(['old', 'new'])
  const ui = render(<RepairBeforeGallery token="auth" userId="worker" taskId={taskId} onSaved={onSaved} />)
  fireEvent.press(await ui.findByTestId('repair-before-gallery'))
  await ui.findByText('暂未确认保存，照片保留，可重试。')
  const persisted = jest.mocked(setOwnedMediaJson).mock.calls[0][1]
  expect(removeOwnedMediaJson).not.toHaveBeenCalled()
  ui.unmount()

  jest.mocked(getOwnedMediaJson).mockResolvedValue(persisted)
  const reopened = render(<RepairBeforeGallery token="auth" userId="worker" taskId={taskId} onSaved={onSaved} />)
  fireEvent.press(await reopened.findByLabelText('重试补传维修前照片'))
  await reopened.findByText('已补传维修前照片。')
  expect(append.mock.calls[0]).toEqual(append.mock.calls[1])
  expect(picker).toHaveBeenCalledTimes(1)
  expect(onSaved).toHaveBeenCalledWith(['old', 'new'])
  expect(removeOwnedMediaJson).toHaveBeenCalledTimes(1)
})

test('contact/account changes do not submit the old picker result', async () => {
  let resolve!: (v: ImagePicker.ImagePickerResult) => void
  picker.mockReturnValueOnce(new Promise(r => { resolve = r }))
  const ui = render(<RepairBeforeGallery token="auth" userId="worker" taskId={taskId} onSaved={onSaved} />)
  fireEvent.press(await ui.findByTestId('repair-before-gallery'))
  ui.rerender(<RepairBeforeGallery token="different" userId="new-worker" taskId={taskId} onSaved={onSaved} />)
  jest.mocked(assertMediaCaptureSession).mockImplementation((token) => {
    if (token === 'auth') throw new Error('wrong actor')
    return token
  })
  resolve({ canceled: false, assets: [{ uri: 'file:///tmp/asset.jpg', width: 30, height: 30 }] })
  await waitFor(() => expect(canAppendRepairBeforePhoto).toHaveBeenCalledTimes(2))
  expect(append).not.toHaveBeenCalled()
  expect(setOwnedMediaJson).not.toHaveBeenCalled()
})

test('both photo source controls match, and an unverified camera result enables a fresh gallery selection without relabeling', async () => {
  const capture = jest.mocked(ImagePicker.launchCameraAsync)
  capture.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/capture.jpg', width: 30, height: 30 }] })
  picker.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/album.jpg', width: 30, height: 30 }] })
  jest.mocked(persistDraftMedia).mockReturnValue(uri)
  append.mockRejectedValueOnce(Object.assign(new Error('cannot verify'), { code: 'repair_before_shutter_time_unverified' })).mockResolvedValueOnce(['new'])
  const ui = render(<RepairBeforeGallery token="auth" userId="worker" taskId={taskId} onSaved={onSaved} />)
  const camera = await ui.findByText('拍照')
  expect(camera).toBeTruthy()
  expect(ui.getByText('相册')).toBeTruthy()
  expect(ui.getByTestId('repair-before-camera').props.style).toEqual(ui.getByTestId('repair-before-gallery').props.style)
  fireEvent.press(ui.getByTestId('repair-before-camera'))
  await ui.findByText(/未能确认实际拍摄时间/)
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({ exif: true, quality: 1 }))
  expect(append.mock.calls[0][4]).toMatchObject({ origin: 'camera', captured_by_user_id: 'worker', camera_launched_at: expect.any(String), camera_returned_at: expect.any(String) })
  expect(onSaved).not.toHaveBeenCalled()
  fireEvent.press(ui.getByTestId('repair-before-gallery'))
  await ui.findByText('已补传维修前照片。')
  expect(append.mock.calls[1][4]).toEqual({ origin: 'gallery' })
  expect(append.mock.calls[1][3]).not.toEqual(append.mock.calls[0][3])
})

test('restored camera retry preserves its launch/return evidence and does not reopen camera', async () => {
  const cameraWindow = { launchedAt: '2026-11-23T10:10:00.000Z', returnedAt: '2026-11-23T10:10:20.000Z' }
  const mediaId = '11111111-1111-4111-8111-111111111111'
  jest.mocked(getOwnedMediaJson).mockResolvedValue({ actorId: 'worker', taskId, uri, name: 'x.jpg', mimeType: 'image/jpeg', mediaId, origin: 'camera', cameraWindow })
  append.mockResolvedValueOnce(['saved'])
  const ui = render(<RepairBeforeGallery token="auth" userId="worker" taskId={taskId} onSaved={onSaved} />)
  fireEvent.press(await ui.findByLabelText('重试拍照补传维修前照片'))
  await ui.findByText('已补传维修前照片。')
  expect(ImagePicker.launchCameraAsync).not.toHaveBeenCalled()
  expect(append.mock.calls[0][3]).toEqual(mediaId)
  expect(append.mock.calls[0][4]).toEqual({ origin: 'camera', captured_by_user_id: 'worker', camera_launched_at: cameraWindow.launchedAt, camera_returned_at: cameraWindow.returnedAt })
})
