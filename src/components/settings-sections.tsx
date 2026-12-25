import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useState } from "react"
import { testIds, TORBOX_STATES } from "~/domain/test-ids"
import { changePin, connectTorBox, deleteHousehold, disconnectTorBox } from "~/functions/api"
import { ask, messageFor, RefusedError } from "~/lib/ask"
import { deletionProblems, pinChangeProblems, tokenProblem } from "~/lib/checks"
import { useHousehold } from "~/lib/household"
import { useChange, useTorBox } from "~/lib/queries"
import { closeSession, openSession } from "~/lib/session"
import { Field, PinField } from "./field"
import { done, failed, NO_STATUS, StatusLine } from "./notices"
import { Button } from "./ui/button"
import { Dialog, DialogActions } from "./ui/dialog"

interface SettingProps {
  readonly title: string
  readonly explanation: ReactNode
  readonly more: ReactNode
  readonly children: ReactNode
  readonly "data-testid": string
  readonly "data-state"?: string
}

function Setting({ title, explanation, more, children, ...props }: SettingProps) {
  return (
    <section
      className="grid gap-4 rounded-[4px] border bg-card p-5 md:grid-cols-[minmax(14rem,0.8fr)_minmax(18rem,1.2fr)] md:gap-8"
      {...props}
    >
      <div>
        <h2 className="text-xl font-semibold tracking-[-0.01em]">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{explanation}</p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{more}</p>
      </div>
      <div className="grid content-start gap-4">{children}</div>
    </section>
  )
}

const TORBOX_TEXTS = {
  unknown: "Checking connection…",
  connected: "TorBox is connected.",
  disconnected: "TorBox is not connected.",
} as const satisfies Record<keyof typeof TORBOX_STATES, string>

