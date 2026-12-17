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
    // The picker and workspace render independently after the gateway connects.
    const later = page.getByRole('button', {name:/choose a provider later/i})
    await page.getByText('Connected', {exact:true}).filter({visible:true}).first().waitFor({timeout:120000})
    // A clean test profile has no provider. Explicitly dismiss the first-run prompt.
    await later.click({timeout:60000})
    await later.waitFor({state:'hidden',timeout:15000})
    await page.waitForFunction(() => document.body.innerText.includes('Welcome to PonoTrading'), null, {timeout:60000})
    assert.match(await page.locator('body').innerText(), /New chat/i)
    console.log('PonoTrading local workspace ready', process.platform, process.arch)
  } finally { await app.close() }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
