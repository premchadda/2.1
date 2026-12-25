// Process-local cache of authoritative, strictly read global settings.
// Other replicas observe changes at most five seconds after their last read;
// local writes explicitly invalidate this cache before/after committing.
export const MAINTENANCE_CACHE_TTL_MS = 5000;
let cachedMaintenance = null;
let cachedAt = 0;
let generation = 0;
let inFlight = null;

export function invalidateMaintenanceCache() {
  generation++;
  cachedMaintenance = null;
  cachedAt = 0;
  inFlight = null;
}

export async function readMaintenanceState(getPublicSettings) {
  // A settings write during a read can invalidate that snapshot; retry
  // against the latest generation, but fail closed under sustained churn.
  for (let attempt = 0; attempt < 3; attempt++) {
    const now = Date.now();
    if (cachedMaintenance && now - cachedAt < MAINTENANCE_CACHE_TTL_MS) {
      return cachedMaintenance;
    }

    const currentGeneration = generation;
    if (!inFlight) {
      const promise = Promise.resolve().then(() =>
        getPublicSettings({ strict: true }),
      );
      inFlight = { generation: currentGeneration, startedAt: now, promise };
    }
    const pending = inFlight;
    try {
      const settings = await pending.promise;
      if (pending.generation !== generation) continue;

      const maintenance = settings?.maintenance;
      if (typeof maintenance?.enabled !== "boolean") {
        throw new Error("Invalid strict maintenance configuration");
      }
      cachedMaintenance = maintenance;
      cachedAt = pending.startedAt;
      return maintenance;
    } finally {
      if (inFlight === pending) inFlight = null;
    }
  }
  throw new Error("Maintenance settings changed during lookup");
}
