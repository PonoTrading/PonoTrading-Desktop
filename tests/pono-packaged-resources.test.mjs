import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const desktop = fileURLToPath(new URL('../overlay/apps/desktop/', import.meta.url))
const configFile = path.join(desktop, 'electron-builder.config.cjs')

// Execute the actual configuration but stub unrelated platform/signing
// dependencies. No package manager, signing hook or publisher runs.
function configuration(variant) {
  const module = { exports: {} }
  const store = variant === 'store'
  const deps = {
    'node:fs': {},
    'node:path': path,
    './update-feed.cjs': { darwinFeed: () => null, linuxFeed: () => null, feedBaseUrl: () => null },
    './scripts/mac-sign.mjs': { createMacSigner: () => () => {} },
    './product-identity.cjs': {
      light: variant === 'light', store, displayName: 'Fixture', appNamePascal: 'Fixture',
      artifactNamePascal: 'Fixture', token: '', storeMsix: store ? {} : undefined
    },
    '../../scripts/msix-shared.mjs': {
      channelBuildRequest: () => null, sideloadAutoUpdateFeed: () => null
    },
    './scripts/mac-icon.cjs': { macIconResource: () => 'fixture' },
    './package.json': { devDependencies: { electron: '44.0.0' } }
  }
  runInNewContext(readFileSync(configFile, 'utf8'), {
    module, __dirname: desktop, process: { platform: 'linux', env: { HERMES_DESKTOP_VARIANT: variant } },
    require: key => {
      assert.ok(Object.hasOwn(deps, key), `Unexpected packaging dependency: ${key}`)
      return deps[key]
    }
  }, { filename: configFile })
  return module.exports
}

const required = {
  'pono-bars': [
    'SKILL.md', 'requirements-parquet.txt', 'example.csv',
    'scripts/bars.py', 'scripts/import_vendor_bars.py', 'scripts/import_workbook_bars.py', 'scripts/import_mapped_csv.py', 'scripts/chart_window.py', 'scripts/chart_index.py', 'scripts/session_date_index.py', 'scripts/chart_indicators.py',
    'scripts/session_study.py', 'scripts/market_structure.py', 'scripts/compare_series.py', 'examples/session-study/bars.csv', 'examples/session-study/windows.csv'
  ],
  'pono-ledger': [
    'SKILL.md', 'examples/journal.csv', 'examples/expenses.csv', 'scripts/ledger.py', 'scripts/ledger_store.py',
    'scripts/nt8_trades.py', 'scripts/ledger_analytics.py', 'scripts/prop_accounts.py'
  ],
  'pono-notebooks': [
    'SKILL.md', 'scripts/workbench.py', 'templates/market-research.ipynb', 'templates/synthetic.csv',
    'templates/requirements.txt', 'templates/START-HERE.md'
  ],
  'pono-connectors': [
    'SKILL.md', 'scripts/catalog.json', 'scripts/catalog.py',
    'scripts/tradier_market.py', 'scripts/tradier_market_requirements.txt', 'scripts/tradovate_positions.py',
        'scripts/topstepx_positions.py', 'scripts/TOPSTEPX-SETUP.md',
        'scripts/tradestation_positions.py', 'scripts/TRADESTATION-SETUP.md'
  ],
  'pono-ledger-transfer': ['SKILL.md', 'scripts/receipt.py']
}

