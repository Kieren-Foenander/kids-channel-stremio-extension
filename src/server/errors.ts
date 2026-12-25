import { Data } from "effect"

export class NotFound extends Data.TaggedError("NotFound")<{ readonly what: string }> {
  override get message() {
    return `${this.what} was not found.`
  }
}

/** What was asked for cannot be done. The reason is written for the Parent. */
export class Invalid extends Data.TaggedError("Invalid")<{ readonly reason: string }> {
  override get message() {
    return this.reason
  }
}

export class Unauthorized extends Data.TaggedError("Unauthorized")<{}> {
  override get message() {
    return "Your Parent session has ended."
  }
}

export class TooManyAttempts extends Data.TaggedError("TooManyAttempts")<{ readonly retryAfterSeconds: number }> {
  override get message() {
    const minutes = Math.ceil(this.retryAfterSeconds / 60)

    return `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`
  }
}

/** Another service this app needs did not answer. Trying again later may work. */
export class Unavailable extends Data.TaggedError("Unavailable")<{ readonly service: string }> {
  override get message() {
    return `${this.service} is not answering right now. Try again shortly.`
  }
}

export type DomainError = NotFound | Invalid | Unauthorized | TooManyAttempts | Unavailable
