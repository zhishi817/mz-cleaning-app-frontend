import { pickTaskRouteIdFromNoticeData } from '../lib/noticeTaskTarget'
import { exactFollowupRouteId } from '../lib/workTaskDetailPolicy'
import { getFollowupWorkTask, rememberFollowupNavigationReceipt } from '../lib/api'
import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Platform, View } from 'react-native'
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { appBottomTabStyle, renderAndroidBottomTabBar } from './AppBottomTabBar'
import { Ionicons } from '@expo/vector-icons'
import * as Notifications from 'expo-notifications'
import Constants from 'expo-constants'
import { useAuth } from '../lib/auth'
import { getMediaCaptureUserId } from '../lib/mediaCaptureIdentity'
import { useAppUpdateNotice } from '../components/AppUpdateNoticeProvider'
import { useI18n } from '../lib/i18n'
import { findWorkTaskItemByAnyId, getWorkTasksSnapshot, requestWorkTasksRefresh } from '../lib/workTasksStore'
import { getNoticesSnapshot, initNoticesStore, subscribeNotices } from '../lib/noticesStore'
import { registerExpoPushToken } from '../lib/api'
import { syncInboxNotifications } from '../lib/notificationInbox'
import { getPushDeviceId, setRegisteredExpoPushToken } from '../lib/pushTokenStorage'
import { isTaskInspectorUser, isTaskManagerUser, roleNamesOf } from '../lib/roles'
import { navigationForWorkTaskEntry } from '../lib/workTaskActions'
import { isPersonnelSettlementNoticeData } from '../lib/noticePresentation'
import type { CompanyContentCategory, CompanyGuideRole } from '../lib/api'
import LoginScreen from '../screens/LoginScreen'
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen'
import TasksScreen from '../screens/tabs/TasksScreen'
import NoticesScreen from '../screens/tabs/NoticesScreen'
import ContactsScreen from '../screens/tabs/ContactsScreen'
import MeScreen from '../screens/tabs/MeScreen'
import NoticeDetailScreen from '../screens/notices/NoticeDetailScreen'
import InfoCenterDetailScreen from '../screens/notices/InfoCenterDetailScreen'
import ContactDetailScreen from '../screens/contacts/ContactDetailScreen'
import ProfileEditScreen from '../screens/me/ProfileEditScreen'
import AccountScreen from '../screens/me/AccountScreen'
import ChangePasswordScreen from '../screens/me/ChangePasswordScreen'
import ExpenseCenterScreen from '../screens/me/ExpenseCenterScreen'
import PersonnelSettlementScreen from '../screens/me/PersonnelSettlementScreen'
import TaskDetailScreen from '../screens/tasks/TaskDetailScreen'
import FeedbackFormScreen from '../screens/tasks/FeedbackFormScreen'
import SuppliesFormScreen from '../screens/tasks/SuppliesFormScreen'
import InspectionPanelScreen from '../screens/tasks/InspectionPanelScreen'
import InspectionCompleteScreen from '../screens/tasks/InspectionCompleteScreen'
import CleaningSelfCompleteScreen from '../screens/tasks/CleaningSelfCompleteScreen'
import ManagerDailyTaskScreen from '../screens/tasks/ManagerDailyTaskScreen'
import DayEndBackupKeysScreen from '../screens/tasks/DayEndBackupKeysScreen'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
})

export type AuthStackParamList = {
  Login: undefined
  ForgotPassword: undefined
}

export type AppTabParamList = {
  Tasks: undefined
  Notices: undefined
  Contacts: undefined
  Me: undefined
}

export type DayEndTargetRole = 'cleaning' | 'inspection'

export type DayEndRoleStats = {
  assigned: number
  done: number
  pending: number
  activeRooms: string[]
  doneRooms: string[]
}

export type DayEndOverviewUser = {
  userId: string
  userName: string
  roles: DayEndTargetRole[]
  roomCodes: string[]
  complete: boolean | null
  stats?: {
    cleaning: DayEndRoleStats
    inspection: DayEndRoleStats
  }
}

const AuthStack = createNativeStackNavigator<AuthStackParamList>()
const Tabs = createBottomTabNavigator<AppTabParamList>()
const TasksStack = createNativeStackNavigator<TasksStackParamList>()
const NoticesStack = createNativeStackNavigator<NoticesStackParamList>()
const ContactsStack = createNativeStackNavigator<ContactsStackParamList>()
const MeStack = createNativeStackNavigator<MeStackParamList>()

