# Integration verification — December 1, 2026 (Pacific)

Synthetic local replica set, Firebase Auth emulator, real integrated backend and k6 2.4.0 on Node 22.23.5. The fixture had 700 applications, 30 graders and 200 applicants assigned for grading. Each grader corrected selected answers and reloaded the group; a second run put all graders behind one simulated campus IP. Average pacing was one second between grades, intentionally stressing simultaneous saves.

| Check | Separate IPs | Shared campus IP |
| --- | ---: | ---: |
| My rooms p95 | 117 ms | 111 ms |
| Group page p95 | 119 ms | 90 ms |
| Grade save p95 | 435 ms | 53 ms |
| Grade save p99 / maximum | 1,145 / 1,802 ms | 96 / 134 ms |
| Final grades correct | 200/200 | 200/200 |
| Corrections persisted | 25 | 25 |
| Duplicate evaluations | 0 | 0 |
| Failed HTTP requests / rate limited | 0 / 0 | 0 / 0 |
| Peak database operations/s, 1-second sample | 731.9 | 528.1 |
| Peak database operations/s, 10-second average | 418.5 | 348.3 |
| Peak backend memory | 119 MB | 119 MB |

All k6 correctness and latency thresholds passed. The local database counters exceeded the 100 operations/second budget: **production capacity is not validated**. Atlas documents a 100 operations/second free-cluster limit and throttling above it in its [free-cluster limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/). Local replica-set counters are an engineering warning, not a measurement of a deployed Atlas quota. Validate the actual project/tier, real pacing, throttling and alerts in staging before opening recruitment. The sequential runs also include warm-cache effects; the p95 difference is not evidence that sharing an IP improves performance.

Additional checks: 897 backend tests passed on a disposable MongoDB replica set; one optional age-CLI interop test skipped. All 250 frontend tests, ESLint, the Vite build and the real Chromium applicant/admin privacy journey passed. Coverage instrumentation was exercised after Jest dependency overrides. Root/backend/frontend/test-stack dependency audits were clean. The offsite Docker/OpenSSL backup drill is left to its GitHub Actions check because Docker was unavailable locally.

Reproduce with Node 22 and installed dependencies: `cd loadtest && npm run test:backend -- --silent --testTimeout=60000`; frontend `npm run lint`, `npm test -- --runInBand`, `npm run build`; e2e `npm test`. For grading, start `npm run stack`, then run `GRADE_PACE=1 npm run grading` and `GRADE_PACE=1 node run.js grading --shared-ip` with k6 on PATH. These commands use local disposable services; never supply production credentials.
