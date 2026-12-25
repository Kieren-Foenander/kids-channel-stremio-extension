import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from "react"
import { FIELD_STATES, testIds } from "~/domain/test-ids"
import { PIN_LENGTH } from "~/lib/checks"
import { cn } from "~/lib/cn"
import { Input } from "./ui/input"

interface FieldProps extends Omit<ComponentProps<"input">, "id"> {
  readonly label: string
  readonly error: string
  readonly testId: string
  /** Read before filling it in. */
  readonly help?: ReactNode
  /** Read while filling it in. */
  readonly note?: ReactNode
}

/** An input with its label and what is wrong with what was typed. */
export function Field({ label, error, testId, help, note, className, ...props }: FieldProps) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)

  // Of the fields a form was sent back for, the first is where the Parent goes on.
  useEffect(() => {
    if (error !== "" && input.current?.form?.querySelector("[aria-invalid=true]") === input.current) input.current?.focus()
  }, [error])

  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {help ? (
        <p id={`${id}-help`} className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {help}
        </p>
      ) : null}
      <Input
        ref={input}
        id={id}
        aria-invalid={error !== ""}
        aria-describedby={`${id}-help ${id}-note ${id}-error`}
        data-testid={testId}
        className={cn("mt-2 font-mono", className)}
        {...props}
      />
      {note ? (
        <p id={`${id}-note`} className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {note}
        </p>
      ) : null}
      <p
        id={`${id}-error`}
        className="mt-1.5 min-h-5 text-sm font-medium text-destructive"
        role="alert"
        data-testid={testIds.field.error(testId)}
        data-state={error === "" ? FIELD_STATES.fine : FIELD_STATES.refused}
      >
        {error}
      </p>
    </div>
  )
}

interface PinFieldProps extends Omit<FieldProps, "autoComplete" | "onChange" | "value"> {
  readonly value: string
  readonly onChange: (pin: string) => void
  readonly isNew?: boolean
}

export function PinField({ onChange, isNew = false, className, ...props }: PinFieldProps) {
  return (
    <Field
      type="password"
      inputMode="numeric"
      autoComplete={isNew ? "new-password" : "current-password"}
      maxLength={PIN_LENGTH}
      className={cn("tracking-[0.3em]", className)}
      onChange={(event) => onChange(event.target.value)}
      {...props}
    />
  )
}
