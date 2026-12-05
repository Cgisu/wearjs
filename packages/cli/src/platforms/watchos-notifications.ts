/**
 * Swift source of the Notifications plugin on watchOS, generated into the
 * shell only when `capabilities.notifications` is on, so no UserNotifications
 * symbol exists otherwise. The notification center delegate is owned by the
 * app (`WearNotifications.shared`), not by the script's runtime: a tap that
 * launches the app arrives before the view starts the runtime.
 */

import { renderRepoPluginFile } from './native-files'

export const wearNotificationsSwift = (push: boolean): string =>
  renderRepoPluginFile('notifications', 'watchos/WearNotifications.swift', {
    flags: { push: Boolean(push) },
  })
