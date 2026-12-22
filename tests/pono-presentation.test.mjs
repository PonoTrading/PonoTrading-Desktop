import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ponoDesktopPresentation } from '../overlay/apps/desktop/electron/pono-presentation.ts'

const source = file => readFileSync(new URL(`../overlay/apps/desktop/electron/${file}`, import.meta.url), 'utf8')

test('stock labels use PonoTrading and PonoTrading Gateway', () => {
  assert.deepEqual(ponoDesktopPresentation(), {
    appName: 'PonoTrading', gatewayName: 'PonoTrading Gateway',
    gatewayStarting: 'Starting PonoTrading Gateway...',
    gatewayReady: 'PonoTrading Gateway is ready',
    gatewayNotReady: 'PonoTrading Gateway did not become ready',
    recoveryTitle: 'PonoTrading desktop UI was terminated',
    showInTray: 'Show PonoTrading', quitFromTray: 'Quit PonoTrading',
    defaultNotificationTitle: 'PonoTrading'
  })
})

test('developer/channel app display name propagates without renaming the Gateway service', () => {
  const preview = ponoDesktopPresentation('PonoTrading Preview')
  assert.equal(preview.showInTray, 'Show PonoTrading Preview')
  assert.equal(preview.defaultNotificationTitle, 'PonoTrading Preview')
  assert.equal(preview.gatewayName, 'PonoTrading Gateway')
})

test('boot and native chrome consume display labels, preserving protocol/OS IDs', () => {
  const main = source('main.ts')
  assert.match(main, /advanceBootProgress\('backend.starting', DESKTOP_PRESENTATION.gatewayStarting, 55\)/)
  assert.match(main, /message: DESKTOP_PRESENTATION.gatewayReady/)
  assert.match(main, /title: DESKTOP_PRESENTATION.recoveryTitle/)
  assert.match(main, /createMinimizeToTray\(\{\s*appName: APP_NAME,/)
  assert.match(main, /registerNativeNotifications\(\{\s*appName: APP_NAME,/)
  assert.match(main, /app\.setAppUserModelId\(PRODUCT_IDENTITY\.appId\)/)
  assert.match(main, /copyright: 'Copyright © 2026 Nous Research'/)

  const tray = source('minimize-to-tray.ts')
  assert.match(tray, /tray\.setToolTip\(presentation\.appName\)/)
  assert.match(tray, /label: presentation\.showInTray/)
  assert.match(tray, /label: presentation\.quitFromTray/)
  assert.match(tray, /ipcMain\.handle\('hermes:minimize-to-tray:set'/)

  const notifications = source('notification-ipc.ts')
  assert.match(notifications, /title: payload\?\.title \|\| presentation\.defaultNotificationTitle/)
  assert.match(notifications, /create\(presentation\.appName\)/)
  assert.match(notifications, /ipcMain\.handle\('hermes:notify'/)
  const linux = source('notification-linux.ts')
  assert.match(linux, /body: \[\s*appName,\s*0,/)
  assert.match(linux, /'desktop-entry': new Variant\('s', 'hermes'\)/)
})


test('first-run self-introduction and HUD show PonoTrading without renaming the actual CLI', () => {
  const ui = file => readFileSync(new URL(`../overlay/apps/desktop/src/${file}`, import.meta.url), 'utf8')
  assert.match(ui('main.tsx'), /document\.title = 'PonoTrading HUD'/)
  for (const locale of ['ar', 'de', 'en', 'es', 'fr', 'ja', 'ru', 'zh', 'zh-hant']) {
    const firstRun = ui(`i18n/${locale}_first_run.ts`)
    assert.match(firstRun, /greeting: [^\n]*PonoTrading/, locale)
    assert.doesNotMatch(firstRun, /greeting: [^\n]*Hermes/, locale)
  }
  assert.match(ui('i18n/en_first_run.ts'), /run hermes update/)
})

test('gateway readiness uses the branded diagnostic without changing probe rules', () => {
  const health = source('backend-health.ts')
  assert.equal((health.match(/ponoDesktopPresentation\(\)\.gatewayNotReady/g) ?? []).length, 2)
  assert.doesNotMatch(health, /Hermes backend did not become ready/)
  assert.match(health, /export const DEFAULT_BACKEND_READY_POLL_MS = 500/)
})
