// This site's own address. The practice apps live here too, so their addresses are just paths.
export function siteUrl() {
  const live = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return live ? `https://${live}` : `http://localhost:${process.env.PORT ?? 3000}`;
}
