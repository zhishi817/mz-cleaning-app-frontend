import * as Clipboard from 'expo-clipboard'
import { Alert, Linking } from 'react-native'
import { normalizeAuMobile } from './phone'

export async function copyContactNumber(
  value: string | null | undefined,
  messages: { success: string; failure: string },
) {
  if (!value?.trim()) return
  try {
    if (!(await Clipboard.setStringAsync(value))) {
      Alert.alert(messages.failure)
      return
    }
  } catch {
    Alert.alert(messages.failure)
    return
  }
  Alert.alert(messages.success)
}

export async function openContactDialer(value: string | null | undefined) {
  const raw = String(value ?? '').trim()
  if (!raw) {
    Alert.alert('无法拨打', '未找到号码')
    return
  }

  // Permit phone formatting, but never transform letters, extra + signs,
  // URI parameters, or short fragments into a number to send to the dialer.
  const validInput = /^\+?[0-9\s().-]+$/.test(raw) && raw.replace(/\D/g, '').length >= 6
  const number = validInput ? normalizeAuMobile(raw) : ''
  const auGeographicOrMobile = /^\+61[23478]/.test(number)
  const obviousAuError = /^\+610/.test(number) || (auGeographicOrMobile && !/^\+61[23478][0-9]{8}$/.test(number))
  if (!/^\+[1-9][0-9]{6,14}$/.test(number) || obviousAuError) {
    Alert.alert('无法拨打', '号码格式无效')
    return
  }

  try {
    // Android package visibility can make canOpenURL false even when
    // starting the system dialer is allowed. Launch and handle real failure.
    await Linking.openURL(`tel:${number}`)
  } catch {
    Alert.alert('无法打开拨号器', '你可以复制号码，再打开手机的电话应用。', [
      { text: '取消', style: 'cancel' },
      {
        text: '复制号码',
        onPress: () => {
          void Clipboard.setStringAsync(number).catch(() => {
            Alert.alert('无法复制号码', '请手动记录联系人号码。')
          })
        },
      },
    ])
  }
}
