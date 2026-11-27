// Toasts and the standard way to run an action that can fail: the error is
// shown in the user's language and the caller gets `undefined` instead of an
// exception.

import { toast } from 'sonner'
import { sayNow } from '@yuxi/ui/i18n'

export const notify = {
  success: (text: string, description?: string) => toast.success(text, { description }),
  info: (text: string, description?: string) => toast.info(text, { description }),
  warning: (text: string, description?: string) => toast.warning(text, { description, duration: 8000 }),
  /** Accepts a core error, a `Message` or plain text. */
  error: (error: unknown, title?: string) => {
    const text = typeof error === 'string' ? error : sayNow(error)
    return title ? toast.error(title, { description: text, duration: 10000 }) : toast.error(text, { duration: 10000 })
  },
}

/**
 * Runs `task`; on failure shows the error and resolves to `undefined`.
 * `success` is shown when it completes.
 */
export async function attempt<T>(task: () => Promise<T>, options: { success?: string; errorTitle?: string; onError?: (e: unknown) => void } = {}): Promise<T | undefined> {
  try {
    const result = await task()
    if (options.success) notify.success(options.success)
    return result
  } catch (e) {
    if (options.onError) options.onError(e)
    else notify.error(e, options.errorTitle)
    return undefined
  }
}
