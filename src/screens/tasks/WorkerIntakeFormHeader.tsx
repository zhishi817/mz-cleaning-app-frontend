import React from 'react'
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import AppButton from '../../components/ui/AppButton'
import AppIconButton from '../../components/ui/AppIconButton'

export default function WorkerIntakeFormHeader({ title, disabled, onClose, onBack }: {
  title: string; disabled?: boolean; onClose: () => void; onBack?: () => void
}) {
  return <>
    {onBack ? <Pressable testID="worker-intake-back-to-issues" accessibilityRole="button" accessibilityLabel="返回问题列表"
      disabled={disabled} onPress={onBack} style={styles.backRow}>
      <Ionicons name="chevron-back" size={17} color="#2563EB" />
      <Text style={styles.backText}>返回问题列表</Text>
    </Pressable> : null}
    <View style={styles.header}>
    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    <View style={styles.controls}>
      <AppButton label="收起键盘" tone="secondary" size="compact" style={styles.keyboard} onPress={Keyboard.dismiss} />
      <AppIconButton accessibilityLabel={`关闭${title}`} disabled={disabled} onPress={onClose} visualStyle={styles.close}>
        <Ionicons name="close" size={18} color="#111827" />
      </AppIconButton>
    </View>
  </View>
  </>
}
const styles = StyleSheet.create({
  backRow: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44 },
  backText: { color: '#2563EB', fontWeight: '800', fontSize: 13 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { color: '#111827', fontWeight: '900', fontSize: 18, flex: 1, flexShrink: 1 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  keyboard: { minWidth: 74, paddingHorizontal: 8 },
  close: { backgroundColor: '#F3F4F6', borderRadius: 20 },
})
