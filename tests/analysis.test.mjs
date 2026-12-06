import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzePage } from '../src/analysis.ts'

const settings = {
  notifications: true,
  autoScan: false,
  smartScan: true,
  darkPatterns: true,
  security: true,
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

test('does not turn information missing from one page snapshot into findings', () => {
  const result = analyzePage(page(), settings)

  assert.equal(result.score, 0)
  assert.equal(result.level, 'No signals detected')
  assert.equal(result.issues.length, 0)
  assert.deepEqual(result.categories, {
    Domain: 0,
    Security: 0,
    'Dark Pattern': 0,
  })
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

test('reports concrete technical signals with page-specific evidence', () => {
  const result = analyzePage(page({
    url: 'http://shop.example/',
    text: 'Product details and shopping information.',
  }), settings)

  assert.equal(result.score, 70)
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].title, 'Page is not using HTTPS')
  assert.equal(result.issues[0].evidence, 'http: connection')
})

test('counts captured products and flags explicit counterfeit wording only', () => {
  const result = analyzePage(page({
    products: [
      { name: 'Canvas backpack', url: 'https://shop.example/products/bag', text: 'Canvas backpack ₹1,299' },
      { name: 'First copy designer watch', url: 'https://shop.example/products/watch', text: 'First copy designer watch ₹999' },
      { name: 'Duplicate card link', url: 'https://shop.example/products/bag', text: 'Canvas backpack ₹1,299' },
    ],
  }), settings)

  assert.equal(result.productAssessment.total, 2)
  assert.equal(result.productAssessment.warningCount, 1)
  assert.equal(result.productAssessment.products.find((product) => product.warningText)?.name, 'First copy designer watch')
  assert.equal(result.issues.length, 0)
})

test('respects disabled analysis settings', () => {
  const result = analyzePage(page({
    text: 'Limited time only!',
  }), {
    ...settings,
    security: false,
    darkPatterns: false,
  })

  assert.equal(result.score, 0)
  assert.equal(result.issues.length, 0)
})
