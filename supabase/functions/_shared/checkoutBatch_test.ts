import { checkoutBatchEnabled } from "./checkoutBatch.ts";

const first = "e6721285-2254-4cea-bfb4-ab31a3993ebd";
const second = "0854b61f-0b61-41f1-b1bc-deb8bfe366dd";

Deno.test("batch selection requires an explicit flag and a complete valid cohort", () => {
  for (const value of [undefined, "", "false", "1", "TRUE", " true"]) {
    if (checkoutBatchEnabled(first, value, first)) throw new Error("Unexpected activation");
  }
  for (const cohort of [undefined, "", "*", second, first + ",", first + ",*", first + ",oops"]) {
    if (checkoutBatchEnabled(first, "true", cohort)) throw new Error("Unexpected cohort");
  }
  if (checkoutBatchEnabled("oops", "true", "oops")) throw new Error("Invalid workspace");
  if (!checkoutBatchEnabled(first, "true", second + ", " + first.toUpperCase())) {
    throw new Error("Expected eligible workspace");
  }
});
