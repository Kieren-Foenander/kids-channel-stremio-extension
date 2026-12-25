/** The private addresses of a Household. Whoever has the first two can watch; the third asks for the PIN. */
export const installationLinks = (origin: string, secret: string) => {
  const manifest = `${origin}/addons/${secret}/manifest.json`

  return { manifest, install: manifest.replace(/^https?:/, "stremio:"), parentPage: `${origin}/households/${secret}` }
}
