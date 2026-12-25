import { useEffect, useState } from "react";

// Match the existing Tailwind lg breakpoint. Mobile never mounts a hidden
// canvas or requests stats used only by the desktop marketing panel.
const QUERY = "(min-width: 1024px)";
const currentMatch = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.(QUERY)?.matches ?? window.innerWidth >= 1024);

export default function useDesktopAuthHero() {
  const [desktop, setDesktop] = useState(currentMatch);
  useEffect(() => {
    const query = window.matchMedia?.(QUERY);
    const update = () => setDesktop(currentMatch());
    update();
    if (query?.addEventListener) {
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    if (query?.addListener) {
      query.addListener(update);
      return () => query.removeListener(update);
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return desktop;
}
