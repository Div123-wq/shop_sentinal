import assert from 'node:assert/strict'
import test from 'node:test'
import { prioritizePageLinks } from '../src/page-links.ts'

test('keeps information links that appear after many product links', () => {
  const links = Array.from({ length: 150 }, (_, index) => ({
    url: `https://store.example/products/${index}`,
    text: `Product ${index}`,
  }))
  links.push({ url: 'https://store.example/pages/return-policy', text: 'Returns and refunds' })

  const captured = prioritizePageLinks(links, 100)

  assert.equal(captured.length, 100)
  assert.equal(captured[0].text, 'Returns and refunds')
})

test('prioritizes relevant link URLs even when the link has no visible text', () => {
  const links = [
    { url: 'https://store.example/products/new', text: '' },
    { url: 'https://store.example/pages/privacy-policy', text: '' },
  ]

  assert.equal(prioritizePageLinks(links)[0].url, 'https://store.example/pages/privacy-policy')
})
