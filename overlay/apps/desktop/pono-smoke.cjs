// Run against this platform's Electron with isolated app and gateway directories.
const { _electron } = require('@playwright/test')
const { existsSync, mkdtempSync } = require('node:fs')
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
    // The custom Windows/Linux controls must be in the titlebar, not in
    // normal document flow. A generated checkout ignored by Tailwind once
    // silently lost its fixed/right utilities, so verify actual geometry.
    if (process.platform !== 'darwin') {
      const controls = page.locator('[data-window-controls]')
      await controls.first().waitFor({timeout: 15000})
      assert.equal(await controls.count(), 1)
      const chrome = await controls.evaluate(node => {
        const rect = node.getBoundingClientRect()
        return {position: getComputedStyle(node).position, top: rect.top,
          rightGap: window.innerWidth - rect.right, width: rect.width,
          buttons: node.querySelectorAll('button').length}
      })
      assert.equal(chrome.position, 'fixed')
      assert.ok(Math.abs(chrome.top) <= 2 && Math.abs(chrome.rightGap) <= 2,
        'Window controls are not in the top-right titlebar')
      assert.ok(chrome.width > 0)
      assert.equal(chrome.buttons, 3)
      console.log('Window control geometry passed', process.platform)
    }
    await page.getByText(/Continue locally/).click()
    // The picker and workspace render independently after the gateway connects.
    const later = page.getByText(/choose a provider later/i).first()
    const skip = page.getByRole('button', {name:'Skip setup', exact:true}).first()
    const tour = page.locator('.discovery-welcome-action').filter({hasText:/^(Make it yours|Look around|Let.s get to work)$/i, visible:true}).first()
    await page.getByText('Connected', {exact:true}).filter({visible:true}).first().waitFor({timeout:120000})
    // A configured runner can skip the provider picker and welcome splash.
    // Prove the workspace accepts input without sending a message to any model.
    const editor = page.locator('[data-slot="composer-rich-input"]').filter({visible:true}).first()
    const decline = page.locator('.portal-usage-offer-action:not([data-tone])')
    try {
      // A second overlay may appear while the first is animating. Act
      // on the active controls, then retry the editor.
      const deadline = Date.now() + 60000
      while (true) {
        for (const button of [skip, later, decline, tour]) {
          if (await button.isVisible()) {
            console.log('Onboarding:', button === skip ? 'skip setup' : button === later ? 'defer provider' : button === decline ? 'decline metrics' : 'tour')
            await (button === tour ? tour.press('Enter', {timeout:1500}) : button.click({timeout:1500})).catch(error => {
              if (error.name !== 'TimeoutError') throw error
            })
          }
        }
        try {
          await editor.waitFor({timeout:1500})
          if (await skip.isVisible() || await later.isVisible() || await tour.isVisible() || await decline.isVisible() ||
              /CONNECTING/.test(await page.locator('body').innerText())) {
            if (Date.now() >= deadline) throw new Error('Onboarding did not finish')
            continue
          }
          await editor.focus({timeout:1500})
          break
        } catch (error) {
          if (error.name !== 'TimeoutError' || Date.now() >= deadline) throw error
        }
      }
      await page.keyboard.type('PonoTrading startup check')
      assert.match(await editor.innerText(), /PonoTrading startup check/)
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
      assert.match(await page.locator('body').innerText(), /New chat/i)
      // The trader-first page exposes actual local Python computation, not a
      // prompt to a model. The sample traverses the real Electron IPC bridge.
      await page.getByRole('button', {name:'Trading', exact:true}).first().click({timeout:15000})
      await page.getByTestId('pono-trading-workspace').waitFor({timeout:15000})
      await page.getByRole('link', {name:'Open price history', exact:true}).click()
      await page.getByRole('button', {name:'Run sample', exact:true}).click()
      const result = page.getByTestId('pono-price-results')
      await result.waitFor({timeout:30000})
      for (const [label, value] of [['Bars','2'],['High','102'],['Low','99'],['Range (points)','3']]) {
        const metric = result.locator('dt').filter({hasText:new RegExp('^' + label.replace(/[()]/g, '\\$&') + '$')})
        assert.equal(await metric.locator('xpath=following-sibling::dd[1]').innerText(), value)
      }
      console.log('PonoTrading offline native price analysis passed', process.platform)

      await page.getByRole('link', {name:'Journal & expenses', exact:true}).click()
      await page.getByRole('button', {name:'Run journal sample', exact:true}).click()
      const ledger = page.getByTestId('pono-ledger-results')
      await ledger.getByText('USD 52.85', {exact:true}).waitFor({timeout:30000})
      await page.getByLabel('Record type').selectOption('expenses')
      await page.getByRole('button', {name:'Run expenses sample', exact:true}).click()
      await ledger.getByText('USD 39.89', {exact:true}).waitFor({timeout:30000})
      console.log('PonoTrading offline native ledger passed', process.platform)

      // Substitute only the OS directory-picker response with this isolated
      // test folder. The actual UI, IPC and Python file creation still run.
      await app.evaluate(({dialog}, folder) => {
        const original = dialog.showOpenDialog
        dialog.showOpenDialog = async (...args) => {
          dialog.showOpenDialog = original
          return {canceled:false, filePaths:[folder]}
        }
      }, temp)
      await page.getByRole('link', {name:'Research', exact:true}).click()
      await page.getByRole('button', {name:'Create starter notebook', exact:true}).click()
      await page.getByTestId('pono-notebook-result').waitFor({timeout:30000})
      for (const name of ['market-research.ipynb','synthetic.csv','requirements.txt','START-HERE.md','workbench.py']) {
        assert.ok(existsSync(join(temp,'Pono Market Research',name)), 'Starter file missing: ' + name)
      }
      console.log('PonoTrading native notebook creation passed', process.platform)


    } catch (error) {
      const ui = await page.locator('body').innerText()
      console.error('Startup screens:', ['Welcome to PonoTrading','New chat','choose a provider later','Connect a model','Settings','Connected','Retry'].filter(label => ui.includes(label)))
      // Only structural markers from the fresh test profile. Never print user content.
      console.error('Workspace layout:', await page.evaluate(() => {
        const node = document.querySelector('[data-slot="composer-rich-input"]')
        const layout = []
        for (let n = node; n; n = n.parentElement) {
          if (!n.offsetWidth || !n.offsetHeight) layout.push(n.tagName + '.' + n.classList[0])
        }
        return {layout, overlays: [...document.querySelectorAll('[role=dialog], [aria-modal=true], [class*=splash], [class*=onboarding]')].filter(n => n.offsetHeight).map(n => n.classList[0]).slice(0,15)}
      }))
      console.error('Visible dialogs:', await page.locator('[role=dialog]:visible').count())
      console.error('Editor count:', await page.locator('[data-slot="composer-rich-input"]').count())
      throw error
    }
    console.log('PonoTrading local workspace ready', process.platform, process.arch)
  } finally { await app.close() }
}
smoke().catch(error => { console.error(error); process.exitCode = 1 })
