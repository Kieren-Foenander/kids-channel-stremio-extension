export const THEMES = ["system", "light", "dark"] as const

export type Theme = (typeof THEMES)[number]

const STORED_AS = "kids-channels-theme"

export const themeFrom = (value: string | null): Theme => THEMES.find((theme) => theme === value) ?? "system"

export const storedTheme = () => themeFrom(localStorage.getItem(STORED_AS))

/** src/styles.css follows the system unless data-theme says otherwise. */
export const applyTheme = (theme: Theme) => {
  if (theme === "system") delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
}

export const chooseTheme = (theme: Theme) => {
  if (theme === "system") localStorage.removeItem(STORED_AS)
  else localStorage.setItem(STORED_AS, theme)

  applyTheme(theme)
}
