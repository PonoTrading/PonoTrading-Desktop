/** Presentation only. Never use these labels as service IDs, paths or IPC identifiers. */
export function ponoDesktopPresentation(appName = 'PonoTrading') {
  const gatewayName = 'PonoTrading Gateway'
  return {
    appName,
    gatewayName,
    gatewayStarting: `Starting ${gatewayName}...`,
    gatewayReady: `${gatewayName} is ready`,
    gatewayNotReady: `${gatewayName} did not become ready`,
    recoveryTitle: `${appName} desktop UI was terminated`,
    showInTray: `Show ${appName}`,
    quitFromTray: `Quit ${appName}`,
    defaultNotificationTitle: appName
  }
}
