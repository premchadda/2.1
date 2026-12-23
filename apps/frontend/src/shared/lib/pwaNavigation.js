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
