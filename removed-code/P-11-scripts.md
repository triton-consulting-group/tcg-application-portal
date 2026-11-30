# P-11: script cleanup

Pull request #139. Restore from commit `4b4cfab43f497ef104e61144be3cf77f95217a52`.

All paths are in `backend/scripts/`.

| Files | Why removed |
| --- | --- |
| `addCaseNightToRemaining.js`, `checkCurrentData.js`, `debugCaseNight.js`, `finalVerification.js`, `resetCaseGroups.js` | Empty |
| `bottleneck-analysis-2025-08-08T06-27-13-712Z.txt`, `bottleneck-metrics-2025-08-08T06-27-13-712Z.json`, `optimized-bottleneck-analysis-2025-08-08T06-36-10-232Z.txt`, `scaling-analysis-2025-08-08T06-44-21-268Z.txt` | Old test reports |
| `testPagination.js`, `testFrontendPagination.js`, `testPaginationWithFirstLast.js` | Called routes that require admin sign-in, without signing in |
| `loadTest.js`, `bottleneckTest.js`, `optimizedBottleneckTest.js`, `scalingTest.js`, `runTests.js` | Old performance tests and helper. See [`loadtest/`](../loadtest/README.md) |

Example:

```bash
git restore --source=4b4cfab -- backend/scripts/scalingTest.js
```
