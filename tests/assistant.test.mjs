import assert from 'node:assert/strict'
import test from 'node:test'
import { retryGeminiOnServiceUnavailable, sanitizeAssistantRequest } from '../src/assistant.ts'

const validPayload = {
  context: {
    url: 'https://shop.example/item',
    title: 'Product page',
    score: 35,
    level: 'Low observed risk',
    issues: [{ title: 'Delivery complaints', severity: 'Medium', description: 'Customers report late delivery.', evidence: 'Arrived two weeks late.', location: 'Customer review 2' }],
    reviews: [{ text: 'The item arrived damaged.', location: 'Review 1' }],
    reviewCount: 1,
  },
  messages: [{ role: 'user', text: 'Summarize the complaints.' }],
}

test('accepts a bounded scan context and user question', () => {
  assert.deepEqual(sanitizeAssistantRequest(validPayload), validPayload)
})

test('rejects unsafe URLs and conversations that do not end with a user message', () => {
  assert.equal(sanitizeAssistantRequest({
    ...validPayload,
    context: { ...validPayload.context, url: 'file:///private/data' },
  }), undefined)
  assert.equal(sanitizeAssistantRequest({
    ...validPayload,
    messages: [{ role: 'assistant', text: 'Answer' }],
  }), undefined)
})

test('removes URL query strings and fragments before upstream sharing', () => {
  const request = sanitizeAssistantRequest({
    ...validPayload,
    context: { ...validPayload.context, url: 'https://shop.example/item?session=private#reviews' },
  })
  assert.equal(request.context.url, 'https://shop.example/item')
})

test('bounds messages, issue evidence, and review excerpts before sending them upstream', () => {
  const request = sanitizeAssistantRequest({
    ...validPayload,
    messages: [{ role: 'user', text: 'q'.repeat(2000) }],
    context: {
      ...validPayload.context,
      issues: Array.from({ length: 25 }, () => ({
        title: 't'.repeat(200),
        severity: 'Medium',
        description: 'd'.repeat(500),
        evidence: 'e'.repeat(500),
      })),
      reviews: Array.from({ length: 15 }, () => ({ text: 'r'.repeat(600), location: 'l'.repeat(150) })),
    },
  })
  assert.ok(request)
  assert.equal(request.messages[0].text.length, 1200)
  assert.equal(request.context.issues.length, 20)
  assert.equal(request.context.issues[0].title.length, 120)
  assert.equal(request.context.issues[0].evidence.length, 400)
  assert.equal(request.context.reviews.length, 12)
  assert.equal(request.context.reviews[0].text.length, 500)
  assert.equal(request.context.reviews[0].location.length, 120)
})

test('retries Gemini once on HTTP 503 but does not retry other errors', async () => {
  let attempts = 0
  const recovered = await retryGeminiOnServiceUnavailable(async () => {
    attempts += 1
    return new Response('', { status: attempts === 1 ? 503 : 200 })
  })

  assert.equal(recovered.status, 200)
  assert.equal(attempts, 2)

  attempts = 0
  const rateLimited = await retryGeminiOnServiceUnavailable(async () => {
    attempts += 1
    return new Response('', { status: 429 })
  })
  assert.equal(rateLimited.status, 429)
  assert.equal(attempts, 1)
})
