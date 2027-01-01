import React, { useEffect, useState } from 'react'
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import AppButton from '../../components/ui/AppButton'
import { getWorkerVisitContext, type WorkerVisitContact, type WorkerVisitContext } from '../../lib/api'

type Props = { token: string; taskId: string; focused: boolean; layout?: 'internal' | 'external'; omitInternalAddress?: boolean }

function safeGuide(value: string | null) {
  const guide = value?.trim() || ''
  // App deep links and insecure URLs are not valid visit-guide destinations.
  return /^https:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(guide) ? guide : null
}

const display = (value: string | null | undefined) => value?.trim() || '未填写'
const names = (value: string[]) => value.length ? value.join('、') : '未安排'

type IconName = React.ComponentProps<typeof Ionicons>['name']
const fieldIcons: Record<string, IconName> = {
  房号: 'home-outline', 地址: 'location-outline', 安排日期: 'calendar-outline',
  上门地址: 'location-outline', 预约时间: 'calendar-outline', 联系人: 'person-outline', 联系电话: 'call-outline',
  当天清洁: 'sparkles-outline', 当天检查: 'clipboard-outline', '进楼／进房指南': 'map-outline',
  'Wi-Fi': 'wifi-outline', 'Wi-Fi 密码': 'lock-closed-outline',
}
const sectionIcons: Record<string, IconName> = {
  上门信息: 'location-outline', 维修内容: 'document-text-outline',
  维修前照片: 'images-outline', 维修后照片: 'images-outline', 任务处理: 'clipboard-outline',
}

function Field({ label, value, phone }: { label: string; value: string; phone?: string | null }) {
  const dialable = typeof phone === 'string' && /^\+61[23478]\d{8}$/.test(phone) ? phone : null
  return <View style={styles.field}>
    <View style={styles.iconTile}><Ionicons testID={`visit-icon:${label}`} accessible={false} name={fieldIcons[label] || 'information-circle-outline'} color="#2563EB" size={18} /></View>
    <Text style={styles.fieldText} selectable><Text style={styles.label}>{label}：</Text>{value}</Text>
    {dialable ? <Pressable accessibilityRole="button" accessibilityLabel={`拨打${label}：${value}`}
      style={({ pressed }) => [styles.dialButton, pressed ? styles.pressed : null]} onPress={() => {
        // Open the system dialler only; don't rely on Android package visibility probing.
        void Linking.openURL(`tel:${dialable}`).catch(() => Alert.alert('无法打开拨号', '请检查设备的拨号功能。'))
      }}><Ionicons accessible={false} name="call-outline" color="#2563EB" size={20} /></Pressable> : null}
  </View>
}

function Personnel({ label, fallback, contacts }: { label: string; fallback: string[]; contacts?: WorkerVisitContact[] }) {
  if (!Array.isArray(contacts) || !contacts.length) return <Field label={label} value={names(fallback)} />
  return <>{contacts.map((contact, index) => typeof contact?.name === 'string' && contact.name.trim()
    ? <Field key={index} label={label} value={contact.name} phone={contact.phone_au} />
    : null)}</>
}

export function RepairDetailSection({ title, children, initiallyOpen = true, testID, count, forceOpen = false }: React.PropsWithChildren<{ title: string; initiallyOpen?: boolean; testID: string; count?: number; forceOpen?: boolean }>) {
  const [open, setOpen] = useState(initiallyOpen)
  const expanded = open || forceOpen
  return <View style={styles.section}>
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded, disabled: forceOpen }} disabled={forceOpen}
      onPress={() => setOpen((value) => !value)} style={({ pressed }) => [styles.accordionRow, pressed ? styles.pressed : null]}>
      <View style={styles.sectionLabel}>
        <Ionicons testID={`${testID}-icon`} accessible={false} name={sectionIcons[title] || 'document-outline'} color="#2563EB" size={18} />
        <Text style={styles.title}>{title}{count !== undefined ? `（${count}）` : ''}</Text>
      </View>
      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} color="#6B7280" size={16} />
    </Pressable>
    {expanded ? <View style={styles.sectionBody}>{children}</View> : null}
  </View>
}

