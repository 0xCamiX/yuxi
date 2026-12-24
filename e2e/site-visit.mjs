// End-to-end test of the site visit form: a phone-sized browser fills it as an
// advisor would at the building, without signal at the end, and the real core
// (through the dev bridge) imports the file it makes and simulates it.
//
//   cargo build -p yuxi-dev && npm run share:build && npm run e2e:visit
//
// Screenshots, the file and the printed lists go to e2e/output-visit/. The run
// fails on any failed check or any error logged by the page.

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'e2e', 'output-visit')
const site = join(root, 'apps', 'share', '.vercel', 'output', 'static')
const data = mkdtempSync(join(tmpdir(), 'yuxi-visit-'))
const [bridgePort, webPort] = [4587, 4597]
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

// The page as it is deployed: static files, with /visita answering its index.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
const web = createServer((request, response) => {
  const path = normalize(new URL(request.url, 'http://x').pathname)
  try {
    const file = join(site, extname(path) ? path : join(path, 'index.html'))
    const content = readFileSync(file)
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(content)
  } catch {
    response.writeHead(404).end()
  }
}).listen(webPort, '127.0.0.1')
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

const browser = await chromium.launch()
const context = await browser.newContext({ ...devices['Pixel 7'], locale: 'es-CO', permissions: ['geolocation'], geolocation: { latitude: 6.143217, longitude: -75.378954, accuracy: 7 }, acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(6_000)
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(String(e)))
page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_CONNECTION_REFUSED/.test(m.text() + m.location().url) && pageErrors.push(m.text()))
let shots = 0
const shot = async (name) => {
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(output, `${String(++shots).padStart(2, '0')}-${name}.png`) })
}
const id = (testId, within = page) => within.locator(`[data-testid="${testId}"]`)
/** The control under a label, whose text is followed by a hint in the same element. */
const control = (within, label) => within.locator('label', { has: page.locator(`span:text-is("${label}")`) }).locator('input, textarea, button').first()
const fill = async (within, label, value) => {
  const field = control(within, label)
  await field.fill(String(value))
  await field.blur()
}
const choose = async (within, label, option) => {
  await control(within, label).click()
  await page.getByRole('option', { name: option }).first().click()
}

