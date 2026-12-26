// End-to-end test: the built UI (`npm run build`) against the real core,
// through the dev bridge with the simulated AI.
//
//   npm run build && cargo build -p yuxi-dev && npm run e2e
//
// It walks the sample project (model with its heat sources, climate,
// simulation, several proposals with thermal paint, PDF report), the
// administration screens, the keyboard and the preferences
// (language, units, theme), then a new project with photos (import, simulated
// analysis, missing-data assistant). Screenshots go to e2e/output/. The run
// fails on any failed check or any error logged by the page.

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { chromium } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'e2e', 'output')
const data = mkdtempSync(join(tmpdir(), 'yuxi-e2e-'))
const port = 4588
const base = `http://127.0.0.1:${port}`
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

/** Synthetic PNG with a crisp checkerboard: it passes the sharpness check. */
function png(path, width, height, seed) {
  const crc = (buf) => {
    let c = ~0
    for (const b of buf) {
      c ^= b
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    return ~c >>> 0
  }
  const chunk = (type, body) => {
    const t = Buffer.concat([Buffer.from(type), body])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(body.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(t))
    return Buffer.concat([length, t, sum])
  }
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const light = (Math.floor(x / 37) + Math.floor(y / 29) + seed) % 2 === 0
      const i = y * (width * 3 + 1) + 1 + x * 3
      rows[i] = light ? 200 : 90 + seed * 9
      rows[i + 1] = light ? 190 : 100
      rows[i + 2] = light ? 170 : 110 + ((x * 7 + y * 3) % 23)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]))
  return path
}

const bridge = spawn(join(root, 'target', 'debug', 'yuxi-dev'), ['--data', data, '--port', String(port), '--static', join(root, 'apps', 'desktop', 'dist'), '--simulated-ai'], { stdio: 'inherit' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 50; i++) {
  if (await fetch(base).then((r) => r.ok).catch(() => false)) break
  await sleep(100)
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'en-US' })
const page = await context.newPage()

const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(String(e)))
page.on('console', (m) => {
  if (m.type() === 'error') pageErrors.push(m.text())
})

const failures = []
let checks = 0
function check(condition, what) {
  checks++
  if (condition) console.log(`   ok  ${what}`)
  else {
    console.log(`   FAIL  ${what}`)
    failures.push(what)
  }
}
let shots = 0
async function shot(name, settle = 500) {
  await page.waitForTimeout(settle)
  await page.screenshot({ path: join(output, `${String(++shots).padStart(2, '0')}-${name}.png`) })
}
const id = (testId) => page.locator(`[data-testid="${testId}"]`)
/** Runs a command of the palette, once the previous one has closed it. */
const command = async (query) => {
  await page.locator('[cmdk-input]').waitFor({ state: 'hidden' })
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('[cmdk-input]').waitFor()
  await page.keyboard.type(query)
  await page.keyboard.press('Enter')
}
const step = async (name) => {
  await id(`step-${name}`).click()
  await id(`${name === 'simulation' ? 'simulation' : name}-step`).waitFor({ timeout: 20000 })
}
/** Opens the results tab of the simulation inspector (the scenario tab shows first). */
const results = async () => {
  await id('simulation-step').getByRole('tab').nth(1).click()
  await id('simulation-stats').waitFor({ timeout: 30000 })
}
const saved = () => page.locator('[data-save-state="saved"]').waitFor({ timeout: 15000 })
/** The numeric input of the field labelled `label` inside `scope`. */
const field = (scope, label) => scope.locator('label', { hasText: label }).locator('input').first()
async function openPage(path) {
  await page.goto(base + path)
  await page.locator('[data-slot="sidebar"]').waitFor()
}
const api = (cmd, args = {}) =>
  page.evaluate(([c, a]) => fetch('/api', { method: 'POST', body: JSON.stringify({ cmd: c, args: a }) }).then((r) => r.json()), [cmd, args])

