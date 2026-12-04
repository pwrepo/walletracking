import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressToHex, hexToAddress, isTronAddress } from '../lib/address';

test('accepts real TRON addresses', () => {
  assert.equal(isTronAddress('TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK'), true);
  assert.equal(isTronAddress('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'), true);
});

test('rejects a single mistyped character, wrong length and other text', () => {
  assert.equal(isTronAddress('TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATk'), false);
  assert.equal(isTronAddress('TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdAT'), false);
  assert.equal(isTronAddress('0x0d0707963952f2fba59dd06f2b425ace40b492fe'), false);
  assert.equal(isTronAddress('../../etc/passwd'), false);
  assert.equal(isTronAddress(''), false);
});

test('converts the hex form used for TRX transfers', () => {
  assert.equal(hexToAddress('410315391ea4ae6c3d91f4c555e7317417019ef4cd'), 'TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK');
  assert.equal(hexToAddress('4187574a56124f2611c72fb1a2182983d3eae081d6'), 'TNJpnzpg7qr8CJeu8fq6qJyT6yNuckc7oZ');
  assert.throws(() => hexToAddress('0315391ea4ae6c3d91f4c555e7317417019ef4cd'));
});

test('converts back to hex', () => {
  assert.equal(addressToHex('TAFWTF3f8oscrCU6zN9NZUNcX6CsgHdATK'), '410315391ea4ae6c3d91f4c555e7317417019ef4cd');
  assert.throws(() => addressToHex('not-an-address'));
});
