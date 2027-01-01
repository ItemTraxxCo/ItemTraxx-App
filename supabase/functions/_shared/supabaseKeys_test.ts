import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  getSupabasePublishableKey,
  getSupabaseSecretKey,
} from "./supabaseKeys.ts";

for (
  const [kind, resolve, override, map, valid, wrongRole] of [
    [
      "secret",
      getSupabaseSecretKey,
      "ITX_SECRET_KEY",
      "SUPABASE_SECRET_KEYS",
      "sb_secret_test-only",
      "sb_publishable_test",
    ],
    [
      "publishable",
      getSupabasePublishableKey,
      "ITX_PUBLISHABLE_KEY",
      "SUPABASE_PUBLISHABLE_KEYS",
      "sb_publishable_test-only",
      "sb_secret_test",
    ],
  ] as const
) {
  Deno.test(`Supabase ${kind} override takes precedence and never falls through on error`, () => {
    for (
      const value of [
        ` ${valid} `,
        "",
        " ",
        wrongRole,
        "test.legacy.jwt",
        valid + " extra",
        valid + ".",
      ]
    ) {
      const result = resolve((name) => {
        assertEquals(name, override);
        return value;
      });
      assertEquals(result, value.trim() === valid ? valid : undefined);
    }
  });

  Deno.test(`Supabase ${kind} accepts only the matching modern default and never reads a legacy binding`, () => {
    const read = (raw?: string) =>
      resolve((name) => {
        if (name === override) return undefined;
        assertEquals(name, map);
        return raw;
      });
    assertEquals(
      read(JSON.stringify({ other: wrongRole, default: valid })),
      valid,
    );
    for (
      const bad of [
        undefined,
        "",
        "{",
        "null",
        "[]",
        JSON.stringify({ named: valid }),
      ]
    ) {
      assertEquals(read(bad), undefined);
    }
    for (
      const bad of [null, 1, [valid], {}, "", wrongRole, "test.legacy.jwt"]
    ) {
      assertEquals(read(JSON.stringify({ default: bad })), undefined);
    }
  });
}
