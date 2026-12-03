import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { hairline, moderateScale } from '../../lib/scale'

type Props = {
  cameraId: string; libraryId: string; cameraDisabled?: boolean; libraryDisabled?: boolean
  onCamera: () => void; onLibrary: () => void; cameraLabel?: string; libraryLabel?: string
}

export default function RepairPhotoSourceButtons(props: Props) {
  const button = (kind: 'camera' | 'library') => {
    const camera = kind === 'camera'
    const disabled = camera ? props.cameraDisabled : props.libraryDisabled
    return <Pressable testID={camera ? props.cameraId : props.libraryId} accessibilityRole="button"
      accessibilityLabel={camera ? props.cameraLabel || '拍照' : props.libraryLabel || '相册'}
      disabled={disabled} onPress={camera ? props.onCamera : props.onLibrary}
      style={({ pressed }) => [styles.button, pressed ? styles.pressed : null, disabled ? styles.disabled : null]}>
      <Ionicons name={camera ? 'camera-outline' : 'images-outline'} size={moderateScale(16)} color={disabled ? '#9CA3AF' : '#2563EB'} />
      <Text style={[styles.text, disabled ? styles.textDisabled : null]}>{camera ? '拍照' : '相册'}</Text>
    </Pressable>
  }
  return <View style={styles.row}>{button('camera')}{button('library')}</View>
}

const styles = StyleSheet.create({
  row: { marginTop: 10, flexDirection: 'row', gap: 8 },
  button: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: hairline(), borderColor: '#BFDBFE', backgroundColor: '#F5F8FF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 0 },
  pressed: { opacity: 0.92 },
  disabled: { borderColor: '#E5E7EB', backgroundColor: '#F3F4F6' },
  text: { color: '#2563EB', fontSize: 12, fontWeight: '900' },
  textDisabled: { color: '#9CA3AF' },
})
