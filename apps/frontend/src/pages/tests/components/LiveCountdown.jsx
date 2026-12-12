import { useSyncExternalStore } from "react";
import { Clock, Timer } from "lucide-react";
import { getTimeUntil } from "../../../shared/utils/testClassification";

const listeners = new Set();
let interval;
let tick = 0;

function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    interval = setInterval(() => {
      tick += 1;
      listeners.forEach((notify) => notify());
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) clearInterval(interval);
  };
}

const skipSubscription = () => () => {};
const getTick = () => tick;
const getServerTick = () => 0;
const useCountdown = (until) =>
  useSyncExternalStore(
    new Date(until).getTime() > Date.now() ? subscribe : skipSubscription,
    getTick,
    getServerTick,
  );

export function LiveStartsIn({ start }) {
  useCountdown(start);
  return (
    <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
      <Clock className="w-3 h-3" aria-hidden="true" />
      Starts in {getTimeUntil(start)}
    </span>
  );
}

function formatTimeLeft(end) {
  if (!end) return "Closing Soon";
  const diff = new Date(end).getTime() - Date.now();
  if (!Number.isFinite(diff) || diff <= 0) return "Session Ended";
  const hours = Math.floor(diff / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  const seconds = Math.floor((diff % 60000) / 1000);
  if (hours > 24)
    return `${Math.floor(hours / 24)}d ${hours % 24}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  return `${minutes}m ${seconds}s`;
}

export function LiveTimeLeft({ end }) {
  useCountdown(end);
  return (
    <span title="Time left in this window">
      <Timer
        className="w-3 h-3 inline mr-0.5 text-sky-600"
        aria-hidden="true"
      />
      {formatTimeLeft(end)}
    </span>
  );
}
