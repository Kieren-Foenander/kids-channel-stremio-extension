import { XIcon } from "lucide-react"
import { type ReactNode, useId, useLayoutEffect, useRef } from "react"
import { testIds } from "~/domain/test-ids"
import { cn } from "~/lib/cn"
import { messageFor } from "~/lib/ask"
import { Ident } from "../ident"
import { ErrorNote } from "../notices"
import { Button } from "./button"

interface DialogProps {
  readonly title: string
  readonly description: ReactNode
  readonly ident?: string
  /** While something is being saved, the dialog stays. */
  readonly isBusy?: boolean
  readonly isWide?: boolean
  readonly onClose: () => void
  readonly children: ReactNode
}

/**
 * A dialog that is open for as long as it is rendered, so what is typed in one is gone with it. It is the
 * browser's own <dialog>, which keeps the focus inside and puts it back afterwards. Libraries for this add
 * a <style> to the page, which its Content-Security-Policy refuses.
 */
export function Dialog({ title, description, ident, isBusy = false, isWide = false, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const isPressedOutside = useRef(false)
  const id = useId()

  useLayoutEffect(() => {
    const dialog = ref.current

    dialog?.showModal()

    return () => dialog?.close()
  }, [])

  const close = () => {
    if (!isBusy) onClose()
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      className={cn(
        "m-auto w-full max-w-[calc(100%-2rem)] animate-dialog rounded-[4px] bg-card text-sm text-foreground shadow-2xl ring-1 ring-border outline-none backdrop:animate-backdrop backdrop:bg-black/45",
        isWide ? "sm:max-w-lg" : "sm:max-w-sm",
      )}
      // Escape. The browser would close it, but this component is what says whether it is open.
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      // The browser closes it anyway when Escape is pressed again.
      onClose={(event) => {
        if (!event.currentTarget.open) onClose()
      }}
      // The dialog itself is only hit outside the box below. A drag that began inside does not count.
      onPointerDown={(event) => {
        isPressedOutside.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (isPressedOutside.current && event.target === event.currentTarget) close()
      }}
    >
      <div className="relative grid gap-4 p-5">
        <div className="flex flex-col gap-2">
          {ident ? <Ident>{ident}</Ident> : null}
          <h2 id={`${id}-title`} className="pr-7 text-lg leading-snug font-semibold tracking-[-0.01em]">
            {title}
          </h2>
          <div id={`${id}-description`} className="text-sm text-muted-foreground">
            {description}
          </div>
        </div>
        {children}
        {isBusy ? null : (
          <Button variant="ghost" size="icon" className="absolute top-2 right-2" aria-label="Close" onClick={onClose}>
            <XIcon />
          </Button>
        )}
      </div>
    </dialog>
  )
}

interface DialogActionsProps {
  readonly cancelLabel?: string
  readonly isBusy: boolean
  readonly onCancel: () => void
  /** The button that goes ahead. */
  readonly children?: ReactNode
}

export function DialogActions({ cancelLabel = "Cancel", isBusy, onCancel, children }: DialogActionsProps) {
  return (
    <div className="-mx-5 -mb-5 flex flex-col-reverse gap-2 rounded-b-[4px] border-t bg-muted/50 p-4 sm:flex-row sm:justify-end">
      <Button variant="outline" data-testid={testIds.dialog.cancel} disabled={isBusy} onClick={onCancel}>
        {cancelLabel}
      </Button>
      {children}
    </div>
  )
}

interface ConfirmDialogProps {
  readonly title: string
  readonly description: string
  readonly confirmLabel: string
  readonly busyLabel: string
  readonly fallback: string
  /** The change this asks about, from useChange. */
  readonly change: { readonly isPending: boolean; readonly error: Error | null; readonly mutate: () => void }
  readonly isReady?: boolean
  readonly onClose: () => void
  readonly children?: ReactNode
}

/** Asks before a change is made, and shows what went wrong with it. The change closes the dialog. */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  busyLabel,
  fallback,
  change,
  isReady = true,
  onClose,
  children,
}: ConfirmDialogProps) {
  return (
    <Dialog title={title} description={description} isBusy={change.isPending} onClose={onClose}>
      {children}
      <ErrorNote data-testid={testIds.dialog.error}>{messageFor(change.error, fallback)}</ErrorNote>
      <DialogActions isBusy={change.isPending} onCancel={onClose}>
        <Button data-testid={testIds.dialog.confirm} disabled={change.isPending || !isReady} onClick={() => change.mutate()}>
          {change.isPending ? busyLabel : confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
