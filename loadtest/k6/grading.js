// Case Night grading: every caser works at once, the way the "My room" and group pages do.
// Each one loads their rooms, then for every group: opens the group page, grades each applicant
// (sometimes correcting a grade), and reloads the page to confirm the grades are still there.
// GRADE_PACE is the average seconds between grades (0 = everyone saves as fast as possible).
import http from "k6/http";
import { check, sleep } from "k6";
import exec from "k6/execution";
import { SharedArray } from "k6/data";
import { Counter, Rate } from "k6/metrics";

const BASE = `${__ENV.BASE_URL || "http://127.0.0.1:5055"}/api`;
const PACE = Number(__ENV.GRADE_PACE ?? 3);
const SHARED_IP = __ENV.SHARED_IP === "1"; // every caser behind one IP, like one campus network

const night = JSON.parse(open("../.tmp/grading.json"));
const casers = new SharedArray("casers", () => JSON.parse(open("../.tmp/grading.json")).casers);

const gradeSuccess = new Rate("grade_success");
const corrections = new Counter("grade_corrections");
const rateLimited = new Counter("rate_limited_429");

export const options = {
  scenarios: {
    grading: { executor: "per-vu-iterations", vus: casers.length, iterations: 1, maxDuration: "20m" },
  },
  thresholds: {
    "http_req_duration{name:my-rooms}": ["p(95)<1000"],
    "http_req_duration{name:group-page}": ["p(95)<1000"],
    "http_req_duration{name:save-grade}": ["p(95)<1000"],
    http_req_failed: ["rate<0.01"],
    grade_success: ["rate>0.99"],
    checks: ["rate>0.99"],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};

// Same rule as lib/final-result.js
const decide = (applicationId) => {
  const n = parseInt(applicationId.slice(-4), 16);
  const final = n % 3 === 0 ? "Fail" : "Pass";
  const corrected = n % 8 === 0;
  return { final, corrected, first: corrected ? (final === "Pass" ? "Fail" : "Pass") : final };
};

const pause = () => { if (PACE > 0) sleep(PACE * (0.5 + Math.random())); };

export default function () {
  const index = exec.vu.idInTest - 1;
  const me = casers[index % casers.length];
  const params = (name, extra = {}) => ({
    headers: {
      Authorization: `Bearer ${me.token}`, "X-Forwarded-For": SHARED_IP ? "10.9.9.9" : me.ip,
      "Content-Type": "application/json",
    },
    tags: { name },
    ...extra,
  });
  const track = (res) => { if (res.status === 429) rateLimited.add(1); return res; };
  const save = (applicationId, result) => {
    const res = track(http.put(`${BASE}/case-groups/round/evaluations?cycle=${night.cycle}&kind=case-night`,
      JSON.stringify({ applicationId, result, notes: `Load test notes: ${result}` }), params("save-grade")));
    gradeSuccess.add(res.status === 200);
  };

  const mine = track(http.get(`${BASE}/rounds/${night.roundId}/my-rooms`, params("my-rooms")));
  check(mine, { "my rooms loads": (r) => r.status === 200 && r.json().length > 0 });

  for (const group of me.groups) {
    const url = `${BASE}/rounds/${night.roundId}/groups/${group.id}`;
    check(track(http.get(url, params("group-page"))), { "group page loads": (r) => r.status === 200 });

    for (const applicationId of group.members) {
      const choice = decide(applicationId);
      pause();
      save(applicationId, choice.first);
      if (choice.corrected) {
        pause();
        save(applicationId, choice.final);
        corrections.add(1);
      }
    }

    // A refresh must still show every grade
    check(track(http.get(url, params("group-page"))), {
      "grades survive a refresh": (r) => r.status === 200 && r.json("graded") === group.members.length,
    });
  }

  // Casers must not be able to grade another room's applicants
  const other = casers[(index + 1) % casers.length];
  if (other.email !== me.email) {
    const res = http.put(`${BASE}/case-groups/round/evaluations?cycle=${night.cycle}&kind=case-night`,
      JSON.stringify({ applicationId: other.groups[0].members[0], result: "Pass" }),
      params("grade-other-room", { responseCallback: http.expectedStatuses(403) }));
    check(res, { "other rooms are refused (403)": (r) => r.status === 403 });
  }
}