try {
  console.log('1. Sign in and sample project')
  await page.goto(base)
  // First launch on this device: the language is asked before the installation is seeded.
  await id('language-gate').getByRole('button', { name: 'English' }).click()
  await page.getByText('Who is working?').waitFor()
  await shot('sign-in')
  await page.getByRole('button', { name: /Administrator/ }).click()
  await id('projects-screen').waitFor()
  check(await page.getByText('Ventilation simulator').first().isVisible(), 'first run is seeded and shown in English')
  await shot('projects-empty')
  await id('project-sample').first().click()
  await page.waitForURL('**/project.html**')
  await id('stepper').waitFor()
  await shot('workspace')
  check(await page.evaluate(() => getComputedStyle(document.body).overflow === 'hidden' && document.documentElement.scrollHeight <= window.innerHeight), 'the app is a fixed shell: the document itself does not scroll')
  // The installed app blocks the styles a library adds by script, and this browser does not: the toasts need theirs in a file.
  check(
    await page.evaluate(() => [...document.styleSheets].some((s) => s.href && [...s.cssRules].some((r) => r.selectorText?.includes('[data-sonner-toaster]') && r.style.position === 'fixed'))),
    'the styles of the notifications come in a file of the app',
  )
  const projectId = new URL(page.url()).searchParams.get('id')
  const heatSources = async () => (await api('project_get', { id: projectId })).data.model.model.heatSources

  console.log('2. Building model and 3D view')
  await step('model')
  await id('viewer3d').locator('canvas').waitFor()
  await shot('model-3d', 1800)
  check((await id('model-geometry').count()) > 0, 'derived geometry (volume, roof area) is shown')
  check((await id('viewer-roof').getAttribute('aria-pressed')) === 'true', 'the 3D view opens with the roof on')
  // Lifted, and left like that: the heat sources are dragged by their colour further down.
  await page.keyboard.press('r')
  await shot('model-roof-hidden', 700)
  check((await id('viewer-roof').getAttribute('aria-pressed')) === 'false', 'the key R lifts the roof')
  // Edit a dimension, see it saved as a new version, undo it.
  const ridge = field(id('model-step'), 'ridge')
  if (await ridge.count()) {
    const before = await ridge.inputValue()
    await ridge.fill('9')
    await ridge.blur()
    await saved()
    await page.keyboard.press('ControlOrMeta+z')
    await page.waitForTimeout(400)
    check((await ridge.inputValue()) === before, 'Ctrl/Cmd+Z undoes a model edit')
    await saved()
  }
  // Heat: the roof with the temperature measured on it, and a hot zone known by its own.
  await id('model-tab-heat').click()
  await id('heat-roof').waitFor()
  const roofTop = field(id('heat-roof'), 'on top')
  await roofTop.fill('58')
  await roofTop.blur()
  await saved()
  await id('heat-add').click()
  await id('heat-add-temperature').click()
  const zone = id('heat-H2')
  await zone.waitFor()
  const surface = field(zone, 'Surface temperature')
  await surface.fill('90')
  await surface.blur()
  await saved()
  let sources = await heatSources()
  check(sources.length === 2 && sources[1].surfaceTempC === 90 && sources[1].powerKw === null && sources[1].lengthM === 1, 'a hot zone is added as a 1 m box with its measured temperature')
  // Drag a red box in the 3D view: the pointer is put on the reddest spot of the canvas.
  await page.waitForTimeout(900)
  const grab = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="viewer3d"] canvas')
    const copy = document.createElement('canvas')
    copy.width = canvas.width
    copy.height = canvas.height
    const ctx = copy.getContext('2d')
    ctx.drawImage(canvas, 0, 0)
    const { data, width, height } = ctx.getImageData(0, 0, copy.width, copy.height)
    const red = (x, y) => {
      const i = 4 * (y * width + x)
      // The warm air over a box is orange: its green is well above its blue.
      return data[i] > 170 && data[i] - data[i + 1] > 70 && data[i] - data[i + 2] > 70 && data[i + 1] - data[i + 2] < 30
    }
    // The pixel with the most red around it is well inside a box.
    let best = null
    for (let y = 8; y < height - 8; y += 4) {
      for (let x = 8; x < width - 8; x += 4) {
        if (!red(x, y)) continue
        let n = 0
        for (let dy = -8; dy <= 8; dy += 4) for (let dx = -8; dx <= 8; dx += 4) n += red(x + dx, y + dy) ? 1 : 0
        if (!best || n > best.n) best = { x, y, n }
      }
    }
    if (!best) return null
    const rect = canvas.getBoundingClientRect()
    return { x: rect.left + (best.x * rect.width) / width, y: rect.top + (best.y * rect.height) / height }
  })
  check(!!grab, 'the heat sources are drawn as red boxes')
  if (grab) {
    await page.mouse.move(grab.x, grab.y)
    await page.mouse.down()
    await page.mouse.move(grab.x - 70, grab.y + 10, { steps: 8 })
    await page.mouse.up()
    await saved()
    const moved = await heatSources()
    check(moved.some((h, i) => h.xM !== sources[i].xM || h.yM !== sources[i].yM), 'dragging a red box in the 3D view moves that heat source')
    sources = moved
  }
  await shot('model-heat', 900)
  // A typical machine comes as a box of its usual size, height included.
  await id('heat-add').click()
  await id('heat-add-small_industrial_oven').click()
  await id('heat-H3').waitFor()
  await saved()
  const oven = (await heatSources())[2]
  check(!!oven && oven.powerKw === 5 && oven.lengthM === 1.2 && oven.widthM === 1 && oven.heightM === 1.8, 'a typical machine is added with its usual length, width and height')
  await id('heat-H3').getByRole('button', { name: 'Remove the heat source' }).click()
  await id('heat-H3').waitFor({ state: 'detached' })
  await saved()

  // Exhaust fans already installed: placed on a facade, then moved to the roof.
  const installed = async () => (await api('project_get', { id: projectId })).data.model.model.existingVentilation.at(-1)
  const dragBy = async (target, dx, dy) => {
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 6 })
    await page.mouse.up()
    await saved()
  }
  await id('vent-add').click()
  await saved()
  const { id: fanId } = await installed()
  const fanCard = id(`vent-${fanId}`)
  await fanCard.getByRole('combobox', { name: 'Kind of ventilation' }).click()
  await page.getByRole('option', { name: 'Exhaust fan' }).click()
  const perUnit = field(fanCard, 'Flow per unit')
  await perUnit.fill('6000')
  await perUnit.blur()
  await id(`vent-place-${fanId}`).click()
  await page.getByRole('option', { name: 'Wall D' }).click()
  await saved()
  await dragBy(id(`facade-fan-existing-${fanId}`), 40, 15)
  const inWall = await installed()
  check(inWall.kind === 'exhaust_fan' && inWall.wall === 'D' && !inWall.onRoof && inWall.spots.length === 1 && inWall.spots[0].positionM > 10.5, 'an installed exhaust fan is placed on a facade by dragging it')
  await shot('model-exhaust-facade', 500)
  await id(`vent-place-${fanId}`).click()
  await page.getByRole('option', { name: 'On the roof' }).click()
  await saved()
  await dragBy(id(`vent-roof-${fanId}`).locator('[data-unit]').first(), -40, 25)
  const above = await installed()
  check(above.onRoof && above.wall === null && above.roofSpots.length === 1 && above.roofSpots[0][0] < 14, 'and on the roof, on its plan')
  await shot('model-exhaust-roof', 500)
  await fanCard.getByRole('button', { name: 'Remove' }).click()
  await fanCard.waitFor({ state: 'detached' })
  await saved()

  // Ceiling grilles, each with its size and its place: together they are the area the air crosses.
  const ceiling = async () => (await api('project_get', { id: projectId })).data.model.model.roof.ceiling
  await id('model-tab-envelope').click()
  await id('model-step').getByRole('button', { name: /^Ceiling/ }).click()
  await page.getByLabel('The building has a ceiling').click()
  await id('grille-add').click()
  await id('grille-C1').waitFor()
  const grilleLength = field(id('grille-C1'), 'Length')
  await grilleLength.fill('1.2')
  await grilleLength.blur()
  await id('grille-C1').getByRole('button', { name: 'Duplicate grille' }).click()
  await id('grille-C2').waitFor()
  await saved()
  const withGrilles = await ceiling()
  check(withGrilles.exists && withGrilles.connection === 'grilles' && withGrilles.grilles.length === 2 && Math.abs(withGrilles.grilleAreaM2 - 1.44) < 1e-9, 'ceiling grilles are added one by one and their sizes give the grille area')
  // The copy is the selected one: the arrow keys move it over the ceiling.
  await page.keyboard.press('Shift+ArrowLeft')
  await saved()
  const nudged = (await ceiling()).grilles[1]
  check(Math.abs(nudged.xM - (withGrilles.grilles[1].xM - 0.5)) < 1e-9, 'the arrow keys move the selected grille')
  await shot('model-ceiling-grilles', 900)
  // Back to a building without a ceiling for the rest of the run.
  await page.getByLabel('The building has a ceiling').click()
  await saved()
  check(!(await ceiling()).exists, 'the ceiling can be taken away again')

  // The volume of air to renew, over the 3D view of the model.
  await id('air-card').waitFor({ timeout: 30000 })
  await page.getByText('Has to come in', { exact: false }).first().waitFor()
  check(/^[\d,.]+ m³$/.test((await id('air-volume').innerText()).trim()), 'the model says how much air has to be renewed')
  await shot('model-air', 800)

  console.log('3. Climate and scenarios')
  await step('climate')
  const listedScenarios = await id('scenarios').locator('tbody tr').count()
  check(listedScenarios >= 3, 'the three default scenarios are listed')
  // The average of the day and the night comes in and goes out with its switch, and stays in for the simulation and the report.
  const climateScenarios = async () => (await api('project_get', { id: projectId })).data.project.scenarios
  const dayNight = id('scenarios-day-night').getByRole('switch')
  const toggleDayNight = async (rows) => {
    await dayNight.click()
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="scenarios"] tbody tr').length === n, rows, { timeout: 15000 })
  }
  check(/peak temperature of the day/.test(await id('scenarios-day-night').innerText()), 'the climate says its scenarios use the peak temperature of the day')
  await toggleDayNight(listedScenarios + 1)
  const withAverage = await climateScenarios()
  const average = withAverage.find((s) => s.kind === 'day_night')
  const peak = withAverage.find((s) => s.kind === 'mean_wind')
  check(average.outdoorTempC === peak.dailyMeanTempC && average.outdoorTempC < peak.outdoorTempC && peak.isDesign && !average.isDesign, 'the switch adds the average of the day and the night and leaves the design scenario alone')
  await toggleDayNight(listedScenarios)
  check(!(await climateScenarios()).some((s) => s.kind === 'day_night'), 'and takes it out again')
  await toggleDayNight(listedScenarios + 1)
  await shot('climate')

  console.log('4. Simulation of the current state')
  await step('simulation')
  await id('viewer3d').locator('canvas').waitFor()
  check((await id('wind-rose').count()) > 0, 'the wind rose lets the user choose where the wind comes from')
  await shot('simulation-scenario', 2500)
  await results()
  check(await id('simulation-roof').getByText('On top of the roof').isVisible(), 'the simulation reports the roof as a heat source, on top and below')
  check(await id('simulation-roof').getByText('measured on site').isVisible(), 'the roof is fitted to the temperature measured on site')
  check(await id('simulation-heat').getByText('from its 90.0 °C').isVisible(), 'the heat of the hot zone is derived from its measured temperature')
  await shot('simulation-current', 800)
  await page.keyboard.press('c')
  await shot('simulation-by-velocity', 900)
  await page.keyboard.press('c')

  console.log('5. Proposal: recommendation, layout strategies, roof plan')
  await step('proposal')
  await id('proposal-alternative').first().waitFor({ timeout: 30000 })
  await shot('proposal-alternatives')
  await id('proposal-apply').first().click()
  await saved()
  await id('proposal-step').getByRole('tab', { name: 'Proposal', exact: true }).click()
  await id('proposal-group').first().waitFor()
  await saved()
  check((await id('proposal-cost').count()) > 0, 'the proposal shows its cost summary')
  // Thermal paint on the roof of the same proposal.
  await id('proposal-coating-product').click()
  await page.getByRole('option', { name: 'Thermal roof paint' }).click()
  await saved()
  check(await id('proposal-coating').getByText('less on the roof surface (Cali)').isVisible(), 'the thermal paint shows the field test behind it')
  await id('air-advice-short').waitFor({ timeout: 30000 })
  check((await id('air-volume').innerText()).includes('4,200'), 'the 3D view of the proposal shows the volume to renew')
  await shot('proposal-applied', 1500)
  // A second option from the recommendation; the first one is chosen as final.
  await id('proposal-step').getByRole('tab', { name: 'Recommendation' }).click()
  await id('proposal-add-option').last().click()
  await saved()
  await id('proposal-tab-options').click()
  await id('proposal-option-P2').waitFor()
  await id('proposal-option-final-P1').click()
  await saved()
  await id('proposal-option-P2').getByText('per hour').waitFor({ timeout: 30000 })
  await shot('proposal-options', 600)
  await id('proposal-option-open-P1').click()
  await saved()
  const withOptions = (await api('project_get', { id: projectId })).data.project
  check(withOptions.proposals.length === 2 && withOptions.activeProposalId === 'P1', 'the project keeps two proposals and opens the first one')
  check(withOptions.proposals[0].status === 'final' && withOptions.proposals[1].status === 'draft' && !!withOptions.proposals[0].roofCoating, 'one proposal is final (with the paint) and the other stays a draft')
  await page.keyboard.press('v')
  await id('roof-plan').waitFor()
  await shot('proposal-roof-plan')
  // A box over the left half of the roof picks its turbines; dragging one moves them all by the same distance.
  const layout = async () => (await api('project_get', { id: projectId })).data.project.proposals.find((p) => p.id === 'P1').groups.flatMap((g) => g.positions)
  const before = await layout()
  const spots = await page.locator('[data-testid="roof-plan"] [data-unit]').evaluateAll((all) => all.map((c) => c.getBoundingClientRect()).map((r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })))
  const xs = spots.map((s) => s.x)
  const middle = (Math.min(...xs) + Math.max(...xs)) / 2
  const expected = spots.map((s, i) => i).filter((i) => spots[i].x < middle)
  await page.mouse.move(Math.min(...xs) - 20, Math.min(...spots.map((s) => s.y)) - 20)
  await page.mouse.down()
  await page.mouse.move(middle, Math.max(...spots.map((s) => s.y)) + 20, { steps: 6 })
  await page.mouse.up()
  check((await id('plan-picked').getAttribute('data-count')) === String(expected.length) && expected.length > 1, 'a box over the roof plan picks the turbines inside it')
  const held = spots[expected[0]]
  await page.mouse.move(held.x, held.y)
  await page.mouse.down()
  await page.mouse.move(held.x + 40, held.y, { steps: 6 })
  await page.mouse.up()
  await saved()
  const after = await layout()
  const shifts = after.map((p, i) => [p[0] - before[i][0], p[1] - before[i][1]])
  const [dx, dy] = shifts[expected[0]]
  check(dx !== 0 && shifts.every((s, i) => (expected.includes(i) ? Math.abs(s[0] - dx) < 0.02 && Math.abs(s[1] - dy) < 0.02 : s[0] === 0 && s[1] === 0)), 'the picked turbines move together and the others stay')
  await shot('proposal-roof-plan-picked')
  await page.keyboard.press('Escape')
  check((await id('plan-picked').getAttribute('data-count')) === '0', 'Escape lets go of the picked turbines')
  await page.keyboard.press('v')
  // A third option with air supply fans alone, sized by the core for the target.
  await id('proposal-new').click()
  await id('proposal-new-supply').click()
  await saved()
  // An empty option says what is missing and adds the fans that give it; the sizing below replaces them.
  const advice = (action) => page.locator(`[data-testid="air-advice"][data-action="${action}"]`)
  await advice('open').or(advice('supply')).first().waitFor({ timeout: 30000 })
  await shot('proposal-air-advice', 800)
  await id('air-add-fans').click()
  await advice('none').waitFor({ timeout: 30000 })
  await saved()
  const balance = (await api('air_balance', { projectId, proposal: (await api('project_get', { id: projectId })).data.project.proposals.at(-1) })).data
  check(balance.missingFlowM3h === 0 && balance.supplyInM3h > 0 && balance.energy.co2eKgYear > 0, 'the fans it asks for bring in the air that was missing, with their carbon footprint')
  // The catalog's 24" wall fan, on the windward wall first.
  await id('supply-placement').click()
  await page.getByRole('option', { name: 'Windward wall first' }).click()
  await id('supply-compensate-run').click()
  await id('proposal-supply-fan').first().waitFor({ timeout: 30000 })
  await saved()
  const withFans = (await api('project_get', { id: projectId })).data.project
  const fansOption = withFans.proposals.find((p) => p.id === withFans.activeProposalId)
  check(fansOption.supplyFans.length > 0 && fansOption.groups.length === 0 && fansOption.supplyFans.every((f) => f.modelId === 'fan-24' && f.flowM3h === 9000), 'supply fans alone are sized for the target with the catalog fan')
  check(new Set(fansOption.supplyFans.map((f) => f.wall)).size <= 2, 'windward placement keeps the fans on the walls the wind blows on')
  check(await id('supply-compensate').getByText('air changes per hour').isVisible(), 'the sizing says how far the fans take the proposal')
  await shot('proposal-supply-fans', 1500)
  const compared = (await api('proposals_compare', { projectId })).data
  check(compared.proposals.find((p) => p.id === fansOption.id)?.meetsDesign === true, 'the option with supply fans meets the target in the design scenario')
  // Back to the final option for the rest of the walkthrough.
  await id('proposal-picker').click()
  await page.getByRole('option', { name: /^P1 · / }).click()
  await saved()
  check((await api('project_get', { id: projectId })).data.project.activeProposalId === 'P1', 'the final option is open again')

  console.log('6. Simulation with turbines')
  await step('simulation')
  await results()
  check(await id('simulation-roof').getByText('With the thermal paint').isVisible(), 'the simulation shows the roof with the thermal paint')
  await page.keyboard.press('v')
  await shot('simulation-proposed', 2500)
  // Full screen: the view fills the window and keeps the scenario and its key figures at hand.
  await id('simulation-variant-proposed').click()
  const viewportBox = async () => id('step-viewport').boundingBox()
  const windowed = await viewportBox()
  await id('viewer-fullscreen').click()
  await page.locator('[data-testid="step-viewport"][data-expanded]').waitFor()
  const expanded = await viewportBox()
  const windowSize = await page.evaluate(() => [window.innerWidth, window.innerHeight])
  check(expanded.width >= windowSize[0] - 1 && expanded.height >= windowSize[1] - 1 && expanded.width > windowed.width, 'the simulation expands to fill the whole window')
  check(await id('simulation-hud').isVisible(), 'in full screen the scenario and its key figures stay in view')
  // The turbines turn with the wind of each scenario: still in the calm, faster as the wind rises.
  const turning = []
  for (let i = 0; i < 3; i++) {
    await page.waitForTimeout(600)
    turning.push({ wind: Number(await id('simulation-hud-scenario').getAttribute('data-wind-kmh')), rpm: Number(await id('viewer3d').getAttribute('data-turbine-rpm')) })
    if (i === 1) await shot('simulation-fullscreen', 1500)
    await id('simulation-hud-next').click()
  }
  turning.sort((a, b) => a.wind - b.wind)
  console.log('      turbine heads:', turning.map((s) => `${s.wind} km/h -> ${s.rpm} rpm`).join(', '))
  check(turning.length === 3 && turning[0].rpm === 0 && turning[2].rpm > 0 && turning[2].rpm > turning[1].rpm && turning[1].rpm >= turning[0].rpm, 'the turbine heads turn faster the stronger the wind of the scenario, and stand still in the calm')
  await page.keyboard.press('Escape')
  await page.locator('[data-testid="step-viewport"]:not([data-expanded])').waitFor()
  check((await viewportBox()).width < windowSize[0], 'Escape leaves full screen')

  console.log('7. PDF report')
  // A picture of a thermal camera: it goes to the report with its point and its reading.
  const thermalFolder = mkdtempSync(join(tmpdir(), 'yuxi-thermal-'))
  const thermal = (await api('photos_import', { projectId, paths: [png(join(thermalFolder, 'thermal.png'), 1600, 1200, 7)] })).data.imported[0]
  await api('photo_update', { id: thermal.id, shot: 'thermal' })
  await api('photo_update', { id: thermal.id, thermal: { place: 'Ridge beam', tempC: 52.4 } })
  rmSync(thermalFolder, { recursive: true, force: true })
  await openPage(`/project.html?id=${projectId}&step=report`)
  await id('report-generate').waitFor({ timeout: 30000 })
  await page.waitForFunction(() => !document.querySelector('[data-testid="report-generate"]')?.hasAttribute('disabled'), null, { timeout: 30000 })
  check((await id('report-proposal-status').innerText()).includes('P1, the final one'), 'the report says which proposal it is about and that it is the final one')
  await shot('report', 2500)
  await id('report-generate').click()
  await id('report-history').locator('li, tr').first().waitFor({ timeout: 60000 })
  const bundle = await api('project_get', { id: projectId })
  check(bundle.ok && bundle.data.reports.length === 1, 'the report is stored with the project')
  check(bundle.ok && bundle.data.project.status === 'reported', 'the project status becomes "reported"')
  const pdf = readFileSync((await api('report_path', { projectId, file: bundle.data.reports[0].file })).data.path, 'latin1')
  check(['Points measured with a thermal camera', 'Ridge beam', '52.4 °C'].every((text) => pdf.includes(text)) && !pdf.includes('Picture not available'), 'the PDF shows the thermal picture with its point and its temperature')
  check(['Peak of the day', 'Day and night average'].every((text) => pdf.includes(text)), 'the PDF tells the peak temperature and the average of the day and the night')
  check(['Air to renew', 'Volume to renew', 'Air still missing', 'Carbon footprint of the ventilation', 'Footprint avoided'].every((text) => pdf.includes(text)), 'the PDF shows the volume to renew and the carbon footprint')
  await shot('report-generated')
  // Sharing is offered in the project header, but nothing can be published until an administrator sets the service up.
  await id('project-share').click()
  await id('share-dialog').waitFor()
  await id('share-dialog').getByText('Sharing is not set up').waitFor({ timeout: 15000 })
  check(true, 'sharing explains that the service is not set up yet')
  await id('share-dialog').getByRole('button', { name: 'Close' }).first().click()
  await id('share-dialog').waitFor({ state: 'hidden' })

  console.log('8. Keyboard: palette, help, navigation')
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder('Type a command or search…').waitFor()
  await shot('command-palette')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await page.keyboard.press('?')
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
  await shot('shortcuts-help')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  await page.keyboard.press('g')
  await page.keyboard.press('c')
  await page.waitForURL('**/catalog.html')
  check(true, '"g c" goes to the catalog')

  console.log('9. Catalog, calibration, AI usage')
  await page.locator('[data-slot="sidebar"]').waitFor()
  await page.locator('tbody tr').first().waitFor()
  await shot('catalog')
  await page.locator('tbody tr').first().click()
  await page.getByRole('dialog').waitFor()
  await shot('catalog-model')
  await page.keyboard.press('Escape')
  await id('catalog-tab-coatings').click()
  await id('catalog-coatings').waitFor()
  check(await id('catalog-coatings').getByText('Thermal roof paint').isVisible(), 'the catalog lists the thermal paint with its field test')
  await shot('catalog-coatings')
  await id('catalog-tab-fans').click()
  await id('catalog-fans').waitFor()
  check(await id('catalog-fan-fan-24').getByText('Provisional curve').isVisible(), 'the catalog lists the wall fans with their curve')
  await id('catalog-fan-fan-24').getByRole('button').click()
  await id('fan-dialog').waitFor()
  await id('fan-dialog').getByTestId('catalog-labor').getByRole('checkbox').click()
  await id('fan-dialog').getByTestId('catalog-labor').getByRole('textbox').fill('70000')
  await shot('catalog-fan')
  await page.keyboard.press('ControlOrMeta+Enter')
  await id('fan-dialog').waitFor({ state: 'hidden' })
  check(/70,000 labor/.test(await id('catalog-fan-fan-24').innerText()), 'the catalog keeps the labor of a product and lists it under its price')
  await openPage('/calibration.html')
  await shot('calibration', 900)
  await openPage('/usage.html')
  await shot('usage', 900)

  console.log('10. Settings: white-label branding')
  await openPage('/settings.html?tab=organization')
  const company = field(page.locator('main'), 'Company name')
  await company.waitFor()
  await company.fill('Ventilación Andina S.A.S.')
  check(await page.locator('[data-save-state="unsaved"]').isVisible(), 'the status bar shows unsaved changes')
  await id('settings-save').click()
  await page.locator('[data-save-state="saved"]').waitFor()
  await shot('settings-branding')
  const settings = await api('settings_get')
  check(settings.ok && settings.data.branding.companyName === 'Ventilación Andina S.A.S.', 'branding is saved for the reports')
  await openPage('/settings.html?tab=ai')
  await shot('settings-ai', 700)
  await openPage('/settings.html?tab=climate')
  await id('settings-commercial').waitFor()
  check(await id('settings-commercial').getByText('allowed for commercial use (NASA POWER').isVisible(), 'the weather source used by default may be used commercially')
  check(await id('settings-commercial').getByText('evaluation only').first().isVisible(), 'the settings say what still needs a key')
  await shot('settings-climate', 700)

  console.log('10b. Sharing the project with a link')
  await openPage('/settings.html?tab=sharing')
  await id('share-service-url').fill('https://share.test')
  await id('settings-save').click()
  await page.locator('[data-save-state="saved"]').waitFor()
  await id('share-key').fill('org-key-0123456789-abcdef')
  await id('share-key-save').click()
  await id('settings-sharing').getByText('Key ending in cdef').waitFor()
  await shot('settings-sharing')
  await openPage(`/project.html?id=${projectId}&step=report`)
  await id('report-generate').waitFor({ timeout: 30000 })
  await page.waitForFunction(() => !document.querySelector('[data-testid="report-generate"]')?.hasAttribute('disabled'), null, { timeout: 30000 })
  await page.waitForTimeout(2500)
  await id('project-share').click()
  await id('share-dialog').waitFor()
  check((await id('share-what').innerText()).startsWith('Proposal P1'), 'the dialog says which proposal the link will show')
  await id('share-publish').click()
  await id('share-link').first().waitFor({ timeout: 30000 })
  check((await id('share-link-url').first().inputValue()).startsWith('https://share.test/s/'), 'publishing gives the address of the link')
  check((await id('share-link-activity').first().innerText()).includes('opened 3 times'), 'the list tells how often the client opened it')
  await shot('share-dialog', 500)
  const published = (await api('shares_list', { projectId })).data
  check(published.length === 1 && published[0].status === 'active' && published[0].includeOptions && !published[0].includePrices && !published[0].includeReport, 'the link carries the options and no prices unless asked, so the report made with prices stays out')
  await id('share-pin-field').fill('4821')
  await id('share-link-update').first().click()
  await page.getByText('The link now shows the project as it is.').waitFor({ timeout: 30000 })
  const replaced = (await api('shares_list', { projectId })).data[0]
  check(replaced.revision === 2 && replaced.hasPin && replaced.url === published[0].url, 'updating a link keeps its address and applies the PIN')
  await id('share-link-revoke').first().click()
  await page.getByRole('button', { name: 'Revoke link' }).click()
  await page.locator('[data-testid="share-link"][data-status="revoked"]').waitFor({ timeout: 30000 })
  check((await api('shares_list', { projectId })).data[0].status === 'revoked', 'a revoked link stays listed as revoked')
  await id('share-dialog').getByRole('button', { name: 'Close' }).first().click()
  await id('share-dialog').waitFor({ state: 'hidden' })

  console.log('10c. A proposal quoted with labor')
  const { catalog: listed } = (await api('catalog_get')).data
  for (const turbine of listed.turbines) await api('turbine_save', { turbine: { ...turbine, price: 900000, includesLabor: true, laborPrice: 150000 } })
  for (const base of listed.bases) await api('base_save', { base: { ...base, price: 100000 } })
  for (const coating of listed.coatings) await api('coating_save', { coating: { ...coating, pricePerM2: 18000, includesLabor: true, laborPricePerM2: 6500 } })
  for (const fan of listed.fans) await api('fan_save', { fan: { ...fan, price: 2500000 } })
  const quoted = async () => (await api('proposals_compare', { projectId })).data.proposals.find((p) => p.id === 'P1').cost
  const plain = await quoted()
  await openPage(`/project.html?id=${projectId}&step=proposal`)
  await id('proposal-labor').getByRole('checkbox').click()
  await id('proposal-cost').getByText('Labor:').first().waitFor()
  await saved()
  await shot('proposal-labor')
  const withLabor = await quoted()
  console.log('      quote:', plain, '->', withLabor)
  check(plain > 0 && withLabor > plain && (await id('proposal-cost').locator('tfoot tr').count()) === 3, 'ticking the labor in the proposal adds it to the total')
  // The report shows it only when it is made with prices.
  await openPage(`/project.html?id=${projectId}&step=report`)
  const reportText = async (prices) => {
    const before = (await api('project_get', { id: projectId })).data.reports.length
    const toggle = id('report-step').getByRole('switch').first()
    if ((await toggle.getAttribute('aria-checked')) !== String(prices)) await toggle.click()
    await page.waitForFunction(() => document.querySelector('[data-testid="report-generate"]')?.hasAttribute('disabled') === false, null, { timeout: 30000 })
    await id('report-generate').click()
    let reports = []
    for (let i = 0; i < 150 && (reports = (await api('project_get', { id: projectId })).data.reports).length <= before; i++) await page.waitForTimeout(200)
    return readFileSync((await api('report_path', { projectId, file: reports[0].file })).data.path, 'latin1')
  }
  const withoutPrices = await reportText(false)
  check(!/labor/i.test(withoutPrices), 'the PDF without prices says nothing about labor')
  const withPrices = await reportText(true)
  check(['Equipment subtotal', 'Labor subtotal', 'Total with labor'].every((text) => withPrices.includes(text)), 'the PDF with prices shows the labor and the total with it')

  console.log('10d. More air taken out than the openings let in')
  const building = (await api('project_get', { id: projectId })).data.model.model
  const powerful = { id: 'X9', kind: 'exhaust_fan', quantity: 2, description: '', throatCm: null, areaM2: null, flowM3h: 90000, wall: 'D', spots: [], diameterCm: null, onRoof: false, roofSpots: [], confidence: 1, photos: [], origin: 'advisor' }
  const pulled = await api('model_save', { projectId, model: { ...building, existingVentilation: [...building.existingVentilation, powerful] } })
  if (!pulled.ok) console.log('      model_save:', JSON.stringify(pulled.error).slice(0, 300))
  const design = (await api('project_get', { id: projectId })).data.project.scenarios.find((s) => s.isDesign).id
  const { field: drawn, result: worked } = (await api('flow_field', { projectId, scenarioId: design, variant: 'proposed' })).data
  const through = drawn.sources.filter((s) => s.roof === 'turbine')
  check(worked.reversedM3h > 1000 && Math.abs(through.reduce((sum, s) => sum + s.flowM3s, 0) * 3600 - worked.reversedM3h) < 1, 'the air that comes in through the turbines is in the animation, turbine by turbine')
  await openPage(`/project.html?id=${projectId}&step=simulation`)
  await id('simulation-reversed').waitFor({ timeout: 30000 })
  check(Number(await id('simulation-reversed').getAttribute('data-inwards')) === through.length, 'the simulation says how much air comes in through how many turbines')
  await shot('simulation-reversed', 2500)

  console.log('10e. The fans already on site: turned around, stopped or left as they are')
  const onSite = async () => (await api('project_get', { id: projectId })).data.project.proposals.find((p) => p.id === 'P1').installedFans ?? []
  const airNow = async () => (await api('flow_field', { projectId, scenarioId: design, variant: 'proposed' })).data.result
  await openPage(`/project.html?id=${projectId}&step=proposal`)
  await id('air-installed').waitFor({ timeout: 30000 })
  await shot('installed-fans-advice', 1500)
  await id('air-reverse-installed').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="installed-fan-X9"]')?.getAttribute('data-use') === 'blows_in')
  await saved()
  const turned = await airNow()
  check(JSON.stringify(await onSite()) === '[{"id":"X9","useAs":"blows_in"}]' && turned.reversedM3h === 0 && turned.ach > worked.ach, 'the advice turns the exhaust fans on site around, and no air comes in through the turbines')
  await id('proposal-view-facade').click()
  await id('facade-wall-D').click()
  check((await page.getByLabel(/Installed exhaust fan X9.* turned around to blow in/).count()) > 0, 'the facade shows which fans are turned around')
  await shot('installed-fans-facade')
  await openPage(`/project.html?id=${projectId}&step=report`)
  const turnedReport = await reportText(false)
  check(['Fans already on site', 'Takes air out', 'Blows air in'].every((text) => turnedReport.includes(text)) && !turnedReport.includes('not included in the quote'), 'the PDF says what each fan on site does today and will do')
  await openPage(`/project.html?id=${projectId}&step=proposal`)
  await id('installed-suspend-X9').click()
  await saved()
  const stopped = await airNow()
  check((await onSite())[0]?.useAs === 'suspended' && stopped.reversedM3h === 0 && stopped.ach < turned.ach, 'they can be stopped instead')
  await id('installed-keep-X9').click()
  await saved()
  check((await onSite()).length === 0 && Math.abs((await airNow()).ach - worked.ach) < 0.01, 'and left as they are again')
  await api('model_save', { projectId, model: building })
  await openPage(`/project.html?id=${projectId}&step=report`)
  await id('report-generate').waitFor({ timeout: 30000 })

  console.log('11. Preferences: Spanish, imperial units, dark theme')
  await command('Language: Español')
  await page.waitForFunction(() => document.documentElement.lang === 'es')
  await command('Usar unidades imperiales')
  await page.getByText('ft · CFM · °F · mph').waitFor()
  await command('Tema: Oscuro')
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
  // The palette takes the keys until it is gone.
  await page.locator('[cmdk-input]').waitFor({ state: 'hidden' })
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await id('project-row').first().waitFor()
  await id('project-row').first().click()
  await id('stepper').waitFor()
  await step('simulation')
  await results()
  check(await page.getByText('CFM').first().isVisible(), 'results are shown in the user\'s units (CFM)')
  check((await page.locator('html').getAttribute('lang')) === 'es', 'the language persists across pages')
  await shot('simulation-spanish-imperial-dark', 2500)
  // Back to English, metric and light for the rest of the run.
  const restore = [
    ['Tema: Claro', () => page.waitForFunction(() => !document.documentElement.classList.contains('dark'))],
    ['Usar unidades métricas', () => page.getByText('m · m³/h · °C · km/h').waitFor()],
    ['Idioma: English', () => page.waitForFunction(() => document.documentElement.lang === 'en')],
  ]
  for (const [query, applied] of restore) {
    await command(query)
    await applied()
  }
  await page.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.classList.contains('dark'))

  console.log('12. New project with photos and the simulated AI')
  await openPage('/')
  await id('project-new').first().click()
  await id('new-project-dialog').waitFor()
  await field(id('new-project-dialog'), 'name').fill('Welding shop E2E')
  await id('project-create').click()
  await page.waitForURL('**/project.html**')
  await id('site-step').waitFor()
  const measurements = id('site-measurements')
  await field(measurements, 'Length').fill('24')
  await field(measurements, 'Width').fill('12')
  await field(measurements, 'eave').fill('5')
  await id('site-consent').getByRole('switch').click()
  await saved()
  // The client shares the place from Google Maps: the pin of the link locates the site.
  await id('site-coordinates-box').fill('https://www.google.com/maps/place/Bodega/@3.4520,-76.5310,17z/data=!3m1!4b1!8m2!3d3.4516!4d-76.532')
  await id('site-coordinates-box').press('Enter')
  await id('site-map-link').waitFor()
  await saved()
  const located = (await api('project_get', { id: new URL(page.url()).searchParams.get('id') })).data.project.location
  check(located.lat === 3.4516 && located.lon === -76.532 && located.source === 'map_link' && located.mapsUrl.includes('google.com/maps'), 'a Google Maps link locates the site at its pin and stays with the project')
  await shot('site-data')

  await step('photos')
  const folder = mkdtempSync(join(tmpdir(), 'yuxi-photos-'))
  const files = ['facade-a', 'facade-c', 'corner', 'roof'].map((n, i) => png(join(folder, `${n}.png`), 1600, 1200, i))
  writeFileSync(join(folder, 'notes.jpg'), 'this is not a photo')
  const chooser = page.waitForEvent('filechooser')
  await id('photos-import').first().click()
  await (await chooser).setFiles([...files, join(folder, 'notes.jpg')])
  await id('photo-card').nth(3).waitFor({ timeout: 30000 })
  check((await id('photo-card').count()) === 4, '4 photos were imported')
  check(await id('photos-import-errors').getByText('notes.jpg').isVisible(), 'the file that is not a photo is rejected with its reason')
  await shot('photos', 1200)
  await id('recon-start').click()
  await id('recon-go-model').waitFor({ timeout: 60000 })
  await shot('photos-analysed')
  await id('recon-go-model').click()
  await id('model-step').waitFor()
  await id('viewer3d').locator('canvas').waitFor()
  await page.waitForTimeout(1500)
  // The assistant opens by itself after an AI reconstruction with missing data.
  if (await id('missing-data-assistant').count()) {
    await shot('missing-data-assistant')
    check(true, 'the missing-data assistant guides the pending measurements')
    await id('assistant-exit').click()
  } else {
    check((await id('model-complete-missing').count()) > 0, 'missing data is offered for completion')
  }
  await shot('model-from-photos', 1200)
  const usage = await api('usage_get', {})
  check(usage.ok && usage.data.records.length > 0, 'AI usage is recorded for the analysis')
} catch (e) {
  failures.push(`the walkthrough stopped: ${e.message.split('\n')[0]}`)
  console.log(e)
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => undefined)
} finally {
  await browser.close()
  // Windows keeps the database locked until the bridge has ended.
  await new Promise((ended) => {
    bridge.once('exit', ended)
    bridge.kill()
  })
  rmSync(data, { recursive: true, force: true })
}

if (pageErrors.length) {
  console.log('\nErrors logged by the page:')
  for (const e of [...new Set(pageErrors)].slice(0, 20)) console.log('  ', e)
}
console.log(`\n${checks - failures.length}/${checks} checks passed, ${pageErrors.length} page errors. Screenshots in e2e/output/`)
if (failures.length || pageErrors.length) {
  for (const f of failures) console.log('  FAILED:', f)
  process.exit(1)
}
