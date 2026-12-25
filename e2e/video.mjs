// End-to-end test of the video of a proposal: the built UI records it from the
// report, against the real core through the dev bridge, and the files it leaves
// are opened, watched and listened to as a client would.
//
//   npm run build && cargo build -p yuxi-dev && npm run e2e:video
//
// The browser has to encode H.264, which not every build of Chromium does: set
// E2E_BROWSER to `chrome` or `msedge` to use the one installed. Each video is
// recorded whole, so the run uses the graphics card and takes about two minutes.
// Screenshots, moments of the videos and the videos themselves go to
// e2e/output-video/. The run fails on any failed check or any error logged by the page.

import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const output = join(root, 'e2e', 'output-video')
const data = mkdtempSync(join(tmpdir(), 'yuxi-video-'))
const port = 4586
const site = `http://127.0.0.1:${port}`
const SECONDS = 47
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

const bridge = spawn(join(root, 'target', 'debug', 'yuxi-dev'), ['--data', data, '--port', String(port), '--static', join(root, 'apps', 'desktop', 'dist'), '--simulated-ai'], { stdio: 'inherit' })

/** A command of the core, as the desktop UI sends it. */
async function core(cmd, args = {}) {
  const body = await fetch(`${site}/api`, { method: 'POST', body: JSON.stringify({ cmd, args }) }).then((r) => r.json())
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

const browser = await chromium.launch({ channel: process.env.E2E_BROWSER, args: ['--ignore-gpu-blocklist'] })
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'es-CO' })
const pageErrors = []
context.on('page', (page) => {
  page.on('pageerror', (e) => pageErrors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()))
})
const page = await context.newPage()
let shots = 0
const shot = (name) => page.screenshot({ path: join(output, `${String(++shots).padStart(2, '0')}-${name}.png`) })
const id = (testId) => page.locator(`[data-testid="${testId}"]`)

const openReport = async (projectId) => {
  await page.goto(`${site}/project.html?id=${projectId}&step=report`)
  await page.waitForFunction(() => document.querySelector('[data-testid="report-generate"]')?.disabled === false, null, { timeout: 30000 })
}
/** The dialog, once it has what the video is made from. */
const openDialog = async () => {
  await id('report-video').click()
  await page.waitForFunction(() => document.querySelector('[data-testid="video-create"]')?.disabled === false, null, { timeout: 30000 })
}
const progress = async () => Number(await id('video-progress').getByRole('progressbar').getAttribute('aria-valuenow'))

/** What a player finds in the file: its shape, how long it lasts, a few moments and how loud it sounds. */
const watch = (player, path, moments) =>
  player.evaluate(
    async ({ url, moments }) => {
      // Read whole first: the bridge does not serve parts of a file, which moving to a moment needs.
      const file = await (await fetch(url)).blob()
      const video = document.createElement('video')
      video.muted = true
      video.src = URL.createObjectURL(file)
      document.body.append(video)
      await new Promise((resolve, reject) => {
        video.onloadeddata = resolve
        video.onerror = () => reject(new Error(video.error?.message))
      })
      const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth / 2, height: video.videoHeight / 2 })
      const c = canvas.getContext('2d', { willReadFrequently: true })
      const seen = []
      for (const at of moments) {
        // The frame itself, not the end of the seek: until it is shown the element still draws the one before.
        await new Promise((resolve) => {
          video.requestVideoFrameCallback(resolve)
          video.currentTime = at
        })
        c.drawImage(video, 0, 0, canvas.width, canvas.height)
        const { data } = c.getImageData(0, 0, canvas.width, canvas.height)
        const light = []
        for (let i = 0; i < data.length; i += 4 * 97) light.push((data[i] + data[i + 1] + data[i + 2]) / 3)
        const mean = light.reduce((a, b) => a + b, 0) / light.length
        seen.push({ at, mean, spread: Math.sqrt(light.reduce((a, b) => a + (b - mean) ** 2, 0) / light.length), picture: canvas.toDataURL('image/jpeg', 0.85) })
      }
      const sound = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await file.arrayBuffer())
      const wave = sound.getChannelData(0)
      const level = (from, to) => {
        const part = wave.subarray(from * sound.sampleRate, to * sound.sampleRate)
        return Math.sqrt(part.reduce((a, b) => a + b * b, 0) / part.length)
      }
      return { width: video.videoWidth, height: video.videoHeight, seconds: video.duration, seen, sound: { seconds: sound.duration, channels: sound.numberOfChannels, middle: level(15, 30), end: level(sound.duration - 0.25, sound.duration) } }
    },
    { url: `/file?path=${encodeURIComponent(path)}`, moments },
  )

