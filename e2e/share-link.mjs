// End-to-end test of a shared link: the real core (through the dev bridge)
// publishes to the share app (`apps/share`, in dev mode with storage in memory) over
// HTTP, and a phone-sized browser opens the link as a client would.
//
//   cargo build -p yuxi-dev && npm run e2e:share
//
// Screenshots go to e2e/output-share/. The run fails on any failed check or
// any error logged by the page.

import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'e2e', 'output-share')
const data = mkdtempSync(join(tmpdir(), 'yuxi-share-'))
const [bridgePort, webPort] = [4589, 4599]
const web = `http://127.0.0.1:${webPort}`
const key = 'dev-key-0123456789-abcdefghij'
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitFor(url, what) {
  for (let i = 0; i < 240; i++) {
    if (await fetch(url).then((r) => r.status < 500).catch(() => false)) return
    await sleep(250)
  }
  throw new Error(`${what} did not start`)
}

// `astro dev` detaches by itself; it is stopped at the end with `astro dev stop`.
const astro = (...args) => execFileSync('npx', ['astro', 'dev', ...args], { cwd: join(root, 'apps', 'share'), env: { ...process.env, SHARE_STORE: 'memory', SHARE_DEV_KEY: key }, stdio: 'ignore' })
try {
  astro('stop')
} catch {}
const starting = spawn('npx', ['astro', 'dev', '--port', String(webPort)], { cwd: join(root, 'apps', 'share'), env: { ...process.env, SHARE_STORE: 'memory', SHARE_DEV_KEY: key }, stdio: 'ignore' })
const bridge = spawn(join(root, 'target', 'debug', 'yuxi-dev'), ['--data', data, '--port', String(bridgePort), '--simulated-ai'], { stdio: 'inherit' })

/** A command of the core, as the desktop UI sends it. */
async function core(cmd, args = {}) {
  const body = await fetch(`http://127.0.0.1:${bridgePort}/api`, { method: 'POST', body: JSON.stringify({ cmd, args }) }).then((r) => r.json())
  if (!body.ok) throw Object.assign(new Error(`${cmd}: ${body.error.message}`), { key: body.error.key })
  return body.data
}

const failures = []
let checks = 0
function check(condition, what) {
  checks++
  console.log(`   ${condition ? 'ok ' : 'FAIL'}  ${what}`)
  if (!condition) failures.push(what)
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
// A phone, at one device pixel per CSS pixel so the software renderer keeps up with the 3D view.
const context = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1, locale: 'es-CO' })
const page = await context.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(String(e)))
page.on('console', (m) => {
  // A page that answers 404 or 410 on purpose logs the failed load itself.
  if (m.type() === 'error' && !/status of 4(01|04|10|23)/.test(m.text())) pageErrors.push(m.text())
})
let shots = 0
const shot = async (name, settle = 600) => {
  await page.waitForTimeout(settle)
  await page.screenshot({ path: join(output, `${String(++shots).padStart(2, '0')}-${name}.png`) })
}
const id = (testId) => page.locator(`[data-testid="${testId}"]`)

