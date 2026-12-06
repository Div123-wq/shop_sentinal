import assert from 'node:assert/strict'
import test from 'node:test'
import { isPublicAddress } from '../src/network.ts'

test('allows public IPv4 addresses represented by the well-known NAT64 prefix', () => {
  assert.equal(isPublicAddress('64:ff9b::6257:aa4a', 6), true)
  assert.equal(isPublicAddress('64:ff9b:0:0:0:0:6257:aa4a', 6), true)
})

test('rejects private and reserved IPv4 addresses represented through NAT64', () => {
  assert.equal(isPublicAddress('64:ff9b::a00:1', 6), false)
  assert.equal(isPublicAddress('64:ff9b::7f00:1', 6), false)
  assert.equal(isPublicAddress('64:ff9b:1::6257:aa4a', 6), false)
})

test('continues to reject IPv4-mapped private addresses and accept public addresses', () => {
  assert.equal(isPublicAddress('::ffff:7f00:1', 6), false)
  assert.equal(isPublicAddress('::ffff:808:808', 6), true)
})
