import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "@trstprep/shared-config";
import { markUpdateApplied } from "../lib/pwaUpdate";

import { monitorPwaUpdates } from "@trstprep/shared-hooks/monitorPwaUpdates.js";

export {
  monitorPwaUpdates,
  UPDATE_CHECK_INTERVAL_MS,
} from "@trstprep/shared-hooks/monitorPwaUpdates.js";

export default function usePwaUpdate() {
  const monitorRef = useRef(null);
  const [needRefresh, setNeedRefresh] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    let active = true;
    const sw = navigator.serviceWorker;
    const base = import.meta.env.BASE_URL;
    sw.register(`${base}sw.js`, { updateViaCache: "none" })
      .then((registration) => {
        if (active)
          monitorRef.current = monitorPwaUpdates(registration, sw, () =>
            setNeedRefresh(true),
          );
      })
      .catch((error) => {
        if (active)
          logger.error("[PWA] Service worker registration failed", error);
      });
    return () => {
      active = false;
      monitorRef.current?.dispose();
      monitorRef.current = null;
    };
  }, []);

  const cancelUpdate = useCallback(() => monitorRef.current?.cancel(), []);

  const applyUpdate = useCallback((canReload, onBlocked) => {
    if (!monitorRef.current) throw new Error("Service worker is not ready");
    monitorRef.current.apply(() => {
      if (!canReload()) {
        onBlocked?.();
        return;
      }
      markUpdateApplied();
      window.location.reload();
    });
  }, []);

  return { needRefresh, applyUpdate, cancelUpdate };
}
