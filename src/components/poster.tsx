import type { ProgrammeType } from "~/domain/content"

interface PosterProps {
  readonly title: string
  readonly type: ProgrammeType
  readonly poster: string | null
  /** The size of the frame, and of the word that shows without a picture. */
  readonly className: string
}

/** A programme's picture, or what it is when there is none or it does not load. */
export function Poster({ title, type, poster, className }: PosterProps) {
  return (
    <div className={`relative grid shrink-0 place-items-center overflow-hidden bg-muted font-bold text-muted-foreground uppercase ${className}`}>
      <span aria-hidden="true">{type === "show" ? "Show" : "Movie"}</span>
      {poster ? (
        <img
          // Another picture gets another element, so one that did not load does not keep the next hidden.
          key={poster}
          src={poster}
          alt={`${title} poster`}
          className="absolute inset-0 h-full w-full object-cover"
          onError={(event) => {
            event.currentTarget.hidden = true
          }}
        />
      ) : null}
    </div>
  )
}