try {
  for (let i = 0; i < 100 && !(await fetch(`${site}/api`).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 100))

  console.log('1. Projects with and without something to tell')
  await core('app_info', { locale: 'es' })
  await core('session_login', { userId: 'admin' })
  const settings = await core('settings_get')
  settings.branding = { ...settings.branding, companyName: 'Ventilación Andina S.A.S.' }
  await core('settings_save', { settings })
  const sample = async (change) => {
    const { project } = await core('project_create_sample')
    const proposals = change ? [{ ...change((await core('recommend', { projectId: project.id })).alternatives[0].proposal), id: 'P1' }] : []
    await core('project_save', { project: { ...project, name: 'Bodega: norte / 2', proposals, activeProposalId: proposals[0]?.id ?? null } })
    return project.id
  }
  const projectId = await sample((p) => p)
  const undecided = await sample(null)
  // A speck of paint on the roof: a proposal, but one that changes no figure.
  const useless = await sample((p) => ({ ...p, groups: [], supplyFans: [], inletLouvers: [], installedFans: [], roofCoating: { coatingId: 'coating-thermal', coverage: 0.001 } }))

  await page.goto(site)
  await id('language-gate').getByRole('button', { name: 'Español' }).click()
  await openReport(undecided)
  check(await id('report-video').isDisabled(), 'without a proposal there is no video to make')
  await openReport(useless)
  await openDialog()
  check(await id('video-dialog').getByText('no renueva más aire ni baja la temperatura').isVisible(), 'a proposal that changes nothing says so before it is recorded')
  await shot('no-gain')

  console.log('2. The dialog, and changing one’s mind')
  await openReport(projectId)
  await openDialog()
  check((await id('video-dialog').getByText('Aún no se ha creado ninguno').isVisible()) && !(await id('video-dialog').getByText('no renueva más aire').isVisible()), 'a new project has no videos, and a good proposal no warning')
  await id('video-horizontal').uncheck()
  await id('video-vertical').uncheck()
  check(await id('video-create').isDisabled(), 'at least one format has to be chosen')
  await id('video-vertical').check()
  await shot('dialog')
  await id('video-create').click()
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="video-progress"] [role="progressbar"]')?.getAttribute('aria-valuenow')) >= 3, null, { timeout: 60000 })
  await shot('recording')
  await page.keyboard.press('Escape')
  check(await id('video-progress').isVisible(), 'a stray Escape does not lose a video being recorded')
  await id('video-cancel').click()
  await id('video-create').waitFor()
  check(await page.getByText('Se canceló el video.').isVisible(), 'it can be cancelled')
  check((await core('videos_list', { projectId })).length === 0, 'and a cancelled video leaves nothing behind')

  console.log('3. Both formats, recorded whole')
  await id('video-horizontal').check()
  const started = Date.now()
  await id('video-create').click()
  const seenProgress = []
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(1500)
    seenProgress.push(await progress())
  }
  check(seenProgress[0] < seenProgress[3], 'the progress is shown while it records')
  await id('video-create').waitFor({ timeout: 300000 })
  console.log(`   recorded in ${Math.round((Date.now() - started) / 1000)} s`)
  const videos = await core('videos_list', { projectId })
  check(videos.length === 2 && ['horizontal', 'vertical'].every((format) => videos.some((v) => v.format === format)), 'both videos are kept with the project')

  console.log('4. The files, as a client gets them')
  const player = await context.newPage()
  await player.goto(site)
  for (const { file, format, sizeBytes } of videos) {
    const { path } = await core('video_path', { projectId, file })
    copyFileSync(path, join(output, `${format}.mp4`))
    const bytes = readFileSync(path)
    const [moov, mdat] = ['moov', 'mdat'].map((box) => bytes.indexOf(box, 0, 'latin1'))
    check(bytes.length === sizeBytes && bytes.toString('latin1', 4, 8) === 'ftyp' && moov > 0 && moov < mdat, `${format}: an MP4 that starts playing before it is all received`)
    // Under the 16 MB a messaging app takes as a video.
    check(bytes.length < 16e6, `${format}: light enough to be sent by message (${(bytes.length / 1e6).toFixed(1)} MB)`)
    const { width, height, seconds, seen, sound } = await watch(player, path, [2, 6, 12, 22.8, 34, 41, 46])
    for (const { at, picture } of seen) writeFileSync(join(output, `${format}-${String(at).padStart(4, '0')}s.jpg`), Buffer.from(picture.split(',')[1], 'base64'))
    check(`${width}x${height}` === (format === 'vertical' ? '1080x1920' : '1920x1080') && Math.abs(seconds - SECONDS) < 0.2, `${format}: its shape and its ${SECONDS} seconds`)
    const [opening, ...rest] = seen
    check(opening.mean > 200 && seen.at(-1).mean > 200 && rest.slice(0, -1).every((m) => m.mean < 140 && m.spread > 8), `${format}: opens and closes on the company's card, with the building in between`)
    check(new Set(seen.slice(1, -1).map((m) => m.picture)).size === seen.length - 2, `${format}: the picture moves`)
    check(Math.abs(sound.seconds - SECONDS) < 0.3 && sound.channels === 2 && sound.middle > 0.005 && sound.end < sound.middle / 3, `${format}: soft music from start to end, that fades out`)
  }
  await player.close()

  console.log('5. Opening it and keeping a copy')
  const rows = id('video-list').getByRole('listitem')
  check((await rows.count()) === 2 && /Horizontal · \d+,\d MB/.test(await rows.filter({ hasText: 'Horizontal' }).innerText()), 'the project lists them, with their format and size')
  await shot('list')
  const opened = context.waitForEvent('request', (r) => r.url().includes('/file?path='))
  await rows.first().getByRole('button', { name: 'Abrir' }).click()
  check(decodeURIComponent((await opened).url()).endsWith(videos[0].file), 'a video opens from the list')
  await rows.filter({ hasText: 'Vertical' }).getByRole('button', { name: 'Guardar copia' }).click()
  await page.getByText('Copia guardada.').waitFor()
  const copy = join(data, 'Bodega norte 2 - vertical.mp4')
  const vertical = videos.find((v) => v.format === 'vertical')
  check(existsSync(copy) && readFileSync(copy).length === vertical.sizeBytes, 'a copy is saved with the name of the project, without the characters a file cannot have')
} catch (e) {
  failures.push(`the test stopped: ${e.message.split('\n')[0]}`)
  console.log(e)
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => undefined)
} finally {
  await browser.close()
  bridge.kill()
  await new Promise((r) => setTimeout(r, 300))
  rmSync(data, { recursive: true, force: true, maxRetries: 5 })
}

if (pageErrors.length) {
  console.log('\nErrors logged by the page:')
  for (const e of [...new Set(pageErrors)].slice(0, 20)) console.log('  ', e)
}
console.log(`\n${checks - failures.length}/${checks} checks passed, ${pageErrors.length} page errors. Screenshots in e2e/output-video/`)
if (failures.length || pageErrors.length) {
  for (const f of failures) console.log('  FAILED:', f)
  process.exit(1)
}
