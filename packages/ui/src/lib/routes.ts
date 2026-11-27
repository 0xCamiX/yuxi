// Page addresses. Pages are separate static documents, so links carry the
// `.html` file name: it resolves the same in `astro dev`, the dev bridge and
// Tauri's asset protocol.

import { flushAll } from './save-queue'

export type Section = 'projects' | 'catalog' | 'calibration' | 'usage' | 'settings'
export type ProjectStep = 'site' | 'photos' | 'model' | 'climate' | 'simulation' | 'proposal' | 'report'
export const PROJECT_STEPS: ProjectStep[] = ['site', 'photos', 'model', 'climate', 'simulation', 'proposal', 'report']

export const routes = {
  projects: () => '/',
  project: (id: string, step?: ProjectStep) => `/project.html?id=${encodeURIComponent(id)}${step ? `&step=${step}` : ''}`,
  catalog: () => '/catalog.html',
  calibration: () => '/calibration.html',
  usage: () => '/usage.html',
  settings: (tab?: string) => `/settings.html${tab ? `?tab=${tab}` : ''}`,
}

export function sectionRoute(section: Section): string {
  return routes[section]()
}

let guard: (() => Promise<boolean>) | null = null
let leaving = false

/** The shell installs a guard that asks before discarding edited forms. */
export function setNavigationGuard(next: (() => Promise<boolean>) | null): void {
  guard = next
}
/** True once the user has agreed to leave, so the window-close warning does not ask a second time. */
export const isLeaving = () => leaving

/** Navigates after sending any pending draft to the core. Asks first when a form has unsaved changes. */
export async function navigate(href: string): Promise<void> {
  if (guard && !(await guard())) return
  await flushAll()
  leaving = true
  window.location.assign(href)
}

export function queryParam(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name)
}

/** Updates a query parameter without reloading (used for the project step and settings tab). */
export function setQueryParam(name: string, value: string): void {
  const url = new URL(window.location.href)
  url.searchParams.set(name, value)
  window.history.replaceState(null, '', url)
}
