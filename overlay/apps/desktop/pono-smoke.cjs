// Run against this platform's Electron with isolated app and gateway directories.
const { _electron } = require('@playwright/test')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const assert = require('node:assert/strict')
async function smoke() {
  const temp = mkdtempSync(join(tmpdir(), 'pono-smoke-'))
  const args = ['.']
  if (process.platform === 'linux' && !process.env.DISPLAY) args.unshift('--ozone-platform=headless','--disable-gpu')
  const app = await _electron.launch({
    executablePath: require('electron'), cwd: __dirname, args,
    env: { ...process.env, HERMES_DESKTOP_ISOLATED_BACKEND: '1', PONO_HOME: join(temp,'profile'), HERMES_DESKTOP_USER_DATA_DIR: join(temp,'user') }
  })
  try {
    const page = await app.firstWindow({timeout:60000})
    await page.setViewportSize({width:1280,height:860})
    await page.getByText('Continue with Discord').waitFor({timeout:60000})
    assert.equal(await page.title(), 'PonoTrading')
    assert.equal(await page.locator('html').getAttribute('data-hermes-theme'), 'pono')
    await page.getByText(/Continue locally/).click()
    const later = page.getByText(/choose a provider later/i).first()
    // The provider picker is optional. The sidebar is mounted beneath it when the gateway is ready.
    await page.getByText('Connected', {exact:true}).first().waitFor({state:'attached',timeout:120000})
    if (await later.isVisible()) await later.click()
    await page.getByText('Welcome to PonoTrading',{exact:true}).first().waitFor({state:'attached',timeout:60000})
    assert.match(await page.locator('body').innerText(), /PonoTrading/)
    console.log('PonoTrading local workspace ready', process.platform, process.arch)
  } finally { await app.close() }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
