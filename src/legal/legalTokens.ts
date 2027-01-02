// Values for the [[TOKEN]] placeholders used in docs/legal/*.md.
// Any token left undefined or empty renders as a highlighted "pending" marker
// so an unfinished draft is never mistaken for final text.
// Tokens that are deliberately still open (decisions or facts not yet confirmed).
// They render as a highlighted "pending" marker until a value is added below.
// Empty means every token in docs/legal is filled.
export const LEGAL_PENDING_TOKENS: readonly string[] = [];

export const LEGAL_TOKEN_VALUES: Readonly<Record<string, string | undefined>> = {
  EFFECTIVE_DATE: "November 4, 2026",
  BORROWER_POLICY_EFFECTIVE_DATE: "December 31, 2026",
  ENTITY_DESCRIPTION: "ItemTraxx Co., a California company",
  MAILING_ADDRESS: "670 San Antonio Rd Apt 16, Palo Alto, CA 94306",
  GOVERNING_COUNTY: "Santa Clara County, California",
  DATABASE_REGION: "US-West",
  BACKUP_LOCATION: "US-West",
  BACKUP_RETENTION_DAYS: "30",
  ANALYTICS_RETENTION: "3 calendar months",
  OTHER_DATA_INCIDENT_NOTICE: "72 hours",
  ERROR_REPORT_RETENTION_DAYS: "90",
  DATA_BREACH_CAP:
    "the total fees paid or payable by the Customer for the Service during the 12 months before the event giving rise to the claim",
};

const TOKEN_RE = /\[\[([A-Z][A-Z0-9_]*)\]\]/g;

export const substituteTokens = (source: string, unresolved: Set<string>): string =>
  source.replace(TOKEN_RE, (_match, name: string) => {
    const value = LEGAL_TOKEN_VALUES[name];
    if (value && value.trim()) return value.trim();
    unresolved.add(name);
    return `<mark class="legal-pending" data-token="${name}">${name.replace(/_/g, " ").toLowerCase()} (pending)</mark>`;
  });
