import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Image, Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import { Ionicons } from '@expo/vector-icons'
import { getMyProfile, listUsers } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { getContactsSnapshot, setContactsSnapshot, subscribeContactsSnapshot, type ContactItem } from '../../lib/contactsStore'
import { copyContactNumber, openContactDialer } from '../../lib/contactDialer'
import { hairline, moderateScale } from '../../lib/scale'
import type { ContactsStackParamList } from '../../navigation/RootNavigator'
import { useI18n } from '../../lib/i18n'
import { API_BASE_URL } from '../../config/env'
import AppIconButton from '../../components/ui/AppIconButton'

type Props = NativeStackScreenProps<ContactsStackParamList, 'ContactsList'>

function initialOf(name: string) {
  const s = String(name || '').trim()
  if (!s) return '#'
  const ch = s[0] || '#'
  const up = ch.toUpperCase()
  return /[A-Z]/.test(up) ? up : '#'
}

function initials(name: string) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/g)
    .filter(Boolean)
  const a = (parts[0] || '?')[0] || '?'
  const b = parts.length > 1 ? (parts[parts.length - 1] || '')[0] || '' : ''
  return `${a}${b}`.toUpperCase()
}

function normalizeAvatarUrl(raw: any) {
  const s = String(raw || '').trim()
  if (!s) return null
  if (/^https?:\/\//i.test(s)) return s
  if (s.startsWith('/')) {
    const base = String(API_BASE_URL || '').trim().replace(/\/+$/g, '').replace(/\/auth\/?$/g, '').replace(/\/api\/?$/g, '')
    if (!base) return null
    return `${base}${s}`
  }
  return s
}

export default function ContactsScreen(props: Props) {
  const { t } = useI18n()
  const { token } = useAuth()
  const [query, setQuery] = useState('')
  const listRef = useRef<SectionList<ContactItem>>(null)
  const [contactsSnap, setContactsSnapLocal] = useState(() => getContactsSnapshot())
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => subscribeContactsSnapshot(() => setContactsSnapLocal(getContactsSnapshot())), [])

  const refresh = useCallback(async () => {
    try {
      if (!token) {
        setLoadError(null)
        setHasLoaded(true)
        return
      }
      const [users, me] = await Promise.all([listUsers(token), getMyProfile(token).catch(() => null)])
      const myId = me?.id ? String(me.id).trim() : ''
      const myAvatar = normalizeAvatarUrl(me?.avatar_url)
      const myDisplay = String(me?.display_name || '').trim()

      const sysItems: ContactItem[] = users.map((u) => {
        const id0 = String(u.id || '').trim()
        const isMe = !!(myId && id0 && id0 === myId)
        const display = String((u as any).display_name || '').trim()
        const nickname = String(u.contact_nickname || '').trim()
        const username = String(u.username || '').trim()
        const avatar0 = normalizeAvatarUrl((u as any).avatar_url)
        const phone0 = (u as any).phone_au == null ? null : String((u as any).phone_au || '').trim() || null
        return {
          id: `user:${id0 || username || String(u.id)}`,
          source: 'system',
          name: nickname || (isMe ? (myDisplay || display) : display) || username || id0 || String(u.id),
          avatar_url: isMe ? (myAvatar || avatar0) : avatar0,
          phone_au: phone0,
          username,
          role: String(u.role || ''),
        }
      })
      const prev = getContactsSnapshot()
      const nextItems = [...prev.items.filter(x => x.source !== 'system'), ...sysItems]
      const next = { items: nextItems, updated_at: Date.now() }
      setContactsSnapshot(next)
      setContactsSnapLocal(next)
      setLoadError(null)
    } catch (e: any) {
      setLoadError(String(e?.message || '加载失败'))
    } finally {
      setHasLoaded(true)
    }
  }, [token])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (cancelled) return
      await refresh()
    })()
    return () => {
      cancelled = true
    }
  }, [refresh])

  useEffect(() => {
    const nav: any = props.navigation as any
    if (!nav || typeof nav.addListener !== 'function') return
    const unsub = nav.addListener('focus', () => {
      refresh()
    })
    return unsub
  }, [props.navigation, refresh])

  const allItems = useMemo(() => {
    return contactsSnap.items.filter(x => x.source === 'system')
  }, [contactsSnap.items])

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase()
    const filtered = q
      ? allItems.filter(c => {
          const name = String(c.name || '').toLowerCase()
          const phone = String(c.phone_au || '').toLowerCase()
          return name.includes(q) || phone.includes(q) || String(c.username || '').toLowerCase().includes(q)
        })
      : allItems
    const sorted = [...filtered].sort((a, b) => String(a.name).localeCompare(String(b.name)))
    const map = new Map<string, ContactItem[]>()
    for (const c of sorted) {
      const key = initialOf(c.name)
      const arr = map.get(key) || []
      arr.push(c)
      map.set(key, arr)
    }
    const keys = Array.from(map.keys()).sort((a, b) => (a === '#' ? 1 : b === '#' ? -1 : a.localeCompare(b)))
    return keys.map(k => ({ title: k, data: map.get(k) || [] }))
  }, [allItems, query])

  const indexLetters = useMemo(() => sections.map(s => s.title), [sections])

  return (
    <View style={styles.page}>
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={moderateScale(18)} color="#9CA3AF" />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t('contacts_search')}
          placeholderTextColor="#9CA3AF"
          style={styles.searchInput}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
        />
      </View>

      <View style={styles.listWrap}>
        {hasLoaded && loadError ? (
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyText}>{`加载失败：${loadError}`}</Text>
          </View>
        ) : null}
        {hasLoaded && allItems.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Text style={styles.emptyText}>暂无用户</Text>
          </View>
        ) : null}
        <SectionList
          ref={listRef as any}
          sections={sections as any}
          keyExtractor={item => item.id}
          renderSectionHeader={({ section }) => (
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionHeaderText}>{(section as any).title}</Text>
            </View>
          )}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                onPress={() => props.navigation.navigate('ContactDetail', { id: item.id })}
                style={({ pressed }) => [styles.contactLink, pressed ? styles.rowPressed : null]}
              >
                {item.avatar_url ? (
                  <Image source={{ uri: item.avatar_url }} style={styles.avatarImg} />
                ) : (
                  <View style={styles.avatar}>
                    <Text style={styles.avatarText}>{initials(item.name)}</Text>
                  </View>
                )}
                <View style={styles.rowMain}>
                  <Text style={styles.name} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={styles.mobile} numberOfLines={1}>{item.phone_au || '-'}</Text>
                </View>
              </Pressable>
              {item.phone_au?.trim() ? (
                <AppIconButton
                  accessibilityLabel={t('contacts_copy_number')}
                  testID={`copy-${item.id}`}
                  onPress={() => copyContactNumber(item.phone_au, {
                    success: t('contacts_number_copied'),
                    failure: t('contacts_copy_failed'),
                  })}
                >
                  <Ionicons name="copy-outline" size={moderateScale(17)} color="#6B7280" />
                </AppIconButton>
              ) : null}
              <AppIconButton
                accessibilityLabel={`call-${item.id}`}
                onPress={() => openContactDialer(item.phone_au)}
                visualStyle={styles.callBtn}
              >
                <Ionicons name="call" size={moderateScale(18)} color="#2563EB" />
              </AppIconButton>
            </View>
          )}
          ItemSeparatorComponent={() => <View style={styles.sep} />}
          contentContainerStyle={styles.content}
          stickySectionHeadersEnabled
        />

        {indexLetters.length > 0 && (
          <View style={styles.index}>
            {indexLetters.map((l, idx) => (
              <Pressable
                key={l}
                onPress={() => {
                  try {
                    listRef.current?.scrollToLocation({ sectionIndex: idx, itemIndex: 0, animated: true, viewPosition: 0 })
                  } catch {}
                }}
                style={({ pressed }) => [styles.indexItem, pressed ? styles.rowPressed : null]}
              >
                <Text style={styles.indexText}>{l}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#F6F7FB' },
  searchWrap: {
    margin: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 12,
    height: 44,
    borderWidth: hairline(),
    borderColor: '#EEF0F6',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '700', color: '#111827' },
  listWrap: { flex: 1 },
  emptyWrap: { paddingHorizontal: 16, paddingTop: 10 },
  emptyText: { color: '#9CA3AF', fontWeight: '700' },
  content: { paddingHorizontal: 16, paddingBottom: 16 },
  sectionHeader: { paddingTop: 10, paddingBottom: 6, paddingHorizontal: 2 },
  sectionHeaderText: { color: '#9CA3AF', fontSize: 12, fontWeight: '900' },
  row: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: hairline(),
    borderColor: '#EEF0F6',
    flexDirection: 'row',
    alignItems: 'center',
  },
  contactLink: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowPressed: { opacity: 0.92 },
  sep: { height: 10 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImg: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#DBEAFE' },
  avatarText: { color: '#1D4ED8', fontWeight: '900', fontSize: 14 },
  rowMain: { flex: 1, minWidth: 0 },
  name: { fontSize: moderateScale(15), fontWeight: '900', color: '#111827' },
  mobile: { marginTop: 4, color: '#6B7280', fontWeight: '700' },
  callBtn: {
    borderRadius: 20,
    backgroundColor: '#EFF6FF',
    borderWidth: hairline(),
    borderColor: '#DBEAFE',
  },
  index: {
    position: 'absolute',
    right: 6,
    top: 80,
    bottom: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 8,
    width: 28,
  },
  indexItem: { paddingVertical: 2, paddingHorizontal: 4, borderRadius: 6 },
  indexText: { fontSize: 11, fontWeight: '900', color: '#2563EB' },
})