test('each packaging variant copies only explicit local source assets into resource-relative destinations', () => {
  for (const variant of ['', 'light', 'bundled', 'store']) {
    const config = configuration(variant)
    assert.equal(JSON.stringify(config.files), JSON.stringify(['dist/**', 'package.json']))
    const mappings = config.extraResources.filter(item => item.to.startsWith('pono-'))
    assert.deepEqual(Array.from(mappings, item => item.to).sort(), Object.keys(required).sort())
    for (const item of mappings) {
      assert.equal(item.from, '../../skills/finance/' + item.to)
      assert.deepEqual(Array.from(item.filter).sort(), required[item.to].slice().sort())
      for (const relative of item.filter) {
        assert.match(relative, /^(?:[a-zA-Z0-9][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9][a-zA-Z0-9_.-]*$/)
        const parts = relative.split('/')
        assert.ok(parts.every(part => part !== '..' && !part.startsWith('.')))
        const file = path.resolve(desktop, item.from, relative)
        assert.ok(lstatSync(file).isFile(), file)
      }
    }
    const specialist = config.extraResources.find(item => item.to === 'pono_specialists.py')
    assert.equal(specialist?.from, '../../pono_specialists.py')
    assert.ok(lstatSync(path.resolve(desktop, specialist.from)).isFile())
    assert.equal(config.extraResources.some(item => item.to === 'agent-payload'), ['bundled', 'store'].includes(variant))
  }
})

test('lookups succeed from a resources-only staging directory', () => {
  const resourceRoot = mkdtempSync(path.join(tmpdir(), 'pono-package-resources-'))
  try {
    for (const item of configuration('bundled').extraResources) {
      if (!Object.hasOwn(required, item.to) && item.to !== 'pono_specialists.py') continue
      for (const relative of item.filter ?? ['']) {
        const to = path.join(resourceRoot, item.to, relative)
        mkdirSync(path.dirname(to), { recursive: true })
        copyFileSync(path.resolve(desktop, item.from, relative), to)
      }
    }
    const python = process.env.PONO_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
    const run = (entry, ...args) => {
      const result = spawnSync(python, ['-B', path.join(resourceRoot, entry), ...args],
        { cwd: resourceRoot, encoding: 'utf8', timeout: 10000 })
      assert.equal(result.status, 0, result.stderr || String(result.error))
      return result.stdout
    }
    const example = 'pono-bars/examples/session-study/'
    const study = JSON.parse(run('pono-bars/scripts/session_study.py', path.join(resourceRoot, example, 'bars.csv'),
      '--schedule', path.join(resourceRoot, example, 'windows.csv'), '--symbol', 'DEMO', '--seconds', '60'))
    assert.equal(study.sessions.length, 4)
    const openings = path.join(resourceRoot, 'synthetic-week-openings.csv')
    writeFileSync(openings, 'session\n2026-03-09\n')
    const structure = JSON.parse(run('pono-bars/scripts/market_structure.py', path.join(resourceRoot, example, 'bars.csv'),
      '--schedule', path.join(resourceRoot, example, 'windows.csv'), '--week-openings', openings,
      '--symbol', 'DEMO', '--seconds', '60', '--projection', '0.5'))
    assert.equal(structure.summary.references.current_week_opening.eligible_sessions, 1)
    assert.equal(structure.sessions[3].references.current_week_opening.levels.midpoint, 108)
    const l = path.join(resourceRoot,'compare-left.csv'), r = path.join(resourceRoot,'compare-right.csv')
    const pair = 'timestamp,open,high,low,close\n2026-01-01T00:00:00Z,100,101,99,100\n2026-01-01T00:01:00Z,101,102,100,101\n'
    writeFileSync(l,pair); writeFileSync(r,pair)
    const compared = JSON.parse(run('pono-bars/scripts/compare_series.py',l,r,
      '--left-symbol','ES','--right-symbol','NQ','--left-series','synthetic ES','--right-series','synthetic NQ','--seconds','60'))
    assert.equal(compared.alignment.matched,2)
    assert.equal(compared.returns.sample_size,1)
    assert.equal(compared.returns.pearson,null)
    const dateCsv=path.join(resourceRoot,'session-date.csv'), dateIndex=path.join(resourceRoot,'session-date.sqlite3')
    writeFileSync(dateCsv,'date,open,high,low,close\n2024-02-29,100,102,99,101\n2024-03-08,101,103,100,102\n')
    const dateArgs=[dateCsv,'--index',dateIndex,'--symbol','ES','--source','synthetic','--period','weekly']
    assert.equal(JSON.parse(run('pono-bars/scripts/session_date_index.py','build',...dateArgs)).count,2)
    assert.deepEqual(JSON.parse(run('pono-bars/scripts/session_date_index.py','query',...dateArgs,'--start','2024-02-29','--end','2024-03-08')).bars.map(b=>b.session_date),['2024-02-29','2024-03-08'])
    run('pono-bars/scripts/chart_indicators.py', '--help')
    run('pono-bars/scripts/import_workbook_bars.py', '--help')
    const book = path.join(resourceRoot, 'synthetic.xlsx')
    const normalized = path.join(resourceRoot, 'synthetic-normalized.csv')
    const generated = spawnSync(python, ['-B', '-I', '-c', `import zipfile,sys
ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
dr='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
rel='http://schemas.openxmlformats.org/package/2006/relationships'
with zipfile.ZipFile(sys.argv[1],'w') as z:
    z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>')
    z.writestr('xl/workbook.xml',f'<workbook xmlns="{ns}" xmlns:r="{dr}"><sheets><sheet name="Example" sheetId="1" r:id="s"/></sheets></workbook>')
    z.writestr('xl/_rels/workbook.xml.rels',f'<Relationships xmlns="{rel}"><Relationship Id="s" Type="{dr}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>')
    header='<row r="1">'+''.join(f'<c r="{c}1" t="inlineStr"><is><t>{n}</t></is></c>' for c,n in zip('ABCDE',['When','O','H','L','C']))+'</row>'
    row='<row r="2"><c r="A2" t="str"><v>2026-01-05T09:31:00-05:00</v></c>'+''.join(f'<c r="{c}2"><v>{v}</v></c>' for c,v in zip('BCDE',[100,105,99,102]))+'</row>'
    z.writestr('xl/worksheets/sheet1.xml',f'<worksheet xmlns="{ns}"><sheetData>'+header+row+'</sheetData></worksheet>')
`, book], { cwd: resourceRoot, encoding: 'utf8', timeout: 10000 })
    assert.equal(generated.status, 0, generated.stderr)
    const meta = JSON.parse(run('pono-bars/scripts/import_workbook_bars.py', 'inspect-metadata', book,
      '--sheet', 'Example', '--header-row', '1'))
    assert.deepEqual(meta, { sheets: ['Example'], date_system: '1900', sheet: 'Example', header_row: 1, headers: ['When','O','H','L','C'] })
    const workbook = JSON.parse(run('pono-bars/scripts/import_workbook_bars.py', book,
      '--output', normalized, '--sheet', 'Example', '--header-row', '1', '--symbol', 'DEMO',
      '--timestamp-format', 'iso', '--timestamp-column', 'When', '--open-column', 'O', '--high-column', 'H',
      '--low-column', 'L', '--close-column', 'C', '--time-label', 'end', '--seconds', '60', '--confirmed-closed'))
    assert.equal(workbook.count, 1)
    assert.equal(workbook.first, '2026-01-05T14:30:00+00:00')
    assert.equal(workbook.high, 105)
    assert.match(readFileSync(normalized, 'utf8'), /2026-01-05T14:30:00\+00:00,100,105,99,102/)

    const custom = path.join(resourceRoot, 'custom-wide.csv')
    const mappedOutput = path.join(resourceRoot, 'mapped-normalized.csv')
    writeFileSync(custom, '\uFEFF"bar_start_new_york","open","high","low","close","is_provisional"\r\n"2026-01-05T09:30:00","100","105","99","102","0"\r\n"2026-01-05T09:35:00","102","106","100","104","1"\r\n')
    const csvMeta = JSON.parse(run('pono-bars/scripts/import_mapped_csv.py','inspect-headers',custom,'--delimiter','comma','--header-row','1'))
    assert.deepEqual(csvMeta.headers,['bar_start_new_york','open','high','low','close','is_provisional'])
    const mapped = JSON.parse(run('pono-bars/scripts/import_mapped_csv.py',custom,'--output',mappedOutput,
      '--delimiter','comma','--symbol','DEMO','--timestamp-column','bar_start_new_york','--timestamp-format','iso',
      '--timezone','America/New_York','--time-label','start','--seconds','300','--open-column','open',
      '--high-column','high','--low-column','low','--close-column','close','--provisional-column','is_provisional','--drop-marked'))
    assert.equal(mapped.count,1)
    assert.equal(mapped.first,'2026-01-05T14:30:00+00:00')
    assert.equal(mapped.import.dropped_marked_rows,1)
    assert.match(readFileSync(mappedOutput,'utf8'),/2026-01-05T14:30:00\+00:00,100,105,99,102/)
    const scope = ['--data-root', path.join(resourceRoot, 'synthetic-local-state'),
      '--account-id', 'local', '--workspace-id', 'packaging-test']
    const props = JSON.parse(run('pono-ledger/scripts/prop_accounts.py', ...scope, 'examples'))
    assert.ok(props.examples.length > 0)
    const journal = JSON.parse(run('pono-ledger/scripts/ledger_store.py', ...scope, 'list', '--kind', 'trade'))
    assert.equal(journal.total, 0)
    const starter = JSON.parse(run('pono-notebooks/scripts/workbench.py', 'create', path.join(resourceRoot, 'study')))
    assert.ok(lstatSync(path.join(starter.directory, starter.notebook)).isFile())
    const broker = JSON.parse(run('pono-connectors/scripts/catalog.py', 'tradingview'))
    assert.equal(broker.id, 'tradingview')
    // Parse only; no SDK import, env files, secrets or network in package tests.
    const scripts = path.join(resourceRoot, 'pono-connectors', 'scripts')
    const adapterNames = ['tradier_market.py', 'tradovate_positions.py', 'topstepx_positions.py', 'tradestation_positions.py']
    const validation = spawnSync(python, ['-B', '-I', '-c',
      'import pathlib, sys; [compile(pathlib.Path(p).read_bytes(), p, "exec") for p in sys.argv[1:]]',
      ...adapterNames.map(name => path.join(scripts, name))],
    { cwd: resourceRoot, encoding: 'utf8', timeout: 10000 })
    assert.equal(validation.status, 0, validation.stderr || String(validation.error))
    assert.match(readFileSync(path.join(scripts, 'tradier_market_requirements.txt'), 'utf8'), /^mcp==\d+\.\d+\.\d+\s*$/)
    run('pono-ledger-transfer/scripts/receipt.py', '--help')
    run('pono_specialists.py', '--help')
  } finally {
    rmSync(resourceRoot, { recursive: true, force: true })
  }
})
