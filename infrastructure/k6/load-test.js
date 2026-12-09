// k6 run -e BASE=http://localhost:4000/api/v1 -e EMAIL=demo@applypilot.local -e PASS=... infrastructure/k6/load-test.js
// Ramps to 5,000 virtual users; raise stages gradually and watch p95 + DB/Redis CPU. Never skip the ramp.
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '2m', target: 500 },
    { duration: '5m', target: 2500 },
    { duration: '10m', target: 5000 },
    { duration: '2m', target: 0 },
  ],
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<500'] },
};

const BASE = __ENV.BASE || 'http://localhost:4000/api/v1';

export function setup() {
  const res = http.post(`${BASE}/auth/login`, JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASS }), {
    headers: { 'Content-Type': 'application/json' },
  });
  return { token: res.json('accessToken') };
}

export default function (data) {
  const h = { headers: { Authorization: `Bearer ${data.token}`, 'X-ApplyPilot-Client': 'extension' } };
  const board = http.get(`${BASE}/jobs/board?limit=24&page=${1 + Math.floor(Math.random() * 5)}`, h);
  check(board, { 'board 200': (r) => r.status === 200 });
  check(http.get(`${BASE}/auth/me`, h), { 'me 200': (r) => r.status === 200 });
  sleep(1 + Math.random() * 3);
}