export function TorBoxSetting() {
  const { secret } = useHousehold()
  const torBox = useTorBox()
  const [token, setToken] = useState("")
  const [problem, setProblem] = useState("")
  const [status, setStatus] = useState(NO_STATUS)

  const finish = (message: string) => {
    setToken("")
    setStatus(done(message))
  }

  const connect = useChange(() => connectTorBox({ data: { secret, token } }), {
    needsRestart: false,
    onDone: () => finish("TorBox connected. The token is stored encrypted for this Household."),
  })

  const disconnect = useChange(() => disconnectTorBox({ data: { secret } }), {
    needsRestart: false,
    onDone: () => finish("TorBox disconnected. Channel playback is unavailable until another token is saved."),
  })

  const isBusy = connect.isPending || disconnect.isPending
  const isConnected = torBox.data ? torBox.data.connectedAt !== null : false
  const known = isConnected ? "connected" : "disconnected"
  const state = torBox.data ? known : "unknown"

  const submit = (event: FormEvent) => {
    event.preventDefault()
    setProblem(tokenProblem(token))
    setStatus(NO_STATUS)

    if (tokenProblem(token) === "") {
      connect.mutate(undefined, {
        onError: (error) => setStatus(failed(messageFor(error, "The TorBox token could not be saved. Try again."))),
      })
    }
  }

  const clear = () => {
    setProblem("")
    setStatus(NO_STATUS)
    disconnect.mutate(undefined, {
      onError: (error) => setStatus(failed(messageFor(error, "TorBox could not be disconnected. Try again."))),
    })
  }

  return (
    <Setting
      title="Connect TorBox"
      explanation="Kids Channels uses your Household’s TorBox account to prepare or choose one playable stream for each programme."
      more="The token is validated before it is stored encrypted. It is never shown again after saving. Clearing it stops Channel playback until another valid token is saved."
      data-testid={testIds.settings.torbox}
      data-state={TORBOX_STATES[state]}
    >
      <p className="text-sm font-semibold" role="status">
        {torBox.isError && !torBox.data ? "TorBox connection status is unavailable." : TORBOX_TEXTS[state]}
      </p>
      <form className="grid gap-3" noValidate onSubmit={submit}>
        <Field
          label="TorBox API token"
          note="Paste the private API token from your TorBox account."
          error={problem}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          testId={testIds.settings.torboxToken}
          onChange={(event) => {
            setToken(event.target.value)
            setProblem("")
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" data-testid={testIds.settings.connectTorbox} disabled={isBusy}>
            <ConnectLabel isPending={connect.isPending} isConnected={isConnected} />
          </Button>
          {isConnected ? (
            <Button variant="outline" data-testid={testIds.settings.disconnectTorbox} disabled={isBusy} onClick={clear}>
              {disconnect.isPending ? "Clearing…" : "Clear token"}
            </Button>
          ) : null}
        </div>
      </form>
      <StatusLine {...status} />
    </Setting>
  )
}

function ConnectLabel({ isPending, isConnected }: { readonly isPending: boolean; readonly isConnected: boolean }) {
  if (isPending) return "Validating and saving…"

  return isConnected ? "Replace token" : "Save token"
}

const NO_PINS = { currentPin: "", newPin: "" }

export function PinSetting() {
  const { secret } = useHousehold()
  const queryClient = useQueryClient()
  const [pins, setPins] = useState(NO_PINS)
  const [problems, setProblems] = useState(NO_PINS)
  const [status, setStatus] = useState(NO_STATUS)

  const change = useMutation({
    mutationFn: () => ask(changePin({ data: { secret, ...pins } })),
    onSuccess: async ({ endsAt }) => {
      await openSession(queryClient, secret, endsAt)
      setPins(NO_PINS)
      setStatus(done("Parent PIN changed. Previous Parent sessions have been signed out."))
    },
    onError: (error) => setStatus(failed(messageFor(error, "The Parent PIN could not be changed. Try again."))),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const found = pinChangeProblems(pins)

    setProblems(found)
    setStatus(NO_STATUS)

    if (found.currentPin === "" && found.newPin === "") change.mutate()
  }

  return (
    <Setting
      title="Parent access"
      explanation="There is no forgotten-PIN or Household recovery. Changing the PIN signs out every previous Parent session while keeping this browser signed in."
      more={
        <>
          To end this browser’s access immediately, use <strong className="font-semibold text-foreground">Lock Parent Page</strong> in the
          navigation.
        </>
      }
      data-testid={testIds.settings.pin}
    >
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <PinField
          label="Current PIN"
          error={problems.currentPin}
          value={pins.currentPin}
          testId={testIds.settings.currentPin}
          onChange={(currentPin) => {
            setPins({ ...pins, currentPin })
            setProblems({ ...problems, currentPin: "" })
          }}
        />
        <PinField
          label="New six-digit PIN"
          error={problems.newPin}
          value={pins.newPin}
          isNew
          testId={testIds.settings.newPin}
          onChange={(newPin) => {
            setPins({ ...pins, newPin })
            setProblems({ ...problems, newPin: "" })
          }}
        />
        <Button type="submit" className="w-fit" data-testid={testIds.settings.changePin} disabled={change.isPending}>
          {change.isPending ? "Changing PIN…" : "Change Parent PIN"}
        </Button>
        <StatusLine {...status} />
      </form>
    </Setting>
  )
}

export function DeletionSetting() {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <section className="border-t border-destructive/40 pt-10">
      <div className="mb-4 max-w-[46rem]">
        <h2 className="text-xl font-semibold tracking-[-0.01em] text-destructive">Permanently delete Household</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Deletion removes the Approved Library, Show Progress, Channel Schedules, Current Programmes, playback history, PIN, Parent
          sessions, and synced addon access. It cannot be undone.
        </p>
      </div>
      <Button variant="destructive" data-testid={testIds.settings.deleteHousehold} onClick={() => setIsOpen(true)}>
        Delete Household…
      </Button>
      {isOpen ? <DeletionDialog onClose={() => setIsOpen(false)} /> : null}
    </section>
  )
}

const NOTHING_TYPED = { currentPin: "", confirmation: "" }

function DeletionDialog({ onClose }: { readonly onClose: () => void }) {
  const { secret } = useHousehold()
  const queryClient = useQueryClient()
  const [typed, setTyped] = useState(NOTHING_TYPED)
  const [problems, setProblems] = useState(NOTHING_TYPED)

  const remove = useMutation({
    mutationFn: () => ask(deleteHousehold({ data: { secret, currentPin: typed.currentPin, confirmation: "DELETE" } })),
    onSuccess: () => closeSession(queryClient, secret, "deleted"),
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const found = deletionProblems(typed)

    setProblems(found)

    if (found.currentPin === "" && found.confirmation === "") remove.mutate()
  }

  // The PIN is all there is to refuse. A fault says nothing about what was typed.
  const isPinRefused = remove.error instanceof RefusedError && !remove.error.isFault
  const failure = messageFor(remove.error, "The Household could not be deleted. Nothing was removed. Try again.")

  return (
    <Dialog
      title="Delete Household permanently?"
      description="This removes every programme and all Channel state. Stremio and every Parent session will immediately lose access. This action cannot be undone."
      isWide
      isBusy={remove.isPending}
      onClose={onClose}
    >
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <PinField
          label="Current six-digit PIN"
          error={problems.currentPin || (isPinRefused ? failure : "")}
          value={typed.currentPin}
          disabled={remove.isPending}
          testId={testIds.settings.deletePin}
          onChange={(currentPin) => {
            setTyped({ ...typed, currentPin })
            setProblems({ ...problems, currentPin: "" })
            remove.reset()
          }}
        />
        <Field
          label="Type DELETE to confirm"
          error={problems.confirmation}
          value={typed.confirmation}
          autoComplete="off"
          spellCheck={false}
          disabled={remove.isPending}
          testId={testIds.settings.deleteConfirmation}
          onChange={(event) => {
            setTyped({ ...typed, confirmation: event.target.value })
            setProblems({ ...problems, confirmation: "" })
          }}
        />
        <p className="min-h-5 text-sm font-medium text-destructive" role="alert">
          {isPinRefused ? "" : failure}
        </p>
        <DialogActions isBusy={remove.isPending} onCancel={onClose}>
          <Button type="submit" variant="destructive" data-testid={testIds.dialog.confirm} disabled={remove.isPending}>
            {remove.isPending ? "Deleting Household…" : "Permanently delete Household"}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  )
}
