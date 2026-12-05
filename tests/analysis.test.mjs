import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzePage } from '../src/analysis.ts'

const settings = {
  notifications: true,
  autoScan: false,
  smartScan: true,
  darkPatterns: true,
  security: true,
  policies: true,
  legitimacy: true,
  reviews: true,
  riskThreshold: 60,
  theme: 'light',
}

function page(overrides = {}) {
  return {
    url: 'https://shop.example/',
    title: 'Online shop',
    text: 'Product details and shopping information.',
    headings: ['Products'],
    buttons: ['Add to cart'],
    links: [],
    linkTexts: [],
    forms: [],
    scripts: [],
    iframes: 0,
    insecureResources: [],
    structured: true,
    ...overrides,
  }
}

test('adds weak missing-information findings without calling the page safe', () => {
  const result = analyzePage(page(), settings)

  assert.equal(result.score, 30)
  assert.equal(result.level, 'Moderate Risk')
  assert.deepEqual(result.categories, {
    Domain: 0,
    Security: 0,
    Legitimacy: 10,
    'Dark Pattern': 0,
    Policy: 10,
    Review: 10,
  })
  assert.ok(result.issues.every((issue) => issue.evidence))
})

test('combines multiple findings and caps the score at 100', () => {
  const result = analyzePage(page({
    url: 'http://192.0.2.4/login',
    text: 'Only 2 left!',
    forms: [{ action: 'http://192.0.2.4/login', passwordFields: 1 }],
  }), settings)

  assert.equal(result.score, 100)
  assert.equal(result.level, 'High Risk')
  assert.equal(result.categories.Security, 100)
  assert.equal(result.categories.Domain, 35)
})

test('does not report missing information when it is visible in the snapshot', () => {
  const result = analyzePage(page({
    text: 'Contact us for support. See our privacy policy, returns, and customer reviews.',
    links: ['https://shop.example/privacy', 'https://shop.example/returns'],
    linkTexts: ['Privacy policy', 'Returns', 'Customer reviews'],
  }), settings)

  assert.equal(result.score, 0)
  assert.equal(result.issues.length, 0)
})

test('respects disabled analysis settings', () => {
  const result = analyzePage(page({
    text: 'Limited time only!',
  }), {
    ...settings,
    security: false,
    darkPatterns: false,
    legitimacy: false,
    policies: false,
    reviews: false,
  })

  assert.equal(result.score, 0)
  assert.equal(result.issues.length, 0)
})
