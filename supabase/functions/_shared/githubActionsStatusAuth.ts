import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
} from "npm:jose@6.1.3";

const GITHUB_ACTIONS_OIDC_HEADER = "x-itx-github-oidc";
const GITHUB_ACTIONS_ISSUER = "https://token.actions.githubusercontent.com";
const GITHUB_ACTIONS_JWKS_URL =
  "https://token.actions.githubusercontent.com/.well-known/jwks";
const GITHUB_ACTIONS_STATUS_AUDIENCE = "itemtraxx-system-status";
const GITHUB_ACTIONS_REPOSITORY = "ItemTraxxCo/ItemTraxx-App";
const GITHUB_ACTIONS_REPOSITORY_ID = "1131336699";
const GITHUB_ACTIONS_STATUS_WORKFLOW_REF =
  `${GITHUB_ACTIONS_REPOSITORY}/.github/workflows/kill-switch-preflight.yml@`;
const MAX_GITHUB_ACTIONS_TOKEN_LENGTH = 8192;

let cachedGithubActionsJwks:
  | ReturnType<typeof createRemoteJWKSet>
  | null = null;

export type GithubActionsStatusAuth =
  | { kind: "anonymous" }
  | { kind: "authenticated"; key: string }
  | { kind: "invalid" };

const readClaim = (payload: JWTPayload, name: string) => {
  const value = payload[name];
  return typeof value === "string" ? value : "";
};

const isPositiveIntegerClaim = (value: string) =>
  /^[1-9][0-9]{0,19}$/.test(value);

/**
 * Authenticate the short-lived GitHub Actions identity used by the reusable
 * kill-switch workflow. The limiter identity is scoped to one workflow run,
 * so a valid check cannot consume another run's allowance.
 */
export const resolveGithubActionsStatusAuth = async (
  request: Request,
): Promise<GithubActionsStatusAuth> => {
  const rawToken = request.headers.get(GITHUB_ACTIONS_OIDC_HEADER);
  if (rawToken === null) return { kind: "anonymous" };

  const token = rawToken.trim();
  if (!token || token.length > MAX_GITHUB_ACTIONS_TOKEN_LENGTH) {
    return { kind: "invalid" };
  }

  try {
    cachedGithubActionsJwks ??= createRemoteJWKSet(
      new URL(GITHUB_ACTIONS_JWKS_URL),
    );
    const { payload } = await jwtVerify(token, cachedGithubActionsJwks, {
      issuer: GITHUB_ACTIONS_ISSUER,
      audience: GITHUB_ACTIONS_STATUS_AUDIENCE,
      algorithms: ["RS256"],
    });
    const repository = readClaim(payload, "repository");
    const repositoryId = readClaim(payload, "repository_id");
    const workflowRef = readClaim(payload, "job_workflow_ref");
    const runId = readClaim(payload, "run_id");
    const runAttempt = readClaim(payload, "run_attempt");
    if (
      repository !== GITHUB_ACTIONS_REPOSITORY ||
      repositoryId !== GITHUB_ACTIONS_REPOSITORY_ID ||
      !workflowRef.startsWith(GITHUB_ACTIONS_STATUS_WORKFLOW_REF) ||
      workflowRef.length === GITHUB_ACTIONS_STATUS_WORKFLOW_REF.length ||
      !isPositiveIntegerClaim(runId) ||
      !isPositiveIntegerClaim(runAttempt)
    ) {
      return { kind: "invalid" };
    }

    return {
      kind: "authenticated",
      key: `github-actions-${repositoryId}-${runId}-${runAttempt}`,
    };
  } catch {
    return { kind: "invalid" };
  }
};