export type TasksStackParamList = {
  TasksList: undefined
  TaskDetail: { id: string; action?: 'upload_key' | 'complete'; workerRelatedDate?: string }
  InspectionPanel: { taskId: string; sourceId?: string; readOnly?: boolean }
  InspectionComplete: { taskId: string; sourceId?: string; skipInspectionPhotos?: boolean }
  CleaningSelfComplete: { taskId: string; readOnly?: boolean }
  ManagerDailyTask: { taskId: string }
  DayEndBackupKeys: { date: string; userId?: string; userName?: string; focus?: 'key' | 'dirty' | 'consumable' | 'reject'; taskRoomCodes?: string[]; targetRoles?: DayEndTargetRole[]; overviewMode?: boolean; overviewUsers?: DayEndOverviewUser[] }
  FeedbackForm: { taskId: string; source?: 'inspection_panel_batch'; sourceTaskId?: string; readOnly?: boolean }
  SuppliesForm: { taskId: string; readOnly?: boolean }
}

export type NoticesStackParamList = {
  NoticesList: undefined
  NoticeDetail: { id: string }
  InfoCenterDetail: { kind: 'property' | 'secret' | 'task' | 'announcement' | 'guide' | 'warehouse_guide'; title: string; subtitle?: string; body?: string; contentRaw?: string | null; docCategory?: CompanyContentCategory | null; guideRole?: CompanyGuideRole | null; url?: string | null; copyText?: string | null; secretId?: string }
  TaskDetail: { id: string; action?: 'upload_key' | 'complete' }
  InspectionPanel: { taskId: string; sourceId?: string; readOnly?: boolean }
  InspectionComplete: { taskId: string; sourceId?: string; skipInspectionPhotos?: boolean }
  CleaningSelfComplete: { taskId: string; readOnly?: boolean }
  ManagerDailyTask: { taskId: string }
  DayEndBackupKeys: { date: string; userId?: string; userName?: string; focus?: 'key' | 'dirty' | 'consumable' | 'reject'; taskRoomCodes?: string[]; targetRoles?: DayEndTargetRole[]; overviewMode?: boolean; overviewUsers?: DayEndOverviewUser[] }
  FeedbackForm: { taskId: string; source?: 'inspection_panel_batch'; sourceTaskId?: string; readOnly?: boolean }
  SuppliesForm: { taskId: string; readOnly?: boolean }
}

export type ContactsStackParamList = {
  ContactsList: undefined
  ContactDetail: { id: string }
}

export type MeStackParamList = {
  MeHome: undefined
  ProfileEdit: undefined
  Account: undefined
  ChangePassword: undefined
  ExpenseCenter: undefined
  PersonnelSettlement: undefined
}


function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function formatDateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function addDays(date: Date, days: number) {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

async function refreshWorkTasksForNotice(params: { token: string; user: any; taskRouteId: string; noticeData: any }) {
  const userId = String(params.user?.id || '').trim()
  if (!userId) return
  const existingTask = findWorkTaskItemByAnyId(params.taskRouteId)
  const view = isTaskManagerUser(params.user) ? 'all' : 'mine'
  const exactId = exactFollowupRouteId(params.taskRouteId, existingTask)
  if (exactId) {
    try {
      const result = await getFollowupWorkTask(params.token, exactId, view)
      if (!result) return null
      rememberFollowupNavigationReceipt(params.token, exactId, view, result)
      return { ...result, date: String(result.work_record_date || result.scheduled_date || '').slice(0, 10) }
    } catch (error: any) {
      if (error?.code !== 'WORK_TASK_DETAIL_UNSUPPORTED') throw error
    }
  }
  const baseDateRaw = String(params.noticeData?.date || params.noticeData?.task_date || existingTask?.scheduled_date || (existingTask as any)?.date || '').slice(0, 10)
  const parsedBase = /^\d{4}-\d{2}-\d{2}$/.test(baseDateRaw) ? new Date(`${baseDateRaw}T00:00:00`) : new Date()
  await requestWorkTasksRefresh({
    token: params.token,
    userId,
    date_from: formatDateKey(addDays(parsedBase, -7)),
    date_to: formatDateKey(addDays(parsedBase, view === 'all' ? 23 : 60)),
    view,
    mode: 'force',
    reason: 'notification_task_navigation',
  })
  return undefined
}

function resolveTaskNoticeNavigation(params: { taskRouteId: string; user: any; noticeData?: any; exactTask?: Awaited<ReturnType<typeof refreshWorkTasksForNotice>> }) {
  const roleNames = roleNamesOf(params.user)
  const activeRole = String(params.user?.role || '').trim().toLowerCase()
  if (params.exactTask === null) return null
  const task = params.exactTask || findWorkTaskItemByAnyId(params.taskRouteId)
  return navigationForWorkTaskEntry({
    task,
    fallbackTaskId: params.taskRouteId,
    noticeData: params.noticeData,
    roleNames,
    activeRole,
    isTaskManager: isTaskManagerUser(params.user),
    isTaskInspector: isTaskInspectorUser(params.user),
  }) || { screen: 'TaskDetail', params: { id: params.taskRouteId } }
}

function BootScreen() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <ActivityIndicator size="large" />
    </View>
  )
}

