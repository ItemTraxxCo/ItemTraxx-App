import { exportJWK, generateKeyPair, SignJWT } from "npm:jose@6.1.3";
import { resolveGithubActionsStatusAuth } from "./githubActionsStatusAuth.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test(
  "GitHub Actions status auth isolates signed workflow runs from anonymous traffic",
  async () => {
    const issuer = "https://token.actions.githubusercontent.com";
    const audience = "itemtraxx-system-status";
    const kid = "github-actions-status-test";
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const publicJwk = {
      ...await exportJWK(publicKey),
      kid,
      alg: "RS256",
      use: "sig",
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request) => {
      const requestedUrl = input instanceof Request ? input.url : String(input);
      assert(
        requestedUrl ===
          "https://token.actions.githubusercontent.com/.well-known/jwks",
        `unexpected GitHub Actions JWKS request: ${requestedUrl}`,
      );
      return Promise.resolve(
        Response.json({ keys: [publicJwk] }, {
          headers: { "cache-control": "public, max-age=60" },
        }),
      );
    }) as typeof fetch;

    const signedToken = async (
      claims: Record<string, string> = {},
      tokenAudience = audience,
    ) =>
      await new SignJWT({
        repository: "ItemTraxxCo/ItemTraxx-App",
        repository_id: "1131336699",
        job_workflow_ref:
          "ItemTraxxCo/ItemTraxx-App/.github/workflows/kill-switch-preflight.yml@refs/heads/main",
        run_id: "1234567890",
        run_attempt: "1",
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", kid })
        .setIssuer(issuer)
        .setAudience(tokenAudience)
        .setIssuedAt()
        .setExpirationTime("2m")
        .sign(privateKey);
    const requestWithToken = (token: string) =>
      new Request("https://example.test/functions/v1/system-status", {
        headers: { "x-itx-github-oidc": token },
      });

    try {
      const anonymous = await resolveGithubActionsStatusAuth(
        new Request("https://example.test/functions/v1/system-status"),
      );
      assert(
        anonymous.kind === "anonymous",
        "requests without the dedicated header must retain anonymous behavior",
      );

      const firstToken = await signedToken();
      const firstRun = await resolveGithubActionsStatusAuth(
        requestWithToken(firstToken),
      );
      assert(
        firstRun.kind === "authenticated" &&
          firstRun.key === "github-actions-1131336699-1234567890-1",
        "a signed token for the reusable workflow must receive its run-scoped identity",
      );

      const secondRun = await resolveGithubActionsStatusAuth(
        requestWithToken(await signedToken({ run_id: "1234567891" })),
      );
      assert(
        secondRun.kind === "authenticated" &&
          secondRun.key !== firstRun.key,
        "separate workflow runs must not consume each other's limiter allowance",
      );

      const retry = await resolveGithubActionsStatusAuth(
        requestWithToken(await signedToken({ run_attempt: "2" })),
      );
      assert(
        retry.kind === "authenticated" && retry.key !== firstRun.key,
        "a rerun must have its own allowance",
      );

      for (
        const claims of [
          { repository_id: "1" },
          { run_id: "" },
          { run_attempt: "0" },
          {
            job_workflow_ref:
              "ItemTraxxCo/ItemTraxx-App/.github/workflows/kill-switch-preflight.yml@",
          },
        ] as Record<string, string>[]
      ) {
        const result = await resolveGithubActionsStatusAuth(
          requestWithToken(await signedToken(claims)),
        );
        assert(
          result.kind === "invalid",
          "invalid workflow claims must be rejected",
        );
      }

      const wrongRepository = await resolveGithubActionsStatusAuth(
        requestWithToken(
          await signedToken({
            repository: "attacker/ItemTraxx-App",
          }),
        ),
      );
      assert(
        wrongRepository.kind === "invalid",
        "a GitHub-signed token from another repository must be rejected",
      );

      const wrongWorkflow = await resolveGithubActionsStatusAuth(
        requestWithToken(
          await signedToken({
            job_workflow_ref:
              "ItemTraxxCo/ItemTraxx-App/.github/workflows/attacker.yml@refs/heads/main",
          }),
        ),
      );
      assert(
        wrongWorkflow.kind === "invalid",
        "another workflow in the repository must not receive monitor admission",
      );

      const wrongAudience = await resolveGithubActionsStatusAuth(
        requestWithToken(await signedToken({}, "attacker-service")),
      );
      assert(
        wrongAudience.kind === "invalid",
        "a token issued for another audience must be rejected",
      );

      const tokenParts = firstToken.split(".");
      assert(
        tokenParts.length === 3,
        "the signed test token must be compact JWT",
      );
      const [header = "", payload = "", signature = ""] = tokenParts;
      const tamperedToken = `${header}.${payload}.${
        signature.startsWith("a") ? "b" : "a"
      }${signature.slice(1)}`;
      const tampered = await resolveGithubActionsStatusAuth(
        requestWithToken(tamperedToken),
      );
      assert(
        tampered.kind === "invalid",
        "a modified token signature must not receive workflow admission",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);
