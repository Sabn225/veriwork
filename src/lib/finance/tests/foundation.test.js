import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes as nodeRandom } from 'node:crypto';
import {
  sha256Hex, hmacSha256Hex, canonicalJson, constantTimeEqual, base64urlEncode, base64urlDecode, toHex, fromHex, randomCode,
} from '../sha256.js';
import {
  applyBps, applyBpsFloor, mulDivFloor, mulDivRound, splitEqual, splitByBps, parseWholeAmount, parsePercentToBps, bpsToPercent, formatAmount, isMoney, assertMoney,
} from '../money.js';
import { FinanceError } from '../errors.js';

test('sha256 matches node:crypto on empty, known and random inputs (including block boundaries)', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const len of [1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 10_000]) {
    const bytes = nodeRandom(len);
    assert.equal(sha256Hex(bytes), createHash('sha256').update(bytes).digest('hex'), `length ${len}`);
  }
  assert.equal(sha256Hex('Việt Nam — đồng'), createHash('sha256').update('Việt Nam — đồng').digest('hex'));
});

test('hmac-sha256 matches node:crypto, including keys longer than one block', () => {
  for (const keyLen of [1, 32, 64, 65, 200]) {
    const key = nodeRandom(keyLen);
    const msg = nodeRandom(77);
    assert.equal(hmacSha256Hex(key, msg), createHmac('sha256', key).update(msg).digest('hex'));
  }
  // RFC 4231 test case 2
  assert.equal(hmacSha256Hex('Jefe', 'what do ya want for nothing?'), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
});

test('canonicalJson ignores key order and drops undefined', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: 2 }], c: undefined } }), '{"a":{"d":[3,{"x":2,"y":1}]},"b":1}');
  assert.throws(() => canonicalJson({ n: NaN }), TypeError);
});

test('encoding helpers round-trip; constantTimeEqual compares by value', () => {
  const bytes = nodeRandom(33);
  assert.deepEqual(base64urlDecode(base64urlEncode(bytes)), new Uint8Array(bytes));
  assert.deepEqual(fromHex(toHex(bytes)), new Uint8Array(bytes));
  assert.ok(constantTimeEqual('abc', 'abc'));
  assert.ok(!constantTimeEqual('abc', 'abd'));
  assert.ok(!constantTimeEqual('abc', 'abcd'));
  assert.match(randomCode(10), /^[A-HJ-NP-Z2-9]{10}$/);
});

test('money: fees round half up, pools round down, no floats anywhere', () => {
  assert.equal(applyBps(5_000_000, 1500), 750_000);
  assert.equal(applyBps(333, 1500), 50);          // 49.95 -> 50
  assert.equal(applyBps(10, 1500), 2);            // 1.5 -> 2 (half up)
  assert.equal(applyBpsFloor(333, 1500), 49);
  assert.equal(mulDivFloor(9_000_000_000_000, 9999, 10_000), 8_999_100_000_000);   // would overflow a float product
  assert.equal(mulDivRound(1, 1, 2), 1);
  assert.equal(mulDivRound(1, 1, 3), 0);
  assert.throws(() => applyBps(1.5, 1500), FinanceError);
  assert.throws(() => applyBps(-1, 1500), FinanceError);
});

test('money: splitEqual always adds up to the total and differs by at most one unit', () => {
  assert.deepEqual(splitEqual(1_000_000, 5), [200_000, 200_000, 200_000, 200_000, 200_000]);
  assert.deepEqual(splitEqual(1_000_000, 3), [333_334, 333_333, 333_333]);
  assert.deepEqual(splitEqual(7, 3), [3, 2, 2]);
  assert.deepEqual(splitEqual(0, 3), [0, 0, 0]);
  for (let total = 0; total < 400; total += 1) {
    for (let n = 1; n <= 7; n += 1) {
      const s = splitEqual(total, n);
      assert.equal(s.reduce((a, b) => a + b, 0), total);
      assert.ok(Math.max(...s) - Math.min(...s) <= 1);
      assert.deepEqual(s, [...s].sort((a, b) => b - a), 'bigger shares come first');
    }
  }
});

test('money: splitByBps gives the remainder to the chosen share and keeps the total', () => {
  assert.deepEqual(splitByBps(750_000, [3500, 3000, 2000, 1500]), [262_500, 225_000, 150_000, 112_500]);
  assert.deepEqual(splitByBps(1001, [3500, 3000, 2000, 1500]), [350, 300, 200, 151]);
  assert.throws(() => splitByBps(100, [5000, 4000]), FinanceError);
});

test('money: parsing and formatting', () => {
  assert.equal(parseWholeAmount('5.000.000'), 5_000_000);
  assert.equal(parseWholeAmount('5,000,000'), 5_000_000);
  assert.equal(parseWholeAmount(' 5 000 000 '), 5_000_000);
  assert.equal(parseWholeAmount('5000000'), 5_000_000);
  assert.equal(parseWholeAmount('5000.5'), null);
  assert.equal(parseWholeAmount('-5'), null);
  assert.equal(parseWholeAmount('abc'), null);
  assert.equal(parseWholeAmount(''), null);
  assert.equal(parseWholeAmount('99999999999999999'), null);
  assert.equal(parsePercentToBps('15'), 1500);
  assert.equal(parsePercentToBps('12,5'), 1250);
  assert.equal(parsePercentToBps('0.05'), 5);
  assert.equal(parsePercentToBps('100'), 10_000);
  assert.equal(parsePercentToBps('100.5'), null);
  assert.equal(parsePercentToBps('1.234'), null);
  assert.equal(parsePercentToBps('x'), null);
  assert.equal(bpsToPercent(1500), '15');
  assert.equal(bpsToPercent(1250), '12.5');
  assert.equal(bpsToPercent(1505), '15.05');
  assert.equal(formatAmount(5_750_000, 'VND', 'en'), '5,750,000 VND');
  assert.equal(formatAmount(5_750_000, 'VND', 'vi'), '5.750.000 VND');
  assert.equal(formatAmount(123_456, 'USD', 'en'), '1,234.56 USD');
  assert.ok(isMoney(0) && isMoney(5_000_000));
  assert.ok(!isMoney(0.1) && !isMoney(-1) && !isMoney(2 ** 53) && !isMoney('5'));
  assert.throws(() => assertMoney(1e13), FinanceError);
});
