const SSC_CALENDAR = "https://ssc.gov.in/for-candidates/examination-calendar";

// Source-backed fallback for a particular edition only. Never roll these
// dates into a new cycle or overwrite a meaningful cycle-specific DB value.
const SSC_2026 = {
  "ssc-cgl": {
    event: "Tier-I (computer-based exam)",
    date: "30 Sep – 28 Oct 2026",
    status: "completed",
    source:
      "https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/writeup_04112026.pdf",
  },
  "ssc-chsl": {
    event: "Tier-I (computer-based exam)",
    date: "3–31 Dec 2026",
    status: "scheduled",
    source:
      "https://ssc.gov.in/api/attachment/uploads%5CmasterData%5CNoticeBoards%5Cnotice_23112026.pdf",
  },
  "ssc-gd": {
    event: "Computer-based exam",
    date: "27 Apr – 31 May 2026",
    status: "completed",
    source:
      "https://ssc.gov.in/api/attachment/uploads/masterData/AnswerKeys/tentative_answerkey_15062026.pdf",
  },
};

export const meaningfulExamDate = (value) =>
  typeof value === "string" &&
  value.trim() !== "" &&
  !/^(tba|tbd|n\/a|not announced|to be announced|to be notified|coming soon)\b/i.test(
    value.trim(),
  );

export function getVerifiedExamSchedule(slug, year) {
  const id = String(slug ?? "").toLowerCase();
  return {
    officialCalendar: id.startsWith("ssc-") ? SSC_CALENDAR : null,
    entry:
      Number(year) === 2026 && Object.hasOwn(SSC_2026, id)
        ? SSC_2026[id]
        : null,
  };
}
