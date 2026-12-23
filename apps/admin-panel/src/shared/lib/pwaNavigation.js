// Serialized by workbox-build into the generated service worker. Keep the
// matcher self-contained and limited to first-party document navigation.
export function isAppShellNavigation({ request, url, sameOrigin }) {
  return (
    request.mode === "navigate" &&
    sameOrigin &&
    !/^\/(?:api|socket\.io|uploads|storage|assets|icons|\.well-known)(?:\/|$)/i.test(
      url.pathname,
    ) &&
    !/^\/(?:sw\.js|registerSW\.js|workbox-[^/]+\.js|manifest\.webmanifest|favicon\.svg|robots\.txt|sitemap\.xml|security\.txt)$/i.test(
      url.pathname,
    )
  );
}

// Workbox NetworkOnly respects the normal navigation cache policy. Vercel
// provides revalidation headers on HTML; offline falls back to the matching
// precache entry only on a network error, never for an API request.
export const adminShellNavigation = {
  urlPattern: isAppShellNavigation,
  handler: "NetworkOnly",
  options: {
    precacheFallback: { fallbackURL: "/index.html" },
  },
};
