import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { fireEvent, render } from '@testing-library/react-native'
import { NavigationContainer } from '@react-navigation/native'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'
import { BottomTabBar, createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { appBottomTabStyle, renderAndroidBottomTabBar } from './AppBottomTabBar'

const keys = ['Tasks', 'Notices', 'Contacts', 'Me'] as const

function tabProps(bottom: number, index = 0) {
  const descriptors = Object.fromEntries(keys.map(key => [key, { options: {
    title: key,
    tabBarStyle: [appBottomTabStyle('android'), { backgroundColor: '#FFFFFF' }],
  } }]))
  return {
    state: { index, routes: keys.map(key => ({ key, name: key })) },
    navigation: {},
    insets: { top: 24, left: 0, right: 0, bottom },
    descriptors,
  } as unknown as BottomTabBarProps
}

test.each([
  { mode: 'zero inset', bottom: 0, height: 66, paddingBottom: 10 },
  { mode: 'gesture inset', bottom: 18, height: 84, paddingBottom: 28 },
  { mode: 'three-button inset', bottom: 48, height: 114, paddingBottom: 58 },
])('Android $mode is reserved once, leaving the icon/label region unchanged', ({ bottom, height, paddingBottom }) => {
  const input = tabProps(bottom)
  const output = renderAndroidBottomTabBar(input)
  expect(output.type).toBe(BottomTabBar)
  expect(output.props.insets).toBe(input.insets)
  expect(output.props.navigation).toBe(input.navigation)
  expect(output.props.state).toBe(input.state)
  const style = StyleSheet.flatten(output.props.descriptors.Tasks.options.tabBarStyle)
  expect(style).toMatchObject({ height, paddingBottom, paddingTop: 8, backgroundColor: '#FFFFFF', borderTopColor: '#EEF0F6' })
  expect(style.height - style.paddingTop - style.paddingBottom).toBe(48)
  expect(input.descriptors.Tasks.options.tabBarStyle).toEqual([appBottomTabStyle('android'), { backgroundColor: '#FFFFFF' }])
})

test('inset and focused tab changes replace, never accumulate, padding', () => {
  const props = tabProps(48)
  const changes = [48, 18, 0, 26]
  changes.forEach((bottom, index) => {
    const next = { ...props, state: { ...props.state, index }, insets: { ...props.insets, bottom } }
    const output = renderAndroidBottomTabBar(next)
    keys.forEach((key, keyIndex) => {
      if (keyIndex === index) {
        expect(StyleSheet.flatten(output.props.descriptors[key].options.tabBarStyle)).toMatchObject({
          height: 66 + bottom,
          paddingBottom: 10 + bottom,
        })
        expect(output.props.descriptors[key].options.title).toBe(key)
      } else expect(output.props.descriptors[key]).toBe(props.descriptors[key])
    })
  })
})

test('iOS keeps the existing dimensions and web keeps the old fallback', () => {
  expect(appBottomTabStyle('ios', 34)).toEqual({
    height: 86, paddingTop: 8, paddingBottom: 26, borderTopColor: '#EEF0F6',
  })
  expect(appBottomTabStyle('web', 40)).toEqual({
    height: 66, paddingTop: 8, paddingBottom: 10, borderTopColor: '#EEF0F6',
  })
})


const Tabs = createBottomTabNavigator()
const FixtureScreen = () => <Text>Fixture content</Text>

function tabFixture(bottom: number) {
  return (
    <SafeAreaInsetsContext.Provider value={{ bottom, top: 24, left: 0, right: 0 }}>
      <NavigationContainer>
        <Tabs.Navigator
          tabBar={renderAndroidBottomTabBar}
          screenOptions={{ headerShown: false, tabBarStyle: appBottomTabStyle('android') }}
        >
          {keys.map(name => (
            <Tabs.Screen key={name} name={name} component={FixtureScreen} />
          ))}
        </Tabs.Navigator>
      </NavigationContainer>
    </SafeAreaInsetsContext.Provider>
  )
}

test('the actual Navigator supplies live context insets and keeps the tabs pressable after updates', () => {
  const ui = render(tabFixture(48))
  const readCurrentBar = () => {
    const bar = ui.UNSAFE_getByType(BottomTabBar)
    const { state, descriptors } = bar.props as BottomTabBarProps
    const route = state.routes[state.index]
    return { name: route.name, style: StyleSheet.flatten(descriptors[route.key].options.tabBarStyle) }
  }
  expect(readCurrentBar()).toMatchObject({ name: 'Tasks', style: { height: 114, paddingBottom: 58 } })
  fireEvent.press(ui.getByText('Contacts'))
  expect(readCurrentBar()).toMatchObject({ name: 'Contacts', style: { height: 114, paddingBottom: 58 } })

  ui.rerender(tabFixture(18))
  expect(readCurrentBar()).toMatchObject({ name: 'Contacts', style: { height: 84, paddingBottom: 28 } })
  ui.rerender(tabFixture(0))
  expect(readCurrentBar()).toMatchObject({ name: 'Contacts', style: { height: 66, paddingBottom: 10 } })
  fireEvent.press(ui.getByText('Notices'))
  expect(readCurrentBar()).toMatchObject({ name: 'Notices', style: { height: 66, paddingBottom: 10 } })
})