function AuthStackNavigator() {
  return (
    <AuthStack.Navigator screenOptions={{ headerTitleAlign: 'center' }}>
      <AuthStack.Screen name="Login" component={LoginScreen} options={{ title: '登录' }} />
      <AuthStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ title: '找回密码' }} />
    </AuthStack.Navigator>
  )
}

function TasksStackNavigator() {
  const { t } = useI18n()
  return (
    <TasksStack.Navigator screenOptions={{ headerTitleAlign: 'center' }}>
      <TasksStack.Screen name="TasksList" component={TasksScreen} options={{ headerShown: false, title: t('tabs_tasks') }} />
      <TasksStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{ title: t('task_detail_title') }} />
      <TasksStack.Screen name="InspectionPanel" component={InspectionPanelScreen} options={{ title: '检查与补充' }} />
      <TasksStack.Screen name="InspectionComplete" component={InspectionCompleteScreen} options={{ title: '标记已完成' }} />
      <TasksStack.Screen name="CleaningSelfComplete" component={CleaningSelfCompleteScreen} options={{ title: '补充与完成' }} />
      <TasksStack.Screen name="ManagerDailyTask" component={ManagerDailyTaskScreen} options={{ title: '每日清洁' }} />
      <TasksStack.Screen name="DayEndBackupKeys" component={DayEndBackupKeysScreen} options={{ title: '日终交接' }} />
      <TasksStack.Screen name="FeedbackForm" component={FeedbackFormScreen} options={{ title: t('tasks_btn_repair') }} />
      <TasksStack.Screen name="SuppliesForm" component={SuppliesFormScreen} options={{ title: '补品填报' }} />
    </TasksStack.Navigator>
  )
}

function shouldShowTaskNoticeForCurrentUser(data: any, user: any) {
  if (isTaskManagerUser(user)) return true
  const uid = String(user?.id || '').trim()
  if (!uid) return true
  const kind = String(data?.kind || '').trim()
  const taskIds = Array.from(
    new Set(
      [
        ...(Array.isArray(data?.task_ids) ? data.task_ids : []),
        data?.task_id,
        data?.entityId,
        data?.entity_id,
      ]
        .map((x) => String(x || '').trim())
        .filter(Boolean),
    ),
  )
  if (!taskIds.length) return true
  if (!['guest_checked_out', 'guest_checked_out_cancelled', 'key_photo_uploaded', 'cleaning_task_manager_fields_updated', 'key_photo_deleted'].includes(kind)) return true
  const items = getWorkTasksSnapshot().items || []
  const matches = taskIds
    .map((id) => findWorkTaskItemByAnyId(id) || items.find((it: any) => String(it?.source_id || '').trim() === id) || null)
    .filter(Boolean) as any[]
  if (!matches.length) return false
  return matches.some((task) => {
    const taskKind = String(task?.task_kind || '').trim().toLowerCase()
    const assigneeId = String(task?.assignee_id || '').trim()
    const cleanerId = String(task?.cleaner_id || '').trim()
    const inspectorId = String(task?.inspector_id || '').trim()
    if (taskKind === 'inspection') return assigneeId === uid || inspectorId === uid
    if (taskKind === 'cleaning') return assigneeId === uid || cleanerId === uid
    return assigneeId === uid
  })
}

