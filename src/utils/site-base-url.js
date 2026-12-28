// Resolve Vite's base URL against the current document so project sites such as
// https://user.github.io/repo/ keep their repository path in emailed action links.
export function resolveSiteBaseUrl(basePath, pageHref) {
  const base = new URL(String(basePath || './'), String(pageHref))
  base.search = ''
  base.hash = ''
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  return base
}
