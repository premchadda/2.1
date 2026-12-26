// Weekly leaderboard calculation already defined Monday–Sunday in India
// Standard Time (UTC+05:30). Use that same fixed calendar for daily/weekly
// reads and recalculation regardless of the Node server's timezone.
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const istCalendarDate = (date) =>
  new Date(new Date(date).getTime() + IST_OFFSET_MS);
const dateKey = (date) => date.toISOString().slice(0, 10);
export function getLeaderboardDateWindow(date = new Date(), weekly = false) {
  const calendar = istCalendarDate(date);
  if (!Number.isFinite(calendar.getTime()))
    throw new RangeError("Invalid leaderboard date");
  const batchDate = dateKey(calendar);
  const startCalendar = new Date(calendar);
  startCalendar.setUTCHours(0, 0, 0, 0);
  if (weekly)
    startCalendar.setUTCDate(
      startCalendar.getUTCDate() - ((startCalendar.getUTCDay() + 6) % 7),
    );
  const start = startCalendar.getTime() - IST_OFFSET_MS;
  return {
    batchDate,
    scopeDate: dateKey(startCalendar),
    start,
    endExclusive: start + (weekly ? 7 : 1) * DAY_MS,
  };
}
