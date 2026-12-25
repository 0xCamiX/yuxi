// The only channel to the core. Inside the desktop app it uses Tauri IPC; in a
// plain browser it talks to the dev bridge (crates/yuxi-dev).

import { invoke } from '@tauri-apps/api/core'
import type { CommandName, Commands } from '@yuxi/ui/lib/commands'
import type { AppErrorJson, ErrorCode, Message } from '@yuxi/ui/lib/types'

export const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** An error returned by the core: a code the UI can branch on plus a translatable message. */
export class ApiError extends Error implements Message {
  code: ErrorCode
  key: string
  params?: Message['params']
  constructor(json: AppErrorJson) {
    super(json.message)
    this.code = json.code
    this.key = json.key
    this.params = json.params
  }
}

function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e
  if (e && typeof e === 'object' && 'key' in e && 'code' in e) return new ApiError(e as AppErrorJson)
  const message = e instanceof Error ? e.message : String(e)
  return new ApiError({ code: 'internal', key: 'error.internal', params: { detail: message }, message })
}

export async function call<K extends CommandName>(cmd: K, ...rest: Commands[K]['args'] extends Record<string, never> ? [] : [args: Commands[K]['args']]): Promise<Commands[K]['result']> {
  const args = rest[0] ?? {}
  if (inTauri) {
    try {
      return await invoke<Commands[K]['result']>('api', { cmd, args })
    } catch (e) {
      throw toApiError(e)
    }
  }
  let response: Response
  try {
    response = await fetch('/api', { method: 'POST', body: JSON.stringify({ cmd, args }) })
  } catch {
    throw new ApiError({ code: 'network', key: 'error.bridge_unreachable', message: 'Dev bridge unreachable (npm run bridge).' })
  }
  const body = await response.json()
  if (!body.ok) throw new ApiError(body.error)
  return body.data
}

const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif']

function pickInBrowser(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.onchange = () => resolve(Array.from(input.files ?? []))
    input.oncancel = () => resolve([])
    input.click()
  })
}

/** Browsers do not expose file paths: files are uploaded to the bridge, which returns local paths. */
export async function uploadFiles(files: File[]): Promise<string[]> {
  const paths: string[] = []
  for (const file of files) {
    const r = await fetch(`/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })
    if (r.ok) paths.push((await r.json()).path)
  }
  return paths
}

export async function pickPhotos(title: string): Promise<string[]> {
  if (inTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({ multiple: true, title, filters: [{ name: 'Photos', extensions: PHOTO_EXTENSIONS }] })
    return picked ? (Array.isArray(picked) ? picked : [picked]) : []
  }
  return uploadFiles(await pickInBrowser(PHOTO_EXTENSIONS.map((e) => `.${e}`).join(','), true))
}

export async function pickProjectFile(title: string): Promise<string | null> {
  if (inTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const picked = await open({ multiple: false, title, filters: [{ name: 'Yuxi project', extensions: ['yuxi'] }] })
    return typeof picked === 'string' ? picked : null
  }
  return (await uploadFiles(await pickInBrowser('.yuxi', false)))[0] ?? null
}

/** Kinds of file the app lets the user save. */
const SAVED = { yuxi: 'Yuxi project', mp4: 'Video' }

/** Where to save an exported project or a video. In the browser it goes to the bridge's data folder. */
export async function pickSavePath(title: string, fileName: string, dataDir: string, extension: keyof typeof SAVED = 'yuxi'): Promise<string | null> {
  if (inTauri) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    return await save({ title, defaultPath: fileName, filters: [{ name: SAVED[extension], extensions: [extension] }] })
  }
  return `${dataDir}/${fileName}`
}

/** Reads an image file as a data URL (for the report logo). */
export async function pickImageDataUrl(): Promise<string | null> {
  const [file] = await pickInBrowser('image/png,image/jpeg', false)
  if (!file) return null
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export async function openFile(path: string): Promise<void> {
  if (inTauri) {
    try {
      await invoke('open_file', { path })
    } catch (e) {
      throw toApiError(e)
    }
    return
  }
  window.open(`/file?path=${encodeURIComponent(path)}`, '_blank')
}

/** Opens the site's map link in the system browser. The desktop app only opens map links. */
export async function openMapLink(url: string): Promise<void> {
  if (inTauri) {
    try {
      await invoke('open_map_link', { url })
    } catch (e) {
      throw toApiError(e)
    }
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

/** Opens a shared link in the system browser, to see what the client sees. */
export async function openShareLink(url: string): Promise<void> {
  if (inTauri) {
    try {
      await invoke('open_share_link', { url })
    } catch (e) {
      throw toApiError(e)
    }
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

/** Files dropped on the window. Returns the unsubscribe function. */
export function onFileDrop(onDrop: (paths: string[]) => void, onHover: (inside: boolean) => void): () => void {
  if (inTauri) {
    let unlisten: (() => void) | undefined
    let cancelled = false
    import('@tauri-apps/api/webview').then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((e) => {
          if (e.payload.type === 'drop') {
            onHover(false)
            onDrop(e.payload.paths)
          } else {
            onHover(e.payload.type !== 'leave')
          }
        })
        .then((f) => (cancelled ? f() : (unlisten = f))),
    )
    return () => {
      cancelled = true
      unlisten?.()
    }
  }
  const over = (e: DragEvent) => {
    e.preventDefault()
    onHover(true)
  }
  const leave = () => onHover(false)
  const drop = async (e: DragEvent) => {
    e.preventDefault()
    onHover(false)
    onDrop(await uploadFiles(Array.from(e.dataTransfer?.files ?? [])))
  }
  window.addEventListener('dragover', over)
  window.addEventListener('dragleave', leave)
  window.addEventListener('drop', drop)
  return () => {
    window.removeEventListener('dragover', over)
    window.removeEventListener('dragleave', leave)
    window.removeEventListener('drop', drop)
  }
}
