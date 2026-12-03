export type SubmissionConfirmationPayload = {
  kind: "contact_sales" | "demo" | "support" | "security_report";
  submissionRef: string;
  submittedAt: string;
};

const STORAGE_KEY = "itemtraxx.submit-confirmation";
const MAX_CONFIRMATION_AGE_MS = 30 * 60 * 1000;
let inMemoryConfirmation: SubmissionConfirmationPayload | null = null;

export const saveSubmissionConfirmation = (payload: SubmissionConfirmationPayload) => {
  if (typeof window === "undefined") return;
  inMemoryConfirmation = payload;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Keep the successful in-app navigation working when browser storage is unavailable.
  }
};

const isFreshConfirmation = (value: unknown, now: number): value is SubmissionConfirmationPayload => {
  if (!value || typeof value !== "object") return false;
  const payload = value as Partial<SubmissionConfirmationPayload>;
  const submittedAt = Date.parse(payload.submittedAt ?? "");
  return (
    ["contact_sales", "demo", "support", "security_report"].includes(payload.kind ?? "") &&
    typeof payload.submissionRef === "string" &&
    payload.submissionRef.trim().length > 0 &&
    Number.isFinite(submittedAt) &&
    submittedAt <= now &&
    now - submittedAt <= MAX_CONFIRMATION_AGE_MS
  );
};

export const getSubmissionConfirmation = (now = Date.now()): SubmissionConfirmationPayload | null => {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.sessionStorage.getItem(STORAGE_KEY);
    if (!stored) {
      if (isFreshConfirmation(inMemoryConfirmation, now)) return inMemoryConfirmation;
      clearSubmissionConfirmation();
      return null;
    }
    const parsed: unknown = JSON.parse(stored);
    if (isFreshConfirmation(parsed, now)) {
      inMemoryConfirmation = parsed;
      return parsed;
    }
  } catch {
    if (isFreshConfirmation(inMemoryConfirmation, now)) return inMemoryConfirmation;
  }
  clearSubmissionConfirmation();
  return null;
};

export const clearSubmissionConfirmation = () => {
  inMemoryConfirmation = null;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage may be unavailable in privacy-restricted browser contexts.
  }
};
