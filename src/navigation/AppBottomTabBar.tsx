import React from 'react'
import { Platform } from 'react-native'
import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs'

export function appBottomTabStyle(platform: typeof Platform.OS, bottomInset = 0) {
  // The Android inset extends the bar below its existing icon/label area.
  const androidInset = platform === 'android' ? Math.max(0, bottomInset) : 0
  return {
    height: (platform === 'ios' ? 86 : 66) + androidInset,
    paddingTop: 8,
    paddingBottom: (platform === 'ios' ? 26 : 10) + androidInset,
    borderTopColor: '#EEF0F6',
  }
}

export function renderAndroidBottomTabBar(props: BottomTabBarProps) {
  // React Navigation provides its live, window-relative safe-area insets
  // here. Its default tab bar applies the supplied style after default
  // padding, so this explicit style reserves the system inset exactly once.
  const { key } = props.state.routes[props.state.index]
  const focused = props.descriptors[key]
  return (
    <BottomTabBar
      {...props}
      descriptors={{
        ...props.descriptors,
        [key]: {
          ...focused,
          options: {
            ...focused.options,
            tabBarStyle: [focused.options.tabBarStyle, appBottomTabStyle('android', props.insets.bottom)],
          },
        },
      }}
    />
  )
}
