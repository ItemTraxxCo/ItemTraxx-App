// Never serialize assertions' objects, string values or messages.
export function assertionDiff(error) {
  const safe = (value) => typeof value === 'boolean' || Number.isFinite(value) ? value : '[redacted]';
  return { operator: error.operator, expected: safe(error.expected), actual: safe(error.actual) };
}

// CI gets an explicit projection, never the raw local diagnostics or samples.
export function ciReport(report) {
  const {
    revision, suite, engines, fixture, negativeControl, passed, cleaned, runtimeCleaned,
    databaseMs, runtimeMs, loginPageMs, fixtureAndLoginMs, packMs, warmupMs, elapsedMs,
    assertions, databaseRace, journeys, disconnectedControl, failure, diff, summary,
  } = report;
  const calls = {};
  for (const [key, count] of Object.entries(report.calls ?? {})) {
    const service = key.split(' ')[0];
    calls[service] = (calls[service] ?? 0) + count;
  }
  return {
    revision, suite, engines, fixture, negativeControl, passed, cleaned, runtimeCleaned,
    databaseMs, runtimeMs, loginPageMs, fixtureAndLoginMs, packMs, warmupMs, elapsedMs,
    assertions, journeys, disconnectedControl, failure, diff, summary, calls,
    databaseRace: report.databaseRace && {
      name: databaseRace.name, passed: databaseRace.passed, waiters: databaseRace.waiters,
      barrierMs: databaseRace.barrierMs, batchApi: databaseRace.batchApi,
      offlineBatchApi: databaseRace.offlineBatchApi,
    },
    schemaChecksum: report.schemaChecksum,
    checks: report.checks?.map(({ name, passed, ms, failure, diff, batchRpcs, itemRpcs, barcodeReads, committedPrefix, barrierMs }) =>
      ({ name, passed, ms, failure, diff, batchRpcs, itemRpcs, barcodeReads, committedPrefix, barrierMs })),
  };
}