try {
  for (let i = 0; i < 100 && !(await core('app_info', { locale: 'es' }).catch(() => null)); i++) await page.waitForTimeout(100)
  await core('session_login', { userId: 'admin' })

  console.log('1. The form starts with the location of the phone')
  await page.goto(`http://127.0.0.1:${webPort}/visita`)
  await id('visit-form').waitFor()
  await shot('start')
  check((await page.locator('section h2').first().textContent()) === 'Ubicación', 'the first section is the location')
  check(await id('visit-download').isDisabled(), 'there is no file without the required data')
  await id('visit-gps').click()
  await page.getByText('Punto tomado').waitFor()
  check((await id('visit-gps-status').textContent()).includes('7 m'), 'the phone gives its point and says how accurate it is')
  const place = id('visit-place')
  check((await control(place, 'Latitud').inputValue()).startsWith('6,143217'), 'the coordinates are written in their fields')
  await fill(place, 'Altitud', 2125)
  await fill(place, 'Ciudad o municipio', 'Rionegro')
  await shot('location')

  const denied = await browser.newContext({ ...devices['Pixel 7'], locale: 'es-CO' })
  const other = await denied.newPage()
  await other.goto(`http://127.0.0.1:${webPort}/visita`)
  await id('visit-gps', other).click()
  await other.getByText('El celular no dio la ubicación').waitFor()
  await id('visit-locale-en', other).click()
  await other.getByRole('heading', { name: 'Site visit form' }).waitFor()
  check(true, 'a phone that does not give its location says what to do, and the form is also in English')
  await denied.close()

  console.log('2. The building')
  await fill(id('visit-project'), 'Nombre del proyecto', 'Bodega de prueba')
  await fill(id('visit-project'), 'Quién hace la visita', 'Asesor de prueba')
  await choose(id('visit-use'), 'Tipo de recinto', 'Bodega')
  await fill(id('visit-use'), 'Personas en jornada', 12)
  await fill(id('visit-use'), 'Temperatura adentro ahora', '31,5')
  const sizes = id('visit-sizes')
  for (const [label, value] of [['Largo (muros A y C)', '40'], ['Ancho (muros B y D)', '20,5'], ['Altura al alero', 6], ['Altura en lo más alto', '8,2']]) await fill(sizes, label, value)
  await choose(sizes, 'O elija hacia dónde mira', /^oeste/)
  check((await control(sizes, 'Rumbo de la fachada A').inputValue()) === '270', 'picking west writes its bearing')
  await shot('sizes')
  await choose(id('visit-roof'), 'Forma', /Dos aguas/i)
  await choose(id('visit-roof'), 'Teja', /met/i)
  await id('visit-roof').getByRole('button', { name: 'No tiene' }).click()
  await id('visit-walls').getByText('Compartido con el vecino').nth(3).click()

  console.log('3. Openings, heat and fans')
  await id('visit-add-opening').click()
  const gate = id('visit-opening-1')
  await choose(gate, 'Muro', /^Muro A|^A/)
  for (const [label, value] of [['Ancho', 4], ['Alto', '4,5'], ['Del extremo izquierdo del muro a su centro', 10]]) await fill(gate, label, value)
  await id('visit-add-opening').click()
  const windows = id('visit-opening-2')
  await choose(windows, 'Muro', /^Muro B|^B/)
  for (const [label, value] of [['Ancho', 2], ['Alto', 1], ['Del piso a su borde de abajo', 3], ['Parte que abre', 50], ['Cuántas iguales', 4]]) await fill(windows, label, value)
  await windows.scrollIntoViewIfNeeded()
  await shot('openings')
  await id('visit-typical-heat').click()
  await page.getByRole('option', { name: /Horno industrial/ }).click()
  await fill(id('visit-heat-1'), 'Calor que entrega cada una', 7500)
  await fill(id('visit-heat-1'), 'Desde el muro D', 5)
  await fill(id('visit-heat-1'), 'Desde la fachada A', 4)
  await id('visit-heat-1').scrollIntoViewIfNeeded()
  await shot('heat')
  await id('visit-add-vent').click()
  await fill(id('visit-vent-1'), 'Cuántos', 6)
  await fill(id('visit-vent-1'), 'Diámetro de la garganta', 60)
  await id('visit-add-vent').click()
  const fan = id('visit-vent-2')
  await choose(fan, 'Tipo', 'Ventilador de extracción')
  await fill(fan, 'Caudal de cada uno', 9000)
  await choose(fan, 'Dónde está', 'Sobre la cubierta')
  await fan.scrollIntoViewIfNeeded()
  await shot('fans')

  console.log('4. Thermal pictures')
  const drawing = await context.newPage()
  await drawing.setViewportSize({ width: 640, height: 480 })
  await drawing.setContent('<body style="margin:0;height:100vh;background:radial-gradient(circle at 60% 40%,#fff,#fd0 12%,#f40 28%,#80a 55%,#114)">')
  const picture = await drawing.screenshot({ type: 'jpeg', quality: 90 })
  await drawing.close()
  await id('visit-thermal-choose').setInputFiles([{ name: 'IR_0001.jpg', mimeType: 'image/jpeg', buffer: picture }, { name: 'IR_0002.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([picture, Buffer.from('radiometric')]) }])
  await id('visit-thermal-2').waitFor()
  await id('visit-thermal-1').getByRole('button', { name: 'Techo por dentro' }).click()
  await fill(id('visit-thermal-1'), 'Temperatura más alta que marca', '52,4')
  await fill(id('visit-thermal-2'), 'Qué punto es', 'Junto al horno')
  await id('visit-thermal-choose').setInputFiles([{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') }])
  await page.getByText('No se pudo abrir o guardar esta foto: broken.jpg.').waitFor()
  check((await id('visit-thermal-3').count()) === 0, 'a file that is not a picture is rejected with its name')
  await id('visit-thermal-1').scrollIntoViewIfNeeded()
  await shot('thermal')

  console.log('5. Without signal')
  await page.evaluate(() => navigator.serviceWorker.ready)
  // The page is ready for no signal once its files are kept.
  await page.waitForFunction(async () => (await (await caches.open('yuxi-visita')).keys()).some((r) => r.url.endsWith('/visita')))
  web.closeAllConnections()
  await new Promise((done) => web.close(done))
  await page.reload()
  await id('visit-form').waitFor()
  check((await control(id('visit-project'), 'Nombre del proyecto').inputValue()) === 'Bodega de prueba', 'the form opens again without network, with what was written')
  await id('visit-thermal-1').locator('img').waitFor()
  check(true, 'the thermal pictures are still there')
  await id('visit-notes').locator('textarea').fill('Más calor entre 2 y 4 de la tarde.')
  await id('visit-finish').scrollIntoViewIfNeeded()
  await shot('finish')
  const [download] = await Promise.all([page.waitForEvent('download'), id('visit-download').click()])
  const file = join(output, download.suggestedFilename())
  await download.saveAs(file)
  check(/^visita-bodega-de-prueba-\d{4}-\d\d-\d\d\.yuxi$/.test(download.suggestedFilename()), 'the file is named after the project and the day')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  check(!wide, 'nothing is wider than the phone')

  console.log('6. Printed lists')
  await page.evaluate(() => (window.print = () => {}))
  for (const [button, name] of [['visit-print', 'filled'], ['visit-print-blank', 'blank']]) {
    await id(button).click()
    await page.pdf({ path: join(output, `${name}.pdf`), format: 'Letter', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } })
  }
  check((await id('visit-sheet').textContent()).includes('☐'), 'the blank list has boxes to tick')

  console.log('7. The file in Yuxi')
  await core('project_import', { path: file })
  const [{ id: projectId }] = await core('projects_list')
  const bundle = await core('project_get', { id: projectId })
  const { project, photos } = bundle
  const model = bundle.model.model
  check(project.name === 'Bodega de prueba' && project.location.city === 'Rionegro' && project.location.lat === 6.143217 && project.location.altitudeM === 2125, 'the project keeps its name and its point')
  // The same defaults a project made by hand gets.
  const twin = (await core('project_create', { name: 'twin', use: 'warehouse' })).project.parameters
  check(twin.targetAch === project.parameters.targetAch && twin.loads.heatPerPersonW === project.parameters.loads.heatPerPersonW && twin.loads.lightingWM2 === project.parameters.loads.lightingWM2, 'the parameters match a project made in the app')
  check(project.parameters.loads.people === 12, 'the people per shift arrive')
  check(model.envelope.lengthM === 40 && model.envelope.widthM === 20.5 && model.envelope.eaveHeightM === 6 && model.envelope.ridgeHeightM === 8.2 && model.envelope.wallAAzimuthDeg === 270, 'the measurements arrive')
  check(model.roof.material === 'metal' && model.walls.D.partyWall, 'the roofing and the shared wall arrive')
  check(model.openings.length === 5 && model.openings[0].kind === 'gate' && model.openings[0].positionM === 10, 'the gate and the four windows arrive')
  check(model.heatSources[0].powerKw === 7.5 && model.heatSources[0].xM === 5, 'the watts of the oven arrive as 7.5 kW, in their place')
  check(model.existingVentilation[0].quantity === 6 && model.existingVentilation[1].onRoof && model.existingVentilation[1].flowM3h === 9000, 'the fans and turbines arrive')
  check(model.questions.some((q) => q.internal && q.answer.includes('Más calor entre 2 y 4')), 'the notes arrive as an answered question, for the advisor only')
  check(photos.length === 2 && photos[0].shot === 'thermal' && photos[0].thermal.place === 'Techo por dentro' && photos[0].thermal.tempC === 52.4 && !photos[0].included, 'the thermal pictures arrive with their point, out of the AI analysis')
  check((await core('photo_image', { id: photos[0].id, full: true })).url.length > 5000, 'the picture opens')
  const again = await core('project_import', { path: file }).catch((e) => e.key)
  check(again === 'project.import.exists', 'importing the visit twice asks before replacing')
  const { findings } = await core('model_validate', { model })
  check(!findings.some((f) => f.severity === 'error'), `the model has no errors ${JSON.stringify(findings.filter((f) => f.severity === 'error'))}`)

  check(pageErrors.length === 0, `no errors in the page ${pageErrors.join(' | ')}`)
} catch (error) {
  failures.push(String(error))
  console.error(error)
  await shot('failure').catch(() => {})
} finally {
  await browser.close()
  bridge.kill()
  web.close()
  await new Promise((r) => setTimeout(r, 300))
  rmSync(data, { recursive: true, force: true, maxRetries: 5 })
}
console.log(failures.length === 0 ? `\n${checks} checks passed` : `\n${failures.length} of ${checks} failed:\n- ${failures.join('\n- ')}`)
process.exit(failures.length === 0 ? 0 : 1)
