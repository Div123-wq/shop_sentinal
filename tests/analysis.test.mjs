import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzePage } from '../src/analysis.ts'
import { collectReviewTexts } from '../src/page-observations.ts'

const settings = {
  notifications: true,
  autoScan: false,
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
  assert.equal(result.reviewAssessment.capturedCount, 0)
  assert.deepEqual(result.categories, {
    Domain: 0,
    Security: 0,
    Legitimacy: 0,
    Review: 0,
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
  assert.equal(result.issues[0].location, 'Page URL: http://shop.example/')
})

test('does not report urgency claims that cannot be verified from the page', () => {
  const result = analyzePage(page({
    text: 'Only 3 left in stock. Limited time offer.',
  }), settings)

  assert.equal(result.issues.length, 0)
})

test('reports counterfeit-like product wording as a located issue', () => {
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
  const issue = result.issues.find((item) => item.category === 'Legitimacy')
  assert.equal(issue.title, 'Product listing uses counterfeit-like wording')
  assert.equal(issue.location, 'Product listing: First copy designer watch')
  assert.equal(issue.sourceUrl, 'https://shop.example/products/watch')
  assert.equal(result.categories.Legitimacy, 10)
})

test('finds product wording beyond the first 100 listings', () => {
  const products = Array.from({ length: 124 }, (_, index) => ({
    name: `Product ${index + 1}`,
    url: `https://shop.example/products/${index + 1}`,
    text: `Product ${index + 1}`,
  }))
  products.push({
    name: 'Replica brand-name watch',
    url: 'https://shop.example/products/replica-watch',
    text: 'Replica brand-name watch',
  })

  const result = analyzePage(page({ products }), settings)

  assert.equal(result.productAssessment.warningCount, 1)
  assert.equal(result.issues.some((issue) => issue.sourceUrl === 'https://shop.example/products/replica-watch'), true)
})

test('classifies displayed product ratings and reports low-rated listings with evidence', () => {
  const result = analyzePage(page({
    products: [
      { name: 'Highly rated groceries', url: 'https://shop.example/products/good', text: '4.7 out of 5', rating: 4.7, ratingScale: 5, ratingCount: 128 },
      { name: 'Mixed rating item', url: 'https://shop.example/products/mixed', text: '4 out of 5', rating: 8, ratingScale: 10, ratingCount: 21 },
      { name: 'Low rating item', url: 'https://shop.example/products/low', text: '2.8 out of 5', rating: 2.8, ratingScale: 5, ratingCount: 16 },
      { name: 'No rating shown', url: 'https://shop.example/products/unrated', text: 'No rating available' },
    ],
  }), settings)

  assert.equal(result.productAssessment.ratedCount, 3)
  assert.equal(result.productAssessment.averageRating, 3.8)
  assert.equal(result.productAssessment.goodRatingCount, 1)
  assert.equal(result.productAssessment.mixedRatingCount, 1)
  assert.equal(result.productAssessment.lowRatingCount, 1)
  assert.equal(result.productAssessment.products.find((product) => product.name === 'No rating shown').ratingStatus, undefined)
  const issue = result.issues.find((item) => item.title === 'Low product rating')
  assert.equal(issue.location, 'Product listing: Low rating item')
  assert.equal(issue.sourceUrl, 'https://shop.example/products/low')
  assert.match(issue.description, /2\.8\/5 from 16 ratings\/reviews/)
  assert.match(issue.evidence, /2\.8\/5 rating from 16 ratings\/reviews/)
})

test('reports recurring problems mentioned in visible customer reviews', () => {
  const result = analyzePage(page({
    reviewTexts: [
      { text: 'My order arrived a week late and customer support ignored me.', location: 'Customer reviews · review 1' },
      { text: 'The delivery was delayed and the package arrived late.', location: 'Customer reviews · review 2' },
      { text: 'Shipping was late; I am still waiting for a refund.', location: 'Customer reviews · review 3' },
    ],
  }), settings)

  const deliveryIssue = result.issues.find((issue) => issue.title === 'Customer reviews report delivery problems')
  const refundIssue = result.issues.find((issue) => issue.title === 'Customer reviews report refund or return problems')
  assert.equal(deliveryIssue.severity, 'Medium')
  assert.match(deliveryIssue.description, /3 visible customer reviews/)
  assert.match(deliveryIssue.evidence, /arrived a week late/)
  assert.equal(deliveryIssue.location, 'Customer reviews · review 1; Customer reviews · review 2; Customer reviews · review 3')
  assert.equal(refundIssue.severity, 'Low')
  assert.equal(result.categories.Review, 55)
})

test('finds common complaints in real customer review wording', () => {
  const result = analyzePage(page({
    reviewTexts: [
      { text: 'I waited three weeks and my order never arrived.', location: 'Reviews · review 1' },
      { text: 'The blender stopped working after one use and fell apart.', location: 'Reviews · review 2' },
      { text: 'They refused to refund me after I returned the item.', location: 'Reviews · review 3' },
      { text: 'I contacted customer care repeatedly and nobody replied.', location: 'Reviews · review 4' },
    ],
  }), settings)

  assert.equal(result.reviewAssessment.capturedCount, 4)
  assert.equal(result.reviewAssessment.complaints.length, 4)
  assert.equal(result.issues.filter((issue) => issue.category === 'Review').length, 4)
  assert.match(result.issues.find((issue) => issue.title === 'Customer reviews report delivery problems').evidence, /order never arrived/)
  assert.match(result.issues.find((issue) => issue.title === 'Customer reviews report product quality problems').evidence, /stopped working/)
  assert.match(result.issues.find((issue) => issue.title === 'Customer reviews report refund or return problems').evidence, /refused to refund/)
  assert.match(result.issues.find((issue) => issue.title === 'Customer reviews report support problems').evidence, /customer care/)
})

test('does not turn explicitly denied review complaints into findings', () => {
  const result = analyzePage(page({
    reviewTexts: [
      { text: 'My package was not late and the product was not damaged.', location: 'Customer reviews · review 1' },
    ],
  }), settings)

  assert.equal(result.issues.some((issue) => issue.category === 'Review'), false)
})

test('does not report a complaint that the review explicitly denies', () => {
  const result = analyzePage(page({
    reviewTexts: [
      { text: 'The product is not bad quality, and customer support was never ignored.', location: 'Reviews · review 1' },
    ],
  }), settings)

  assert.equal(result.issues.some((issue) => issue.category === 'Review'), false)
})

test('captures review text in generic list items under a reviews heading', () => {
  const heading = {
    tagName: 'H2',
    innerText: 'Customer reviews (50)',
    textContent: 'Customer reviews (50)',
    className: '',
    parentElement: null,
    getAttribute: () => null,
    closest: () => null,
    contains: (element) => element === heading,
    querySelectorAll: () => [],
    querySelector: () => null,
  }
  const listItem = {
    tagName: 'LI',
    innerText: 'The item arrived broken and customer care never replied.',
    textContent: 'The item arrived broken and customer care never replied.',
    className: '',
    parentElement: null,
    getAttribute: () => null,
    closest: () => null,
    contains: (element) => element === listItem,
    querySelectorAll: () => [],
    querySelector: () => null,
  }
  const section = {
    tagName: 'SECTION',
    innerText: `${heading.innerText} ${listItem.innerText}`,
    textContent: `${heading.textContent} ${listItem.textContent}`,
    className: '',
    parentElement: null,
    getAttribute: () => null,
    closest: () => null,
    contains: (element) => element === section || element === heading || element === listItem,
    querySelectorAll: (selector) => selector.startsWith('h1,h2') ? [heading] : [],
    querySelector: () => null,
  }
  heading.parentElement = section
  listItem.parentElement = section
  const document = {
    querySelectorAll: (selector) => selector.startsWith('[itemtype*="Review"]') ? [listItem] : [],
  }

  const observations = collectReviewTexts(document)
  assert.equal(observations.length, 1)
  assert.equal(observations[0].text, listItem.innerText)
  assert.match(observations[0].location, /Customer reviews \(50\)/)
  const result = analyzePage(page({ reviewTexts: observations }), settings)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report support problems'), true)
})

test('extracts review excerpts from page text when the review markup has no identifying tags', () => {
  const documentText = 'Product details Customer reviews (50) The item arrived broken and customer care never replied. Verified purchase'
  const document = {
    body: { innerText: documentText, textContent: documentText },
    querySelectorAll: () => [],
  }

  const observations = collectReviewTexts(document)
  assert.equal(observations.length, 1)
  assert.match(observations[0].text, /arrived broken/)
  const result = analyzePage(page({ reviewTexts: observations }), settings)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report support problems'), true)
})

test('does not count a product rating summary as a customer review', () => {
  const documentText = 'Product rating 4.8 out of 5 from 500 ratings'
  const document = {
    body: { innerText: documentText, textContent: documentText },
    querySelectorAll: () => [],
  }

  assert.deepEqual(collectReviewTexts(document), [])
})

test('captures visible review excerpts linked from product review cards', () => {
  const reviewLink = {
    innerText: 'The item arrived broken and customer support ignored me.',
    textContent: 'The item arrived broken and customer support ignored me.',
    getAttribute: (name) => name === 'href'
      ? '/jodaa-women-printed-anarkali-kurta/product-reviews/itm03710c63a7ee2?pid=KTAHQXDFKZQYHXF5&marketplace=FLIPKART'
      : null,
    closest: () => null,
  }
  const categoryLink = {
    ...reviewLink,
    innerText: 'Fabric Quality',
    textContent: 'Fabric Quality',
    getAttribute: (name) => name === 'href'
      ? '/jodaa-women-printed-anarkali-kurta/product-reviews/itm03710c63a7ee2?pid=KTAHQXDFKZQYHXF5&aid=quality&cat=Women'
      : null,
  }
  const document = {
    URL: 'https://shop.example/products/item',
    body: { innerText: 'Ratings and reviews', textContent: 'Ratings and reviews' },
    querySelectorAll: (selector) => selector === 'a[href]'
      ? [categoryLink, reviewLink]
      : [],
  }

  const observations = collectReviewTexts(document)
  assert.equal(observations.length, 1)
  assert.equal(observations[0].text, reviewLink.innerText)
  const result = analyzePage(page({ reviewTexts: observations }), settings)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report support problems'), true)
})

test('captures review links across common store URL patterns without reading navigation or external links', () => {
  const makeLink = (href, innerText) => ({
    innerText,
    textContent: innerText,
    getAttribute: (name) => name === 'href' ? href : null,
    closest: () => null,
  })
  const reviewLinks = [
    makeLink('/ratings-reviews-details-page?pid=123', '3.9 | 28.9K+'),
    makeLink('/product/123/reviews/review-1', 'The product arrived damaged and was a different size.'),
    makeLink('/customer-reviews/123?reviewId=2', 'Great item'),
    makeLink('/product/123/reviews', 'See all 20 reviews'),
    makeLink('/review-image?photo=1', 'Customer photo'),
    makeLink('https://reviews.example/product/123', 'This product is broken.'),
  ]
  const document = {
    URL: 'https://shop.example/product/123',
    body: { innerText: 'Product details', textContent: 'Product details' },
    querySelectorAll: (selector) => selector === 'a[href]' ? reviewLinks : [],
  }

  const observations = collectReviewTexts(document)
  assert.deepEqual(observations.map((review) => review.text), [
    'The product arrived damaged and was a different size.',
    'Great item',
  ])
  const result = analyzePage(page({ reviewTexts: observations }), settings)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
})

test('captures review text marked with common data-review attributes', () => {
  const reviewCard = {
    tagName: 'DIV',
    innerText: 'The grocery item arrived spoiled and customer support did not respond.',
    textContent: 'The grocery item arrived spoiled and customer support did not respond.',
    className: '',
    id: '',
    getAttribute: (name) => name === 'data-review-body' ? 'true' : null,
    hasAttribute: (name) => name === 'data-review-body',
    closest: () => null,
    querySelectorAll: () => [],
    querySelector: () => null,
  }
  const document = {
    URL: 'https://groceries.example/products/123',
    body: { innerText: 'Product reviews', textContent: 'Product reviews' },
    querySelectorAll: (selector) => selector === 'a[href]' || selector === 'script[type="application/ld+json"]'
      ? []
      : [reviewCard],
  }

  const observations = collectReviewTexts(document)
  assert.equal(observations.length, 1)
  assert.match(observations[0].text, /arrived spoiled/)
  const result = analyzePage(page({ reviewTexts: observations }), settings)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report support problems'), true)
})

test('reports grocery spoilage in reviews but respects explicit denials', () => {
  const spoiled = analyzePage(page({
    reviewTexts: [
      { text: 'The fruit arrived spoiled and customer support did not respond.', location: 'Customer review · grocery listing' },
    ],
  }), settings)
  const denied = analyzePage(page({
    reviewTexts: [
      { text: 'The fruit was not spoiled and the milk was not expired.', location: 'Customer review · grocery listing' },
    ],
  }), settings)

  assert.equal(spoiled.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
  assert.equal(spoiled.issues.some((issue) => issue.title === 'Customer reviews report support problems'), true)
  assert.equal(denied.issues.some((issue) => issue.category === 'Review'), false)
})

test('links to a same-site written reviews page, not an external page or review photo gallery', () => {
  const result = analyzePage(page({
    links: [
      'https://shop.example/review-image-grid?pid=abc',
      'https://reviews.example/product/abc',
      '/product-reviews/item?pid=abc&aid=quality&cat=clothing',
      '/ratings-reviews-details-page?pid=abc',
    ],
  }), settings)

  assert.equal(result.reviewAssessment.reviewUrl, 'https://shop.example/ratings-reviews-details-page?pid=abc')
})

test('links to an in-page reviews section when the store uses a review fragment', () => {
  const result = analyzePage(page({ links: ['https://shop.example/item#customer-reviews'] }), settings)

  assert.equal(result.reviewAssessment.reviewUrl, 'https://shop.example/item#customer-reviews')
})

test('finds complaint evidence in long review sections nested below the page heading', () => {
  const headingText = 'Ratings & Reviews (500)'
  const reviewText = `${'General customer feedback without product issues. '.repeat(300)}The item arrived broken and customer support ignored me.`
  const heading = {
    tagName: 'H2',
    innerText: headingText,
    textContent: headingText,
    className: '',
    parentElement: null,
    getAttribute: () => null,
    closest: () => null,
    querySelectorAll: () => [],
    querySelector: () => null,
  }
  const containers = Array.from({ length: 7 }, (_, index) => ({
    tagName: 'DIV',
    innerText: index === 6 ? `${headingText} ${reviewText}` : `Nested container ${index}`,
    textContent: index === 6 ? `${headingText} ${reviewText}` : `Nested container ${index}`,
    className: '',
    parentElement: null,
    getAttribute: () => null,
    closest: () => null,
    querySelectorAll: (selector) => selector.startsWith('h1,h2') ? [heading] : [],
    querySelector: () => null,
  }))
  heading.parentElement = containers[0]
  containers.forEach((container, index) => {
    container.parentElement = containers[index + 1] ?? null
  })
  const document = {
    body: { innerText: 'Product details and specifications', textContent: 'Product details and specifications' },
    querySelectorAll: (selector) => selector.startsWith('h1,h2') ? [heading] : [],
  }

  const observations = collectReviewTexts(document)
  assert.ok(observations.some((review) => /arrived broken/.test(review.text)))
  const result = analyzePage(page({ reviewTexts: observations }), settings)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report product quality problems'), true)
  assert.equal(result.issues.some((issue) => issue.title === 'Customer reviews report support problems'), true)
})

test('respects disabled security checks', () => {
  const result = analyzePage(page({
    url: 'http://shop.example/',
    forms: [{ action: 'http://shop.example/login', passwordFields: 1 }],
  }), {
    ...settings,
    security: false,
  })

  assert.equal(result.score, 0)
  assert.equal(result.issues.length, 0)
})
