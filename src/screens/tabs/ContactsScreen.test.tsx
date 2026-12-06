import React, { useLayoutEffect } from 'react'
import * as Clipboard from 'expo-clipboard'
import { Alert, Linking, Platform } from 'react-native'
import { act, render, fireEvent, waitFor } from '@testing-library/react-native'
import { I18nProvider, useI18n } from '../../lib/i18n'
import { setContactsSnapshot } from '../../lib/contactsStore'
import ContactsScreen from './ContactsScreen'
import { listUsers } from '../../lib/api'
import ContactDetailScreen from '../contacts/ContactDetailScreen'

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }))
jest.mock('../../lib/api', () => ({
  listUsers: jest.fn(async () => []),
  getMyProfile: jest.fn(async () => ({ id: 'u1', display_name: 'tester', avatar_url: null })),
}))
jest.mock('../../lib/auth', () => ({
  useAuth: () => ({ token: 'synthetic-test-token', user: { id: 'u1', username: 'tester', role: 'staff' } }),
}))

const storedNumber = '0491 570 156'
const panels = [
  { surface: 'list', call: 'call-user:u1', copy: 'copy-user:u1' },
  { surface: 'detail', call: 'call-contact', copy: 'copy-contact' },
] as const

function Localized({ locale, children }: { locale: 'zh' | 'en'; children: React.ReactNode }) {
  const { setLocale } = useI18n()
  useLayoutEffect(() => setLocale(locale), [locale, setLocale])
  return <>{children}</>
}

async function renderContact(surface: 'list' | 'detail', number: string | null, locale: 'zh' | 'en' = 'zh') {
  setContactsSnapshot({ items: [], updated_at: Date.now() })
  const navigate = jest.fn()
  const ui = render(
    <I18nProvider>
      <Localized locale={locale}>
        {surface === 'list'
          ? <ContactsScreen navigation={{ navigate } as any} route={{ key: 'k', name: 'ContactsList' }} />
          : <ContactDetailScreen navigation={{ navigate } as any} route={{ key: 'k', name: 'ContactDetail', params: { id: 'user:u1' } }} />}
      </Localized>
    </I18nProvider>,
  )
  await act(async () => {})
  act(() => {
    setContactsSnapshot({
      items: [{
        id: 'user:u1', source: 'system', name: 'tester', phone_au: number, username: 'tester', role: 'staff',
      }],
      updated_at: Date.now(),
    })
  })
  return { ...ui, navigate }
}

afterEach(() => {
  jest.clearAllMocks()
  jest.restoreAllMocks()
})

test.each(panels)('contacts $surface button launches without preflight', async ({ surface, call }) => {
  const canOpen = jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(false)
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  const ui = await renderContact(surface, storedNumber)
  fireEvent.press(await ui.findByLabelText(call))
  await waitFor(() => expect(open).toHaveBeenCalledWith('tel:+61491570156'))
  expect(canOpen).not.toHaveBeenCalled()
})

const platformPanels = [
  ...panels.map(panel => ({ ...panel, os: 'android' as const, locale: 'zh' as const, action: '复制号码', success: '号码已复制', failure: '无法复制号码' })),
  ...panels.map(panel => ({ ...panel, os: 'ios' as const, locale: 'en' as const, action: 'Copy number', success: 'Number copied', failure: 'Could not copy number' })),
]
test.each(platformPanels)('$os $surface copy is independent, exact and localized on success and failure', async ({ os, surface, copy, locale, action, success, failure }) => {
  jest.replaceProperty(Platform, 'OS', os)
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const clipboard = jest.mocked(Clipboard.setStringAsync)
  clipboard.mockReset().mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('unavailable'))
  const ui = await renderContact(surface, storedNumber, locale)
  const button = await ui.findByTestId(copy)
  expect(ui.getByRole('button', { name: action })).toBeTruthy()

  fireEvent.press(button)
  await waitFor(() => expect(alert).toHaveBeenNthCalledWith(1, success))
  expect(clipboard).toHaveBeenCalledWith(storedNumber)

  fireEvent.press(button)
  await waitFor(() => expect(alert).toHaveBeenNthCalledWith(2, failure))

  fireEvent.press(button)
  await waitFor(() => expect(alert).toHaveBeenNthCalledWith(3, failure))
  expect(clipboard).toHaveBeenCalledTimes(3)
  expect(ui.navigate).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
})

test.each(panels)('contacts $surface hides copy for a missing number', async ({ surface, call, copy }) => {
  const ui = await renderContact(surface, null)
  expect(await ui.findByLabelText(call)).toBeTruthy()
  expect(ui.queryByTestId(copy)).toBeNull()
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled()
})

test('contacts row still navigates to detail when pressed', async () => {
  const ui = await renderContact('list', storedNumber)
  fireEvent.press(await ui.findByText('tester'))
  expect(ui.navigate).toHaveBeenCalledWith('ContactDetail', { id: 'user:u1' })
})


test('directory nickname wins even for self; legacy names and username search remain available', async () => {
  setContactsSnapshot({ items: [], updated_at: Date.now() })
  jest.mocked(listUsers).mockResolvedValueOnce([
    { id: 'u1', username: 'tester', role: 'staff', display_name: 'Original', contact_nickname: ' 小王 ' },
    { id: 'u2', username: 'second-user', role: 'staff', display_name: '原显示名', contact_nickname: null },
    { id: 'u3', username: 'legacy-user', role: 'staff' },
  ])
  const ui = render(<I18nProvider><Localized locale="zh">
    <ContactsScreen navigation={{ navigate: jest.fn() } as any} route={{ key: 'k', name: 'ContactsList' }} />
  </Localized></I18nProvider>)
  expect(await ui.findByText('小王')).toBeTruthy()
  expect(ui.getByText('原显示名')).toBeTruthy()
  expect(ui.getByText('legacy-user')).toBeTruthy()
  expect(ui.queryByText('Original')).toBeNull()
  fireEvent.changeText(ui.getByPlaceholderText('搜索姓名'), 'tester')
  expect(ui.getByText('小王')).toBeTruthy()
  expect(ui.queryByText('原显示名')).toBeNull()
})
