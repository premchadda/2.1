// API payloads occasionally repeat a row (joins or pagination overlap); the
// duplicated React key then makes React drop/duplicate cards unpredictably.
// Keep the FIRST occurrence so the server's ordering survives, and keep items
// without a usable key: they may be legitimate distinct entries.
export const dedupeById = (
  items,
  getId = (x) => x?.id ?? x?._id ?? x?.slug,
) => {
  const seen = new Set();
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item) return false;
    const key = getId(item);
    if (key === undefined || key === null || key === "") return true;
    const k = String(key);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

export default dedupeById;