try {
  await waitFor(`http://127.0.0.1:${bridgePort}/api`, 'the dev bridge')
  await waitFor(web, 'the web app')

  console.log('1. A project with two proposals, prices and a report')
  await core('app_info', { locale: 'es' })
  await core('session_login', { userId: 'admin' })
  const bundle = await core('project_create_sample')
  const projectId = bundle.project.id
  const { catalog } = await core('catalog_get')
  for (const turbine of catalog.turbines) await core('turbine_save', { turbine: { ...turbine, price: turbine.id === 'turbine-31' ? 950000 : 720000, includesLabor: true, laborPrice: 151515 } })
  for (const base of catalog.bases) await core('base_save', { base: { ...base, price: 120000 } })
  await core('coating_save', { coating: { ...catalog.coatings[0], pricePerM2: 18000, includesLabor: true, laborPricePerM2: 6500 } })
  const recommendation = await core('recommend', { projectId })
  const [first, second] = recommendation.alternatives.map((a) => a.proposal)
  // The example of the guide for clients is this same project as it comes, with that first alternative.
  const sampleToday = (await core('simulate', { projectId })).current.find((r) => r.scenarioId === 'mean-wind')
  await core('scenarios_day_night', { projectId, include: true })
  const project = (await core('project_get', { id: projectId })).project
  project.client = { name: 'Textiles del Valle', contact: 'Marta Ruiz', phone: '+57 300 555 0101', email: 'marta@textiles.example' }
  project.proposals = [
    {
      ...first,
      title: 'Extractores y pintura térmica',
      status: 'final',
      roofCoating: { coatingId: 'coating-thermal', coverage: 1 },
      // Two supply fans with a quoted price, to see them listed and the price travel only with the prices.
      supplyFans: [
        { id: 'I1', wall: 'D', positionM: 6, heightM: 2.5, diameterCm: 60, flowM3h: 8000, price: 4567000, modelId: null },
        { id: 'I2', wall: 'D', positionM: 14, heightM: 2.5, diameterCm: 60, flowM3h: 8000, price: 4567000, modelId: null },
      ],
      // Quoted with labour, except the supply fans, which have none of their own.
      includesLabor: true,
      note: 'Instalación en dos días, sin detener la operación.',
    },
    second,
  ]
  // A fan already on site that takes air out, and that the proposal turns around.
  const { model } = await core('project_get', { id: projectId })
  const installed = { id: 'X9', kind: 'exhaust_fan', quantity: 2, description: '', throatCm: null, areaM2: null, flowM3h: 4000, wall: 'B', spots: [], diameterCm: null, onRoof: false, roofSpots: [], confidence: 1, photos: [], origin: 'advisor' }
  await core('model_save', { projectId, model: { ...model.model, existingVentilation: [...model.model.existingVentilation, installed] } })
  project.proposals[0].installedFans = [{ id: 'X9', useAs: 'blows_in' }]
  await core('project_save', { project })
  await core('report_save', { projectId, pdfBase64: Buffer.from('%PDF-1.4\n% informe de prueba\n').toString('base64') })

  console.log('2. The administrator sets the service up and the advisor publishes')
  const settings = await core('settings_get')
  settings.share.baseUrl = web
  settings.branding.companyName = 'Ventilación Andina S.A.S.'
  await core('settings_save', { settings })
  let refused = null
  try {
    await core('share_credential_save', { credential: 'not-the-key-0123456789-abcdef' })
  } catch (e) {
    refused = e.key
  }
  check(refused === 'error.share.unauthorized', 'a key the service does not know is refused and not stored')
  const saved = await core('share_credential_save', { credential: key })
  check(saved.organization === 'Development' && saved.configured, 'the key is tested against the service before it is stored')

  // The preview of the link: a JPEG of the 3D view, as the desktop UI captures it.
  await page.setContent('<body style="margin:0;background:#0d6b80;color:white;font:600 40px sans-serif"><p style="padding:60px">Bodega</p></body>')
  const previewJpeg = `data:image/jpeg;base64,${(await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64')}`
  const options = { expiresInDays: 30, pin: null, includePrices: true, includeOptions: true, includeReport: true, locale: 'es' }
  const link = await core('share_publish', { projectId, options, previewJpeg })
  check(new RegExp(`^${web}/s/[A-Za-z0-9_-]{22}$`).test(link.url) && link.status === 'active' && link.proposalId === 'P1', 'publishing returns the address of the link')
  const token = link.url.split('/s/')[1]

  console.log('3. The client opens the link on a phone')
  const response = await page.goto(link.url)
  check(response.status() === 200 && response.headers()['x-robots-tag'] === 'noindex, nofollow' && response.headers()['cache-control'] === 'private, no-store', 'the page is served only to who has the link, and not indexed')
  await id('share-viewer').waitFor({ timeout: 60000 })
  check((await id('share-title').innerText()).includes('Bodega de 30'), 'it shows the project')
  check((await page.content()).includes('Ventilación Andina') && (await id('share-status').innerText()) === 'Propuesta final', 'it carries the company and says the proposal is the final one')
  const text = await page.locator('body').innerText()
  check(!/300 555|marta@|Marta Ruiz/.test(await page.content()), "the client's contact details are nowhere in the page")
  const temperatures = (await id('share-peak').innerText()).replace(/\s+/g, ' ')
  check(/Máxima pico del día \d+,\d °C/.test(temperatures) && /Promedio día y noche \d+,\d °C/.test(temperatures), 'it tells the peak temperature of the day apart from the average of the day and the night')
  check(/Renovaciones de aire por hora/i.test(text) && /→/.test(await id('share-summary').innerText()), 'the summary compares today with the proposal')
  await id('share-scene').locator('canvas').waitFor({ timeout: 60000 })
  await shot('link-top', 3500)
  // The client is told how to use the view, with the gestures of the device they hold.
  check((await id('viewer-roof').getAttribute('aria-pressed')) === 'true', 'the 3D view opens with the roof on')
  const help = await id('share-help-panel').innerText()
  check(/con los dedos/i.test(help) && !/botón izquierdo/.test(help) && ['Techo.', 'Corte.', 'Centrar.', 'Medidas.', 'Pausa.', 'Pantalla completa.'].every((name) => help.includes(name)), 'the page says how to use the view on a phone and what each button does')
  await id('share-help-panel').scrollIntoViewIfNeeded()
  await shot('link-help', 400)
  await id('share-help').click()
  check((await id('share-help-panel').count()) === 0, 'the guide folds away')
  await id('share-help').click()
  // A person scrolls with the wheel or a finger, not with `scrollIntoView`: the document itself has to
  // move, also when the gesture starts on the 3D view, which fills most of a phone's screen.
  const touch = await context.newCDPSession(page)
  const gestures = {
    wheel: async (x, y) => {
      await page.mouse.move(x, y)
      await page.mouse.wheel(0, 400)
    },
    // Touch by touch: `Input.synthesizeScrollGesture` moves no page at all in some browsers (Edge on Windows).
    finger: async (x, y) => {
      const at = (dy) => [{ x: Math.round(x), y: Math.round(y - dy) }]
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
      for (let dy = 20; dy <= 300; dy += 20) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(dy) })
        await page.waitForTimeout(16)
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    },
  }
  /** How far the document moves when the gesture starts on that part of the page. */
  const scrolledFrom = async (testId, gesture) => {
    await id(testId).evaluate((element) => element.scrollIntoView({ block: 'center' }))
    const box = await id(testId).boundingBox()
    const before = await page.evaluate(() => window.scrollY)
    await gestures[gesture](box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForTimeout(500)
    return (await page.evaluate(() => window.scrollY)) - before
  }
  for (const [testId, where] of [['share-summary', 'the text'], ['viewer3d', 'the 3D view']]) {
    for (const gesture of ['wheel', 'finger']) {
      const moved = await scrolledFrom(testId, gesture)
      check(moved > 50, `the page scrolls with the ${gesture} on ${where} (${Math.round(moved)} px)`)
    }
  }
  // The wheel left to the page is not lost on the view: it says how to zoom, and with Ctrl held it does.
  await scrolledFrom('viewer3d', 'wheel')
  check(await id('viewer-zoom-hint').isVisible(), 'a wheel turn on the 3D view says how to zoom')
  await page.keyboard.down('Control')
  const withCtrl = await scrolledFrom('viewer3d', 'wheel')
  await page.keyboard.up('Control')
  check(withCtrl === 0, 'with Ctrl held the wheel zooms the 3D view and the page stays where it is')
  await page.evaluate(() => window.scrollTo(0, 0))

  // The guide for clients opens beside the study, in its language, and its example is what the engine gives today.
  const [guide] = await Promise.all([context.waitForEvent('page'), id('share-guide').click()])
  await guide.waitForLoadState('load')
  const num = (value, digits = 1) => value.toLocaleString('es-CO', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const words = async (part) => (await part.innerText()).replaceAll('\u00a0', ' ')
  const guideText = await words(guide.locator('body'))
  check(new URL(guide.url()).pathname === '/guia' && (await guide.locator('html').getAttribute('lang')) === 'es' && !page.isClosed(), 'the figures of the summary lead to the guide, in a tab of its own')
  const [best] = recommendation.alternatives
  const example = await words(guide.locator('[data-testid="guide-example"]'))
  const rows = recommendation.current.map((a, i) => [`${num(a.ach)} → ${num(best.results[i].ach)}`, `${num(a.indoorTempC)} → ${num(best.results[i].indoorTempC)} °C`]).flat()
  const wrong = rows.filter((figure) => !example.includes(figure))
  check(wrong.length === 0 && example.includes(`${best.quantity} extractores`) && example.includes(`${num(best.inlets.louverAreaM2)} m²`), `the example of the guide has the figures of the engine${wrong.length > 0 ? `; it lacks ${wrong.join(', ')}` : ''}`)
  const design = recommendation.current.find((a) => a.isDesign)
  const airMissing = Math.round((recommendation.requiredFlowM3h - design.flowM3h) / 100) * 100
  const { roof } = sampleToday
  check([`${num(recommendation.volumeM3, 0)} m³`, `${num(recommendation.requiredFlowM3h, 0)} m³/h`, `${num(airMissing, 0)} m³/h hoy`, `${num(roof.outerSurfaceTempC, 0)} °C y ${num(roof.innerSurfaceTempC, 0)} °C hoy`, `unos ${num(roof.heatKw, 0)} kW`].every((figure) => guideText.includes(figure)), 'and so do the volume, the flows and the roof it explains')
  const shotGuide = async (name, target) => {
    await target.scrollIntoViewIfNeeded()
    await guide.waitForTimeout(400)
    await guide.screenshot({ path: join(output, `${String(++shots).padStart(2, '0')}-${name}.png`) })
  }
  await shotGuide('guide-top', guide.locator('[data-testid="guide-title"]'))
  const pictures = guide.locator('[data-testid="guide-example"] img')
  await shotGuide('guide-example', pictures.last())
  check((await pictures.evaluateAll((all) => all.every((img) => img.complete && img.naturalWidth > 0))) && (await pictures.count()) === 2, 'its pictures of the sample building load')
  check(await guide.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the guide fits a phone without sliding sideways')
  await guide.locator('[data-testid="guide-other-language"]').click()
  check((await guide.locator('[data-testid="guide-title"]').innerText()) === 'How to read your ventilation study' && new URL(guide.url()).pathname === '/guide', 'and it can be read in English')
  await guide.close()

  check((await id('share-proposal').innerText()).includes('Pintura térmica') && (await id('share-proposal').innerText()).includes('Cali'), 'it lists what is proposed, with the field test of the paint')
  check((await id('share-options').locator('tbody tr').count()) === 3, 'the options are compared with the building today')
  check(/\$\s?[\d.]+/.test(await id('share-quote').innerText()), 'the quote shows prices because the advisor included them')
  const quote = await id('share-quote').innerText()
  check((await id('share-installed-fans').innerText()).includes('2 que hoy sacan aire se invierten para inyectar aire de afuera.'), 'it says what is done with the fans already on site')
  check(quote.includes('Inyector de aire de 8.000 m³/h') && quote.includes('9.134.000'), 'the quote lists the air supply fans that are in its total')
  check(quote.includes('Mano de obra: ') && quote.includes('Total con mano de obra') && quote.includes('La mano de obra no incluye la instalación de: Inyector de aire'), 'the quote shows the labor and what it does not cover')
  const fits = await id('share-quote').locator('[data-slot="table-container"]').evaluate((box) => box.scrollWidth <= box.clientWidth + 1)
  check(fits, 'on a phone the quote fits without sliding it, subtotals included')
  check((await id('share-options').innerText()).includes('con mano de obra'), 'the options say which one is quoted with labor')
  check((await id('share-supply-fans').innerText()).includes('2 inyectores de aire en los muros (16.000 m³/h en total)') && (await id('share-supply-fans').innerText()).includes('Muros D'), 'it lists the air supply fans, their flow and their wall')
  for (const section of ['share-proposal', 'share-results', 'share-options', 'share-quote']) {
    await id(section).scrollIntoViewIfNeeded()
    await shot(`link-${section.slice(6)}`, 400)
  }
  await id('share-notes').locator('summary').click()
  await id('share-notes').scrollIntoViewIfNeeded()
  await shot('link-notes', 400)
  const pdf = await context.request.get(await id('share-download').getAttribute('href').then((href) => web + href))
  check(pdf.status() === 200 && pdf.headers()['content-type'] === 'application/pdf' && (await pdf.text()).startsWith('%PDF'), 'the report downloads from the link')
  await id('share-scene').scrollIntoViewIfNeeded()
  await id('share-variant-current').click()
  await shot('link-today', 2500)
  await id('share-locale-en').click()
  check((await id('share-proposal').locator('h2').innerText()) === 'What is proposed' && (await id('share-status').innerText()) === 'Final proposal', 'the client can read it in English')
  await id('share-locale-es').click()

  console.log('4. The link in a chat, and what the advisor sees')
  const preview = await fetch(link.url, { headers: { 'User-Agent': 'WhatsApp/2.23.20.0 A' } }).then((r) => r.text())
  check(preview.includes(`<meta property="og:image" content="${web}/api/v1/view/${token}/files/preview.jpg"`) && preview.includes('og:title') && preview.includes('Textiles del Valle'), 'a chat preview gets the title, the client and the image')
  const image = await fetch(`${web}/api/v1/view/${token}/files/preview.jpg`)
  check(image.status === 200 && image.headers.get('content-type') === 'image/jpeg', 'the preview image is served')
  const [listed] = await core('shares_list', { projectId })
  const openedOnce = listed.views === 1 && !!listed.lastViewedAt && listed.status === 'active'
  // When it fails, what the service answered tells a double count from a list that did not refresh.
  if (!openedOnce) console.log('      listed:', JSON.stringify({ views: listed.views, lastViewedAt: listed.lastViewedAt, status: listed.status }))
  check(openedOnce, 'the advisor sees the client opened it once (previews do not count)')

  console.log('5. The same link, replaced and protected with a PIN')
  const updated = await core('share_update', { shareId: link.id, options: { ...options, pin: '4821', includePrices: false, includeOptions: false } })
  check(updated.url === link.url && updated.revision === 2 && updated.hasPin, 'updating keeps the address')
  await context.clearCookies()
  await page.goto(link.url)
  check((await id('share-state').innerText()) === 'Este estudio está protegido' && !(await page.content()).includes('Textiles'), 'with a PIN the page tells nothing until it is typed')
  await id('share-pin').fill('0000')
  await id('share-pin-open').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="share-pin-error"]')?.textContent?.includes('Intentos restantes: 4'))
  check(true, 'a wrong PIN says how many attempts are left')
  await shot('link-pin')
  await id('share-pin').fill('4821')
  await id('share-pin-open').click()
  await id('share-viewer').waitFor({ timeout: 60000 })
  check((await id('share-quote').count()) === 0 && (await id('share-options').count()) === 0, 'the replaced link no longer shows prices or the other options')
  check(!(await page.content()).includes('4567000'), 'without prices, the quoted price of the supply fans is not in the page')
  const bare = await page.content()
  check(!bare.includes('151515') && !bare.includes('151.515') && !/mano de obra/i.test(bare), 'without prices, nothing is said about labor')
  await page.reload()
  await id('share-viewer').waitFor({ timeout: 60000 })
  check(true, 'the browser is remembered after the PIN')

  console.log('6. Revoked, and links that never were')
  const revoked = await core('share_revoke', { id: link.id })
  check(revoked.status === 'revoked', 'the advisor revokes the link')
  const gone = await page.goto(link.url)
  check(gone.status() === 410 && (await id('share-state').innerText()) === 'Este enlace ya no está disponible', 'a revoked link no longer opens')
  check((await fetch(`${web}/api/v1/view/${token}/files/report.pdf`)).status === 404, 'and neither do its files')
  await shot('link-revoked')
  const missing = await page.goto(`${web}/s/AAAAAAAAAAAAAAAAAAAAAA`)
  check(missing.status() === 404 && (await id('share-state').innerText()) === 'Este enlace no existe', 'an address that is not a link says so')
} catch (e) {
  failures.push(`the test stopped: ${e.message.split('\n')[0]}`)
  console.log(e)
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => undefined)
} finally {
  await browser.close()
  bridge.kill()
  starting.kill()
  try {
    astro('stop')
  } catch {}
  rmSync(data, { recursive: true, force: true })
}

if (pageErrors.length) {
  console.log('\nErrors logged by the page:')
  for (const e of [...new Set(pageErrors)].slice(0, 20)) console.log('  ', e)
}
console.log(`\n${checks - failures.length}/${checks} checks passed, ${pageErrors.length} page errors. Screenshots in e2e/output-share/`)
if (failures.length || pageErrors.length) {
  for (const f of failures) console.log('  FAILED:', f)
  process.exit(1)
}