export default function WorkerVisitContextCard({ token, taskId, focused, layout, omitInternalAddress }: Props) {
  const [snapshot, setSnapshot] = useState<{ token: string; taskId: string; context: WorkerVisitContext } | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let cancelled = false
    setSnapshot(null)
    setError(false)
    if (!focused) return
    void getWorkerVisitContext(token, taskId).then((context) => {
      if (!cancelled && context) setSnapshot({ token, taskId, context })
    }).catch(() => {
      if (!cancelled) setError(true)
    })
    return () => { cancelled = true }
  }, [focused, retry, taskId, token])

  if (!focused) return null
  const context = snapshot?.taskId === taskId && snapshot?.token === token ? snapshot.context : null
  if (!context) return error ? <View style={styles.card}>
    <Text style={styles.row}>暂时无法加载上门信息。</Text>
    <AppButton label="重试" tone="outline" size="compact" onPress={() => setRetry((value) => value + 1)} />
  </View> : null

  if (layout && layout !== context.kind) return null
  if (context.kind === 'external') {
    const dateTime = [context.scheduled_date?.trim(), [context.start_time?.trim(), context.end_time?.trim()].filter(Boolean).join(' 至 ')].filter(Boolean).join(' · ')
    return <View style={styles.external} testID="worker-visit-context">
      {context.address?.trim() ? <Field label="上门地址" value={context.address} /> : null}
      {dateTime ? <Field label="预约时间" value={dateTime} /> : null}
      {context.contact_name?.trim() ? <Field label="联系人" value={context.contact_name} /> : null}
      {context.contact_phone?.trim() ? <Field label="联系电话" value={context.contact_phone} /> : null}
    </View>
  }
  return <View testID="worker-visit-context">
    <RepairDetailSection key={taskId} title="上门信息" testID="worker-visit-expand" initiallyOpen={false}>
      {!layout ? <Field label="房号" value={display(context.property.code)} /> : null}
      {!omitInternalAddress ? <Field label="地址" value={display(context.property.address)} /> : null}
      {!layout ? <Field label="安排日期" value={display(context.scheduled_date)} /> : null}
      <Personnel label="当天清洁" fallback={context.cleaners} contacts={context.cleaner_contacts} />
      <Personnel label="当天检查" fallback={context.inspectors} contacts={context.inspector_contacts} />
      {safeGuide(context.property.access_guide_link)
        ? <Pressable accessibilityRole="link" style={({ pressed }) => [styles.field, pressed ? styles.pressed : null]} onPress={() => {
          const guide = safeGuide(context.property.access_guide_link)
          if (guide) void Linking.openURL(guide).catch(() => Alert.alert('无法打开指南', '请联系派工负责人。'))
        }}>
          <View style={styles.iconTile}><Ionicons accessible={false} name="map-outline" color="#2563EB" size={18} /></View>
          <Text style={styles.guideText}>打开进楼／进房指南</Text>
          <Ionicons accessible={false} name="chevron-forward" color="#6B7280" size={16} />
        </Pressable>
        : <Field label="进楼／进房指南" value="未填写" />}
      <Field label="Wi-Fi" value={display(context.property.wifi_ssid)} />
      <Field label="Wi-Fi 密码" value={display(context.property.wifi_password)} />
    </RepairDetailSection>
  </View>
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12, gap: 7 },
  section: { borderWidth: StyleSheet.hairlineWidth, borderColor: '#E5E7EB', borderRadius: 12, backgroundColor: '#FFFFFF' },
  accordionRow: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  sectionBody: { padding: 12, paddingTop: 6, gap: 10 },
  sectionLabel: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  external: { marginTop: 14, gap: 8, paddingBottom: 6 },
  field: { flexDirection: 'row', alignItems: 'center', minHeight: 34, gap: 10 },
  fieldText: { flex: 1, color: '#374151', lineHeight: 22 },
  dialButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#EFF6FF' },
  guideText: { flex: 1, color: '#1D4ED8', fontWeight: '600', lineHeight: 22 },
  iconTile: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EFF6FF', borderRadius: 8 },
  pressed: { opacity: 0.75 },
  title: { color: '#111827', fontWeight: '700', fontSize: 15, flexShrink: 1 },
  row: { color: '#374151', lineHeight: 22 },
  label: { color: '#111827', fontWeight: '700' },
})
