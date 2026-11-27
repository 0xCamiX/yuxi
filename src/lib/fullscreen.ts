// Full screen for the whole window. Inside the desktop app the window itself
// goes full screen (its webview has no Fullscreen API); in a browser the page
// asks for it.

import { inTauri } from './api'

const nothing = () => {}

/**
 * Makes the window full screen and resolves to a function that puts it back.
 * A window that already was full screen is left alone, also on the way back.
 * Never rejects: where full screen is refused, nothing changes.
 */
export async function enterFullscreen(): Promise<() => void> {
  try {
    if (inTauri) {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      const appWindow = getCurrentWindow()
      if (await appWindow.isFullscreen()) return nothing
      await appWindow.setFullscreen(true)
      return () => void appWindow.setFullscreen(false).catch(nothing)
    }
    if (document.fullscreenElement || !document.documentElement.requestFullscreen) return nothing
    await document.documentElement.requestFullscreen()
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(nothing)
    }
  } catch {
    return nothing
  }
}
