import React, { useEffect, useMemo, useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { getContactsSnapshot, subscribeContactsSnapshot } from '../../lib/contactsStore'
import { copyContactNumber, openContactDialer } from '../../lib/contactDialer'
import { hairline, moderateScale } from '../../lib/scale'
import type { ContactsStackParamList } from '../../navigation/RootNavigator'
import { layoutTokens } from '../../lib/theme'
import { useI18n } from '../../lib/i18n'
import AppButton from '../../components/ui/AppButton'

type Props = NativeStackScreenProps<ContactsStackParamList, 'ContactDetail'>

function initials(name: string) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/g)
    .filter(Boolean)
  const a = (parts[0] || '?')[0] || '?'
  const b = parts.length > 1 ? (parts[parts.length - 1] || '')[0] || '' : ''
  return `${a}${b}`.toUpperCase()
}

export default function ContactDetailScreen(props: Props) {
  const { t } = useI18n()
  const [snap, setSnap] = useState(() => getContactsSnapshot())
  useEffect(() => subscribeContactsSnapshot(() => setSnap(getContactsSnapshot())), [])
  const contact = useMemo(() => snap.items.find(c => c.id === props.route.params.id) || null, [props.route.params.id, snap.items])
  const effective = contact

  if (!effective) {
    return (
      <View style={styles.page}>
        <Text style={styles.title}>Not found</Text>
      </View>
    )
  }

  return (
    <View style={styles.page}>
      <View style={styles.card}>
        <View style={styles.row}>
          {effective.avatar_url ? (
            <Image source={{ uri: effective.avatar_url }} style={styles.avatarImg} />
          ) : (
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(effective.name)}</Text>
            </View>
          )}
          <View style={styles.main}>
            <Text style={styles.name} numberOfLines={2}>{effective.name}</Text>
            {effective.source === 'system' ? <Text style={styles.meta} numberOfLines={2}>{`${effective.username || ''}${effective.role ? ` · ${effective.role}` : ''}`}</Text> : null}
          </View>
        </View>

        <View style={styles.line} />

        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>澳洲手机号</Text>
          <Text style={styles.infoValue} numberOfLines={2}>{effective.phone_au || '-'}</Text>
          {effective.phone_au?.trim() ? (
            <AppButton
              label={t('contacts_copy_number')}
              testID="copy-contact"
              tone="outline"
              style={styles.copyBtn}
              onPress={() => copyContactNumber(effective.phone_au, {
                success: t('contacts_number_copied'),
                failure: t('contacts_copy_failed'),
              })}
            />
          ) : null}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="call-contact" onPress={() => openContactDialer(effective.phone_au)} style={({ pressed }) => [styles.callBtn, pressed ? styles.pressed : null]}>
          <Ionicons name="call" size={moderateScale(18)} color="#FFFFFF" />
          <Text style={styles.callText}>Call</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 16, backgroundColor: '#F6F7FB' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: hairline(),
    borderColor: '#EEF0F6',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  main: { flex: 1, minWidth: 0 },
  avatar: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: { width: 60, height: 60, borderRadius: 30, backgroundColor: '#DBEAFE' },
  avatarText: { color: '#1D4ED8', fontWeight: '900', fontSize: 18 },
  name: { fontSize: 18, fontWeight: '900', color: '#111827' },
  meta: { marginTop: 6, color: '#6B7280', fontWeight: '700' },
  line: { marginTop: 14, height: hairline(), backgroundColor: '#EEF0F6' },
  infoRow: { marginTop: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  infoLabel: { color: '#9CA3AF', fontWeight: '900' },
  infoValue: { flexShrink: 1, color: '#111827', fontWeight: '900', textAlign: 'right' },
  copyBtn: { minWidth: layoutTokens.button.iconTouchSize },
  callBtn: {
    marginTop: 14,
    backgroundColor: '#2563EB',
    borderRadius: 14,
    minHeight: layoutTokens.button.height,
    paddingVertical: 0,
    paddingHorizontal: layoutTokens.button.horizontalPadding,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pressed: { opacity: 0.92 },
  callText: { color: '#FFFFFF', fontWeight: '900', fontSize: 15, textAlign: 'center' },
  title: { fontSize: 16, fontWeight: '800', color: '#111827' },
})