function NoticesStackNavigator() {
  const { t } = useI18n()
  return (
    <NoticesStack.Navigator screenOptions={{ headerTitleAlign: 'center' }}>
      <NoticesStack.Screen name="NoticesList" component={NoticesScreen} options={{ headerShown: false, title: t('notices_title') }} />
      <NoticesStack.Screen name="NoticeDetail" component={NoticeDetailScreen} options={{ title: t('notices_title'), animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="InfoCenterDetail" component={InfoCenterDetailScreen} options={{ title: t('notices_title'), animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="TaskDetail" component={TaskDetailScreen} options={{ title: t('task_detail_title'), animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="InspectionPanel" component={InspectionPanelScreen} options={{ title: '检查与补充', animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="InspectionComplete" component={InspectionCompleteScreen} options={{ title: '标记已完成', animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="CleaningSelfComplete" component={CleaningSelfCompleteScreen} options={{ title: '补充与完成', animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="ManagerDailyTask" component={ManagerDailyTaskScreen} options={{ title: '每日清洁', animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="DayEndBackupKeys" component={DayEndBackupKeysScreen} options={{ title: '日终交接', animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="FeedbackForm" component={FeedbackFormScreen} options={{ title: t('tasks_btn_repair'), animation: 'slide_from_right' }} />
      <NoticesStack.Screen name="SuppliesForm" component={SuppliesFormScreen} options={{ title: '补品填报', animation: 'slide_from_right' }} />
    </NoticesStack.Navigator>
  )
}

function ContactsStackNavigator() {
  const { t } = useI18n()
  return (
    <ContactsStack.Navigator screenOptions={{ headerTitleAlign: 'center' }}>
      <ContactsStack.Screen name="ContactsList" component={ContactsScreen} options={{ title: t('contacts_title') }} />
      <ContactsStack.Screen name="ContactDetail" component={ContactDetailScreen} options={{ title: t('contacts_title') }} />
    </ContactsStack.Navigator>
  )
}

function MeStackNavigator() {
  const { t } = useI18n()
  return (
    <MeStack.Navigator screenOptions={{ headerTitleAlign: 'center' }}>
      <MeStack.Screen name="MeHome" component={MeScreen} options={{ title: t('me_title') }} />
      <MeStack.Screen name="ProfileEdit" component={ProfileEditScreen} options={{ title: t('profile_edit') }} />
      <MeStack.Screen name="Account" component={AccountScreen} options={{ title: t('account_manage') }} />
      <MeStack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: '修改密码' }} />
      <MeStack.Screen name="ExpenseCenter" component={ExpenseCenterScreen} options={{ title: '支出录入' }} />
      <MeStack.Screen name="PersonnelSettlement" component={PersonnelSettlementScreen} options={{ title: '费用结算' }} />
    </MeStack.Navigator>
  )
}

function AppTabs() {
  const { t } = useI18n()
  const [unreadNotices, setUnreadNotices] = useState(0)

  useEffect(() => {
    let unsub: (() => void) | null = null
    let alive = true
    ;(async () => {
      await initNoticesStore().catch(() => null)
      if (!alive) return
      const update = () => {
        const n = Object.keys(getNoticesSnapshot().unreadIds || {}).length
        setUnreadNotices(n)
      }
      update()
      unsub = subscribeNotices(update)
    })()
    return () => {
      alive = false
      if (unsub) unsub()
    }
  }, [])

  return (
    <Tabs.Navigator
      tabBar={Platform.OS === 'android' ? renderAndroidBottomTabBar : undefined}
      screenOptions={({ route }) => ({
        headerTitleAlign: 'center',
        tabBarActiveTintColor: '#2563EB',
        tabBarInactiveTintColor: '#9CA3AF',
        tabBarStyle: appBottomTabStyle(Platform.OS),
        tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
        tabBarIcon: ({ color, size, focused }) => {
          const s = Math.max(20, Math.min(26, size))
          const name =
            route.name === 'Tasks'
              ? focused
                ? 'calendar'
                : 'calendar-outline'
              : route.name === 'Notices'
                ? focused
                  ? 'notifications'
                  : 'notifications-outline'
                : route.name === 'Contacts'
                  ? focused
                    ? 'people'
                    : 'people-outline'
                  : focused
                    ? 'person'
                    : 'person-outline'
          const icon = <Ionicons name={name as any} size={s} color={color} />
          if (route.name !== 'Notices') return icon
          return (
            <View style={{ width: s, height: s }}>
              {icon}
              {unreadNotices > 0 ? <View style={styles.noticeTabDot} /> : null}
            </View>
          )
        },
      })}
    >
      <Tabs.Screen
        name="Tasks"
        component={TasksStackNavigator}
        options={{ headerShown: false, title: t('tabs_tasks'), tabBarLabel: t('tabs_tasks') }}
      />
      <Tabs.Screen
        name="Notices"
        component={NoticesStackNavigator}
        options={{ headerShown: false, title: t('tabs_notices'), tabBarLabel: t('tabs_notices') }}
      />
      <Tabs.Screen
        name="Contacts"
        component={ContactsStackNavigator}
        options={{ headerShown: false, title: t('tabs_contacts'), tabBarLabel: t('tabs_contacts') }}
      />
      <Tabs.Screen name="Me" component={MeStackNavigator} options={{ headerShown: false, title: t('tabs_me'), tabBarLabel: t('tabs_me') }} />
    </Tabs.Navigator>
  )
}

export default function RootNavigator() {
  const { status, token, user } = useAuth()
  const navRef = useNavigationContainerRef<any>()
  const { registerRestartNavigation } = useAppUpdateNotice()
  const pushAskedRef = useRef(false)
  const pushListenerRef = useRef<any>(null)
  const pushResponseListenerRef = useRef<any>(null)
  const statusRef = useRef(status)
  const tokenRef = useRef(token)
  const userRef = useRef(user)
  useEffect(() => {
    statusRef.current = status
    tokenRef.current = token
    userRef.current = user
    if (status !== 'signedIn') pushAskedRef.current = false
  }, [status, token, user])

  useEffect(() => registerRestartNavigation?.((destination) => {
    const activeOwner = getMediaCaptureUserId()
    if (statusRef.current !== 'signedIn' || !activeOwner || !navRef.isReady()) return
    if (destination.screen === 'inspection') {
      const activeUser = userRef.current
      if (destination.ownerId !== activeOwner || String(activeUser?.id || '').trim() !== activeOwner) return
      const snapshot = getWorkTasksSnapshot()
      const ownerBucket = snapshot.bucketKey?.replace(/:\d{4}-\d{2}-\d{2}~\d{4}-\d{2}-\d{2}:(?:mine|all)$/, '')
      const task = snapshot.ready && ownerBucket?.endsWith(`:${activeOwner}`) ? snapshot.items.find((item) =>
        item.id === destination.taskId && item.source_type === 'cleaning_tasks' && item.task_kind === 'inspection',
      ) : null
      const exact = task && navigationForWorkTaskEntry({
        task,
        fallbackTaskId: destination.taskId,
        roleNames: roleNamesOf(activeUser),
        activeRole: String(activeUser?.role || '').trim().toLowerCase(),
        isTaskManager: isTaskManagerUser(activeUser),
        isTaskInspector: isTaskInspectorUser(activeUser),
      })
      if (exact && exact.screen === 'InspectionPanel' && !exact.params.readOnly && exact.params.taskId === destination.taskId) {
        navRef.navigate('Tasks', exact)
      } else {
        navRef.navigate('Tasks', { screen: 'TasksList' })
      }
    } else if (destination.screen === 'settlement') {
      navRef.navigate('Me', { screen: 'PersonnelSettlement' })
    } else {
      navRef.navigate('Tasks', { screen: 'TasksList' })
    }
  }), [navRef, registerRestartNavigation])

  async function registerForPush() {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: '默认通知',
        importance: Notifications.AndroidImportance.MAX,
        sound: 'default',
        vibrationPattern: [0, 250, 250, 250],
      })
    }
    const { status } = await Notifications.requestPermissionsAsync()
    if (status !== 'granted') return
    const projectId =
      String((Constants as any)?.expoConfig?.extra?.eas?.projectId || '') ||
      String((Constants as any)?.easConfig?.projectId || '') ||
      ''
    let expoPushToken = ''
    try {
      const r = projectId ? await Notifications.getExpoPushTokenAsync({ projectId }) : await Notifications.getExpoPushTokenAsync()
      expoPushToken = String((r as any)?.data || '').trim()
    } catch {
      const r = await Notifications.getExpoPushTokenAsync()
      expoPushToken = String((r as any)?.data || '').trim()
    }
    if (!expoPushToken) return
    try {
      if (!token) return
      const deviceId = await getPushDeviceId()
      await registerExpoPushToken(token, {
        expo_push_token: expoPushToken,
        device_id: deviceId,
        platform: Platform.OS,
        ua: `mzstay/${String((Constants as any)?.expoConfig?.version || '')}`,
      })
      await setRegisteredExpoPushToken(expoPushToken)
    } catch {}
  }

  useEffect(() => {
    if (pushAskedRef.current) return
    if (status !== 'signedIn') return
    if (!token) return
    pushAskedRef.current = true
    registerForPush().catch(() => null)
  }, [status, token, user?.id])

  useEffect(() => {
    if (pushListenerRef.current || pushResponseListenerRef.current) return
    pushListenerRef.current = Notifications.addNotificationReceivedListener((n) => {
      ;(async () => {
        try {
          if (statusRef.current !== 'signedIn' || !tokenRef.current || !String(userRef.current?.id || '').trim()) return
          const data: any = n?.request?.content?.data || {}
          if (!shouldShowTaskNoticeForCurrentUser(data, userRef.current)) return
          await syncInboxNotifications({
            token: tokenRef.current,
            limit: 30,
            replace: true,
            include: (notice) => shouldShowTaskNoticeForCurrentUser(notice.data, userRef.current),
          })
        } catch {}
      })()
    })
    pushResponseListenerRef.current = Notifications.addNotificationResponseReceivedListener((r) => {
      ;(async () => {
        try {
          if (statusRef.current !== 'signedIn' || !tokenRef.current || !String(userRef.current?.id || '').trim()) return
          const n: any = r?.notification
          const data: any = n?.request?.content?.data || {}
          const eventId = String(data?.event_id || '').trim()
          if (!shouldShowTaskNoticeForCurrentUser(data, userRef.current)) return
          const { notices } = await syncInboxNotifications({
            token: tokenRef.current,
            limit: 30,
            replace: true,
            include: (notice) => shouldShowTaskNoticeForCurrentUser(notice.data, userRef.current),
          })
          const targetId = notices.find((notice) => String(notice.data?.event_id || notice.id) === eventId)?.id || ''
          const taskRouteId = pickTaskRouteIdFromNoticeData(data)
          let taskRoute: { screen: string; params: Record<string, any> } | null = null
          if (taskRouteId) {
            try {
              const exactTask = await refreshWorkTasksForNotice({ token: tokenRef.current, user: userRef.current, taskRouteId, noticeData: data })
              taskRoute = resolveTaskNoticeNavigation({ taskRouteId, user: userRef.current, noticeData: data, exactTask }) as any
            } catch {
              // Keep the legacy route fallback for ordinary notices. For a
              // known exact follow-up, never route using stale action data.
              if (!exactFollowupRouteId(taskRouteId, findWorkTaskItemByAnyId(taskRouteId))) {
                taskRoute = resolveTaskNoticeNavigation({ taskRouteId, user: userRef.current, noticeData: data }) as any
              }
            }
          }
          if (navRef.isReady()) {
            if (isPersonnelSettlementNoticeData(data)) {
              navRef.navigate('Me', { screen: 'PersonnelSettlement' } as any)
              return
            }
            if (taskRoute) {
              navRef.navigate('Notices', { screen: taskRoute.screen, params: taskRoute.params } as any)
              return
            }
            navRef.navigate('Notices', { screen: 'NoticesList' } as any)
            if (targetId) setTimeout(() => {
              try {
                navRef.navigate('Notices', { screen: 'NoticeDetail', params: { id: targetId } } as any)
              } catch {}
            }, 0)
          }
        } catch {}
      })()
    })
    return () => {
      try {
        pushListenerRef.current?.remove?.()
        pushResponseListenerRef.current?.remove?.()
      } catch {}
      pushListenerRef.current = null
      pushResponseListenerRef.current = null
    }
  }, [navRef])

  return (
    <NavigationContainer ref={navRef}>
      {status === 'booting' ? <BootScreen /> : status === 'signedIn' ? <AppTabs /> : <AuthStackNavigator />}
    </NavigationContainer>
  )
}

const styles = {
  noticeTabDot: {
    position: 'absolute' as const,
    right: 0,
    top: 0,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
}
