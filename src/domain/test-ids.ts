import type { ProgrammeType } from "./content"

/**
 * Every test id in the app, for `data-testid`. Tests find elements by these and nothing else: never by
 * text, role, label, CSS class or structure, which all change when the wording or the design does.
 * test/test-ids.test.ts enforces the rules.
 *
 * The format is `<screen>.<element>`, lower-case words joined by hyphens, such as `tv-channel.current`.
 * A shared component's own parts start with the component, such as `dialog.confirm`.
 * One of many repeated elements adds `:<key>` with a stable key from the data, never a position on
 * screen: `library.programme:tt0111161`. Inside a keyed element, its parts use plain ids and a test
 * looks for them inside it.
 *
 * What an element shows as state goes in `data-state`, with values from this file, and what it shows as
 * data goes in `data-value`, so tests check what it means rather than how it is worded. The Household's
 * secret never goes in either.
 */

const keyed =
  <K extends string>(id: string) =>
  (key: K) =>
    `${id}:${key}`

/** An episode's id in Stremio, `tt0000001:2:5`, as a key: `tt0000001-2-5`. */
export const videoKey = (videoId: string) => videoId.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")

export type Destination = "overview" | "add-programmes" | "approved-library" | "tv-channel" | "movie-channel" | "settings"

export const testIds = {
  field: {
    /**
     * What is wrong with a field; `data-state` is FIELD_STATES. By the field's own id, because e2e lets a
     * test read nothing from a password's input.
     */
    error: (field: string) => `field.error:${field.replaceAll(".", "-")}`,
  },
  create: {
    pin: "create.pin",
    submit: "create.submit",
  },
  onboarding: {
    /** Whether the new Household's session works, in `data-state` (SESSION_STATES). */
    session: "onboarding.session",
    continue: "onboarding.continue",
  },
  installation: {
    install: "installation.install",
  },
  unlock: {
    /** The PIN screen; `data-state` is why it shows (SESSION_STATES). */
    screen: "unlock.screen",
    pin: "unlock.pin",
    submit: "unlock.submit",
  },
  notFound: {
    /** The page for an address that belongs to no Household (src/server/page.ts). */
    household: "not-found.household",
  },
  deleted: {
    screen: "deleted.screen",
  },
  nav: {
    /** The index down the side of a wide screen. The menu of a narrow one has the same parts. */
    sidebar: "nav.sidebar",
    openMenu: "nav.open-menu",
    menu: "nav.menu",
    link: keyed<Destination>("nav.link"),
    theme: "nav.theme",
    lock: "nav.lock",
  },
  notice: {
    /** Says that Stremio has to be restarted. */
    restart: "notice.restart",
    /** What the last change did, in `data-state` (STATUS_STATES). */
    status: "notice.status",
  },
  dialog: {
    confirm: "dialog.confirm",
    cancel: "dialog.cancel",
    error: "dialog.error",
  },
  overview: {
    /** How much is approved, in `data-value`. */
    approvedShows: "overview.approved-shows",
    approvedMovies: "overview.approved-movies",
  },
  channels: {
    /** The picker. Its value is the Channel's id. */
    choice: "channels.choice",
    /** How many Channels of this type there are, in `data-value`. */
    count: "channels.count",
    create: "channels.create",
    rename: "channels.rename",
    delete: "channels.delete",
    name: "channels.name",
    /** What the page shows when there are none. */
    empty: "channels.empty",
  },
  tvChannel: {
    /** The Current Programme; `data-value` is its videoKey, or empty. */
    current: "tv-channel.current",
    /** A programme in the schedule, keyed by its videoKey. */
    scheduled: keyed<string>("tv-channel.scheduled"),
    regenerate: "tv-channel.regenerate",
    undo: "tv-channel.undo",
  },
  movieChannel: {
    /** The Current Programme; `data-value` is its IMDb id, or empty. */
    current: "movie-channel.current",
    /** A movie after the current one, keyed by its IMDb id. */
    remaining: keyed<string>("movie-channel.remaining"),
    reset: "movie-channel.reset",
  },
  typeTabs: {
    /** Shows or movies. The number of them is in `data-value`. */
    tab: keyed<ProgrammeType>("type-tabs.tab"),
  },
  search: {
    query: "search.query",
    submit: "search.submit",
    /** A search result, keyed by its IMDb id; `data-state` is whether it is approved (APPROVAL_STATES). */
    result: keyed<string>("search.result"),
    approve: "search.approve",
    details: "search.details",
  },
  episodes: {
    season: "episodes.season",
    episode: "episodes.episode",
  },
  library: {
    /** An approved programme, keyed by its IMDb id. */
    programme: keyed<string>("library.programme"),
    /** The show on one Channel, keyed by the Channel's id; `data-state` is how it stands there (ASSIGNMENT_STATES). */
    assignment: keyed<string>("library.assignment"),
    pause: "library.pause",
    progress: "library.progress",
    channels: "library.channels",
    remove: "library.remove",
    /** A Channel to tick, keyed by its id. */
    channel: keyed<string>("library.channel"),
    empty: "library.empty",
  },
  settings: {
    /** The section on TorBox; `data-state` is whether it is connected (TORBOX_STATES). */
    torbox: "settings.torbox",
    torboxToken: "settings.torbox-token",
    connectTorbox: "settings.connect-torbox",
    disconnectTorbox: "settings.disconnect-torbox",
    /** The section on the PIN. */
    pin: "settings.pin",
    currentPin: "settings.current-pin",
    newPin: "settings.new-pin",
    changePin: "settings.change-pin",
    deleteHousehold: "settings.delete-household",
    deletePin: "settings.delete-pin",
    deleteConfirmation: "settings.delete-confirmation",
  },
} as const

/** Whether a Parent is let in, and if not, why. */
export const SESSION_STATES = { checking: "checking", open: "open", locked: "locked", ended: "ended", deleted: "deleted" } as const

/** Whether a field was filled in as asked. */
export const FIELD_STATES = { fine: "fine", refused: "refused" } as const

/** How the last change went. */
export const STATUS_STATES = { none: "none", done: "done", failed: "failed" } as const

export const APPROVAL_STATES = { approved: "approved", unapproved: "unapproved" } as const

export const ASSIGNMENT_STATES = { playing: "playing", paused: "paused", finished: "finished" } as const

export const TORBOX_STATES = { unknown: "unknown", connected: "connected", disconnected: "disconnected" } as const
