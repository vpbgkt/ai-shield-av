'use strict';

const { rateLimit } = require('../rate-limit');

function fakeRes() {
  const res = { headers: {}, statusCode: 200, body: null };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

test('allows max requests per window per IP, then 429 with Retry-After, then resets', () => {
  let t = 1_000_000;
  const mw = rateLimit({ windowMs: 60_000, max: 3, now: () => t });
  const call = (ip) => { const res = fakeRes(); let passed = false; mw({ ip }, res, () => { passed = true; }); return { passed, res }; };

  expect([1, 2, 3].map(() => call('1.1.1.1').passed)).toEqual([true, true, true]);
  const blocked = call('1.1.1.1');
  expect(blocked.passed).toBe(false);
  expect(blocked.res.statusCode).toBe(429);
  expect(blocked.res.headers['Retry-After']).toBe('60');

  // other clients are not affected
  expect(call('2.2.2.2').passed).toBe(true);

  // next window
  t += 60_000;
  expect(call('1.1.1.1').passed).toBe(true);
});
