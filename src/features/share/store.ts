// Whether the share dialog is open. It lives in the Report step (which has
// the 3D captures a link uses as its preview), but the project header opens
// it too, from any step.

import { create } from 'zustand'

export const useShareDialog = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}))
