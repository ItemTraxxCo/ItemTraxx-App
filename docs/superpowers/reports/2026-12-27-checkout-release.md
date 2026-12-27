# Checkout release record

On 2026-12-27 UTC the production database, checkout functions and two Workers were deployed from the reviewed working tree based on `2604ee516463db5b227434e1c0d034185680a43f`. The requested deployment targeted production directly. Hosted staging was left unchanged. [Cohort activation](../../devops/checkout-rollout.md) remains pending separate approval, staging verification and observation. A push to `dev/mmango10` builds a Vercel preview.

## Rehearsal

- The release candidate passed all 310 checks across the four local engine combinations. Runs `itx-76a0394adad7fc6e`, `itx-7585537fe1586d21`, `itx-56393855b99a106d` and `itx-df56e7f7b4448b9d` passed 76, 77, 78 and 79 checks. All 76 common cases matched with the transaction differences described in the [Phase E results](2026-12-27-checkout-offline-batching.md).
- New handlers with the prior database (`itx-49c410538ccaa95c`) and the prior handlers with the expanded database (`itx-71efe8ea80b9274d`) passed online checkout, offline return after reopening, Quick Return and disconnected-handler checks. The first attempt stopped at an outdated assertion for the admin role. The temporary copy matched the earlier SQL's individual-account role condition on rerun.
- Server-side eligibility now requires both an explicit flag and a valid list of workspace UUIDs. The live project contained neither batch flag nor cohort setting before or after deploy. Enabling batching globally with only a boolean is unsupported.

## Production verification and recovery references

The migration history records the full filename stem with the application timestamp. SQL bodies and effective grants were checked against the local definitions. Both original transition functions remain available. The replay fixes are active for per-item processing.

| Migration | Recorded version |
| --- | --- |
| `20261227020000_checkout_replay_guards` | `20261227025734` |
| `20261227030000_checkout_return_batch_v1` | `20261227025751` |
| `20261227040000_offline_checkout_batch_v1` | `20261227025806` |

| Component | Prior version | Deployed version |
| --- | --- | --- |
| `checkoutReturn` | 249 | 250 |
| `offline-checkout` | 88 | 89 |
| `itemtraxx-edge-proxy` | `ecc737f1-ea2e-481d-9312-944859f17fc7` | `0fa265f7-8397-49ef-9eac-03231f261fc0` |
| `itemtraxx-sgw` | `5e16ba44-bc4a-433f-a0d5-86a049f05edb` | `70633af6-4780-4914-8975-7125cc47254e` |

Both function versions were active with the existing gateway JWT settings. The entrypoints, shared cohort module, batch modules and offline contract matched local source. Wrangler reported 100% traffic to each deployed Worker. The edge status check reported operational, database and configuration OK, kill switch off. The SGW root returned HTTP 403 before and after deployment. No authenticated SGW or production inventory transactions were generated. Hosted propagation time for cohort changes and the 24-hour pack lifecycle remain unmeasured.
