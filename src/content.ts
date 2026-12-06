(() => {
const contentWindow = window as Window & { __shopSentinelContentVersion?: number }
if (contentWindow.__shopSentinelContentVersion === 4) return
contentWindow.__shopSentinelContentVersion = 4

const informationLinkPattern = /\b(?:contact|support|help|about|privacy|terms|refund|returns?|shipping|delivery|cancellations?|cancel|policy|reviews?|ratings?|customer\s+service|faq)\b/i

function prioritizeLinks<T extends { url: string; text: string }>(links: T[], limit = 300): T[] {
  const relevant: T[] = []
  const remaining: T[] = []
  for (const link of links) {
    if (informationLinkPattern.test(`${link.text} ${link.url}`)) relevant.push(link)
    else remaining.push(link)
  }
  return [...relevant, ...remaining].slice(0, limit)
}

function collectReviewTexts(source: Document, pageUrl = source.URL): Array<{ text: string; location: string }> {
  const observations: Array<{ text: string; location: string }> = []
  const selector = '[itemtype*="Review"],[itemprop*="review" i],[class*="review" i],[id*="review" i],[aria-label*="review" i],[aria-label*="rating" i],[data-testid*="review" i],[data-test*="review" i],[data-qa*="review" i],[data-cy*="review" i],[data-automation*="review" i],[data-hook*="review" i],[data-review-id],[data-review],[data-review-text],[data-review-body],[data-customer-review],[data-customer-review-text],[class*="comment" i],[id*="comment" i],[data-testid*="comment" i],article,li,p,[role="article"],[role="listitem"],blockquote'
  const seenTexts = new Set<string>()
  const acceptedElements: HTMLElement[] = []
  const addObservation = (textValue: string, location: string, minLength = 10) => {
    const text = textValue.replace(/\s+/g, ' ').trim()
    const key = text.toLocaleLowerCase()
    if (observations.length >= 200 || text.length < minLength || seenTexts.has(key)) return
    seenTexts.add(key)
    observations.push({ text: text.slice(0, 2500), location })
  }
  const hasReviewHeading = (element: HTMLElement): { found: boolean; heading?: string; section?: HTMLElement } => {
    let current: HTMLElement | null = element
    for (let depth = 0; current && depth < 12; depth += 1, current = current.parentElement) {
      const headings = current.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,[role="heading"],[class*="heading" i],[class*="title" i]')
      for (const heading of headings) {
        const headingText = (heading.innerText || heading.textContent || '').replace(/\s+/g, ' ').trim()
        if (headingText.length <= 120 && /\b(?:reviews?|ratings?)\b/i.test(headingText)) return { found: true, heading: headingText, section: current }
      }
    }
    return { found: false }
  }

  for (const element of source.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest('[hidden],[aria-hidden="true"]')) continue
    if (acceptedElements.some((accepted) => accepted.contains(element))) continue
    const text = (element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim()
    if (text.length < 10 || text.length > 10000) continue
    const rawMarker = [
      element.tagName,
      element.getAttribute('itemtype'),
      element.getAttribute('itemprop'),
      element.className,
      element.id,
      element.getAttribute('data-testid'),
      element.getAttribute('data-hook'),
      element.getAttribute('data-review-id'),
      element.getAttribute('data-review'),
      element.getAttribute('data-review-text'),
      element.getAttribute('data-review-body'),
      element.getAttribute('data-customer-review'),
      element.getAttribute('aria-label'),
    ].join(' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    const marker = rawMarker.replace(/[-_]+/g, ' ')
    const hasReviewAttribute = ['data-review-id', 'data-review', 'data-review-text', 'data-review-body', 'data-customer-review', 'data-customer-review-text']
      .some((attribute) => element.getAttribute(attribute) !== null)
    const reviewMarker = hasReviewAttribute || /\breviews?\b|\bcomments?\b|\bfeedback\b/i.test(marker)
    const reviewHeading = hasReviewHeading(element)
    if (!reviewMarker && !reviewHeading.found) continue
    if (/\breviews\b|\breview\s+(?:list|section|container|wrapper|panel|content)\b|\bcomments?\s+(?:list|section|container|wrapper)\b/i.test(marker)) continue
    if (!reviewMarker && element.querySelector('[itemtype*="Review"],[itemprop*="review" i],[class*="review" i],[id*="review" i],[data-testid*="review" i],[data-hook*="review" i],[data-review-id],article,li,[role="article"],[role="listitem"]')) continue

    const identifier = element.id || element.getAttribute('data-review-id') || element.getAttribute('data-testid')
    addObservation(text, `${reviewHeading.heading ? `Reviews under "${reviewHeading.heading}"` : 'Customer reviews'}${identifier ? ` · ${identifier}` : ` · review ${observations.length + 1}`}`)
    acceptedElements.push(element)
  }

  let baseUrl: URL | undefined
  try {
    baseUrl = new URL(pageUrl)
  } catch {
    baseUrl = undefined
  }
  const reviewNavigationText = /^(?:(?:read|see|show|view|write|load|open)\s+)?(?:(?:all|more)\s+)?(?:\d[\d,.+k]*\s+)?(?:customer\s+)?(?:product\s+)?(?:reviews?|ratings?(?:\s*(?:&|and)\s*reviews?)?|feedback|comments?)(?:\s*[\d,.+k()]*)?$/i
  const ratingSummaryText = /^\d+(?:\.\d+)?(?:\s*(?:\/|out of)\s*\d+(?:\.\d+)?|\s*[|·]\s*\d[\d,.]*\s*[km]?\+?|\s*[★⭐])?$/i
  for (const link of source.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (observations.length >= 200) break
    if (!baseUrl) break
    if (link.closest('[hidden],[aria-hidden="true"]') || acceptedElements.some((accepted) => accepted.contains(link))) continue
    const href = link.getAttribute('href') ?? ''
    let candidate: URL
    try {
      candidate = new URL(href, baseUrl)
    } catch {
      continue
    }
    if (candidate.origin !== baseUrl.origin) continue
    if (!/(?:review|rating|feedback|comment)/i.test(`${candidate.pathname} ${candidate.search} ${candidate.hash}`)) continue
    if (/(?:review|feedback|comment).{0,30}(?:image|photo)|(?:image|photo).{0,30}(?:review|feedback|comment)/i.test(candidate.pathname)) continue
    if (['aid', 'cat', 'vert'].some((parameter) => candidate.searchParams.has(parameter))) continue
    const text = link.innerText || link.textContent || ''
    if (/^[\d\s.,/|·★☆⭐+-]+$/.test(text.trim()) || ratingSummaryText.test(text.trim()) || reviewNavigationText.test(text.trim())) continue
    addObservation(text, `Customer review excerpt · review ${observations.length + 1}`, 2)
  }

  if (observations.length === 0) {
    const headings = source.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,[role="heading"],[class*="heading" i],[class*="title" i]')
    for (const heading of headings) {
      const headingText = (heading.innerText || heading.textContent || '').replace(/\s+/g, ' ').trim()
      if (headingText.length > 120 || !/\b(?:reviews?|ratings?)\b/i.test(headingText)) continue
      let section = heading.parentElement
      for (let depth = 0; section && depth < 12; depth += 1, section = section.parentElement) {
        const sectionText = (section.innerText || section.textContent || '').replace(/\s+/g, ' ').trim()
        if (sectionText.length >= 30 && sectionText.length <= 100000) {
          for (let offset = 0, excerpt = 1; offset < Math.min(sectionText.length, 30000) && excerpt <= 15; offset += 2000, excerpt += 1) {
            addObservation(sectionText.slice(offset, offset + 2500), `Customer reviews section under "${headingText}" · excerpt ${excerpt}`)
          }
          break
        }
      }
      if (observations.length > 0) break
    }
  }

  if (observations.length === 0) {
    const bodyText = (source.body?.innerText || source.body?.textContent || '').replace(/\r/g, '')
    const reviewSectionLabels = /\b(?:customer\s+)?reviews?\b|\bratings?\s*(?:&|and)\s*reviews?\b|\bwhat\s+customers\s+(?:say|think)\b|\bcustomer\s+feedback\b/gi
    for (const match of bodyText.matchAll(reviewSectionLabels)) {
      const start = (match.index ?? 0) + match[0].length
      const sectionText = bodyText.slice(start, start + 30000).trim()
      if (sectionText.length < 30) continue
      for (let offset = 0, excerpt = 1; offset < sectionText.length && excerpt <= 15; offset += 2000, excerpt += 1) {
        addObservation(sectionText.slice(offset, offset + 2500), `Customer reviews section in page text · excerpt ${excerpt}`)
      }
      if (observations.length > 0) break
    }
  }

  const visitStructuredReviews = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visitStructuredReviews)
      return
    }
    if (!value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const typeValue = record['@type']
    const types = typeof typeValue === 'string' ? [typeValue] : Array.isArray(typeValue) ? typeValue.filter((type): type is string => typeof type === 'string') : []
    const isReview = types.some((type) => type.slice(Math.max(type.lastIndexOf('/'), type.lastIndexOf('#')) + 1).toLowerCase() === 'review')
    if (isReview && typeof record.reviewBody === 'string') {
      addObservation(record.reviewBody, `Structured customer review · review ${observations.length + 1}`)
    }
    Object.values(record).forEach(visitStructuredReviews)
  }
  for (const script of source.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visitStructuredReviews(JSON.parse(script.textContent ?? ''))
    } catch {
      continue
    }
  }

  return observations
}

function collectPage(reviewTexts = collectReviewTexts(document, location.href)): { reviewTexts: Array<{ text: string; location: string }>; [key: string]: unknown } {
  const text = document.body?.innerText ?? ''
  const productCapture = collectProducts(document, location.href)
  const forms = Array.from(document.forms).map((form) => ({
    action: form.action || location.href,
    passwordFields: form.querySelectorAll('input[type="password"]').length,
  }))
  const links = prioritizeLinks(Array.from(document.querySelectorAll('a')).map((anchor) => ({
    url: anchor.href,
    text: anchor.textContent?.trim() || anchor.getAttribute('aria-label')?.trim() || '',
  })).filter((link) => Boolean(link.url)))
  const insecureResources = location.protocol === 'https:'
    ? Array.from(document.querySelectorAll<HTMLScriptElement | HTMLImageElement | HTMLIFrameElement | HTMLLinkElement | HTMLSourceElement | HTMLMediaElement>(
      'script[src],img[src],iframe[src],link[href],source[src],video[src],audio[src]',
    )).map((element) => element instanceof HTMLLinkElement ? element.href : element.src)
      .filter((resourceUrl) => resourceUrl.startsWith('http://'))
      .slice(0, 20)
    : []

  return {
    url: location.href,
    title: document.title,
    text: text.slice(0, 12000),
    reviewTexts,
    headings: Array.from(document.querySelectorAll('h1,h2,h3')).map((el) => el.textContent?.trim() ?? '').filter(Boolean).slice(0, 40),
    buttons: Array.from(document.querySelectorAll('button,a')).map((el) => el.textContent?.trim() ?? '').filter(Boolean).slice(0, 80),
    links: links.map((link) => link.url),
    linkTexts: links.map((link) => link.text).filter(Boolean),
    forms,
    scripts: Array.from(document.scripts).map((script) => script.src).filter(Boolean).slice(0, 100),
    iframes: document.querySelectorAll('iframe').length,
    insecureResources,
    products: productCapture.products,
    productsTruncated: productCapture.truncated,
    structured: true,
  }
}

function collectProducts(source: Document, pageUrl: string): { products: Array<{ name: string; url: string; text: string; rating?: number; ratingScale?: number; ratingCount?: number }>; truncated: boolean } {
  const products = new Map<string, { name: string; url: string; text: string; rating?: number; ratingScale?: number; ratingCount?: number }>()
  let truncated = false
  let productBaseUrl = pageUrl
  const declaredBase = source.querySelector('base[href]')?.getAttribute('href')
  if (declaredBase) {
    try {
      productBaseUrl = new URL(declaredBase, pageUrl).href
    } catch {
      productBaseUrl = pageUrl
    }
  }
  const parseRating = (value: unknown, scaleValue?: unknown, countValue?: unknown): { rating: number; ratingScale: number; ratingCount?: number } | undefined => {
    const rating = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/,/g, '').trim()) : Number.NaN
    const ratingScale = typeof scaleValue === 'number' ? scaleValue : typeof scaleValue === 'string' ? Number(scaleValue.trim()) : 5
    const countText = typeof countValue === 'string' ? countValue : ''
    const countMatch = countText.match(/(\d[\d,]*(?:\.\d+)?)\s*([km])?/i)
    const ratingCount = typeof countValue === 'number'
      ? countValue
      : countMatch
        ? Math.round(Number(countMatch[1].replace(/,/g, '')) * (countMatch[2]?.toLowerCase() === 'k' ? 1000 : countMatch[2]?.toLowerCase() === 'm' ? 1000000 : 1))
        : undefined
    if (!Number.isFinite(rating) || !Number.isFinite(ratingScale) || ratingScale <= 0 || rating < 0 || rating > ratingScale) return undefined
    return {
      rating,
      ratingScale,
      ...(ratingCount !== undefined && Number.isFinite(ratingCount) && ratingCount >= 0 ? { ratingCount } : {}),
    }
  }
  const readRating = (root: Element): { rating: number; ratingScale: number; ratingCount?: number } | undefined => {
    const ratingElement = root.querySelector<HTMLElement>('[itemprop="ratingValue"],[data-rating],[aria-label*="out of 5" i],[aria-label*="star" i],[class*="rating" i]')
    if (!ratingElement) return undefined
    const rawValue = ratingElement.getAttribute('content')
      || ratingElement.getAttribute('data-rating')
      || ratingElement.getAttribute('aria-label')
      || ratingElement.getAttribute('title')
      || ratingElement.innerText
      || ratingElement.textContent
      || ''
    const ratingMatch = rawValue.match(/\d+(?:\.\d+)?/)
    if (!ratingMatch) return undefined
    const scaleMatch = rawValue.match(/(?:\/|out of)\s*(\d+(?:\.\d+)?)/i)
    const bestRating = root.querySelector<HTMLElement>('[itemprop="bestRating"]')
    const explicitScale = bestRating?.getAttribute('content') || bestRating?.textContent
    const countElement = root.querySelector<HTMLElement>('[itemprop="reviewCount"],[itemprop="ratingCount"],[data-review-count]')
    const countValue = countElement?.getAttribute('content')
      || countElement?.getAttribute('data-review-count')
      || countElement?.textContent
      || (root.textContent || '').match(/\b\d[\d,]*\s+(?:reviews?|ratings)\b/i)?.[0].match(/\d[\d,]*/)?.[0]
    return parseRating(ratingMatch[0], scaleMatch?.[1] || explicitScale || 5, countValue)
  }
  const addProduct = (nameValue: string, urlValue: string, textValue: string, rating?: { rating: number; ratingScale: number; ratingCount?: number }) => {
    const name = nameValue.trim().replace(/\s+/g, ' ').slice(0, 200)
    if (!name) return
    let url = pageUrl
    try {
      const parsed = new URL(urlValue || pageUrl, productBaseUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
      url = parsed.href
    } catch {
      return
    }
    let key = name.toLowerCase()
    if (url !== pageUrl) {
      const canonical = new URL(url)
      canonical.hash = ''
      canonical.search = ''
      key = canonical.href
    }
    const existing = products.get(key)
    if (existing) {
      if (rating) products.set(key, { ...existing, ...rating })
      return
    }
    if (products.size >= 500) {
      truncated = true
      return
    }
    products.set(key, { name, url, text: textValue.trim().replace(/\s+/g, ' ').slice(0, 600), ...rating })
  }

  const visitStructuredData = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visitStructuredData)
      return
    }
    if (!value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const typeValue = record['@type']
    const types = typeof typeValue === 'string' ? [typeValue] : Array.isArray(typeValue) ? typeValue.filter((type): type is string => typeof type === 'string') : []
    if (types.some((type) => type.slice(Math.max(type.lastIndexOf('/'), type.lastIndexOf('#')) + 1).toLowerCase() === 'product') && typeof record.name === 'string') {
      const offer = Array.isArray(record.offers) ? record.offers[0] : record.offers
      const offerUrl = offer && typeof offer === 'object' && 'url' in offer && typeof offer.url === 'string' ? offer.url : ''
      const productUrl = typeof record.url === 'string' ? record.url : offerUrl
      const description = typeof record.description === 'string' ? record.description : ''
      const aggregateRating = record.aggregateRating && typeof record.aggregateRating === 'object' && !Array.isArray(record.aggregateRating)
        ? record.aggregateRating as Record<string, unknown>
        : undefined
      const rating = aggregateRating ? parseRating(
        aggregateRating.ratingValue,
        aggregateRating.bestRating,
        aggregateRating.reviewCount ?? aggregateRating.ratingCount,
      ) : undefined
      addProduct(record.name, productUrl, `${record.name} ${description}`, rating)
    }
    Object.values(record).forEach(visitStructuredData)
  }

  for (const script of source.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visitStructuredData(JSON.parse(script.textContent ?? ''))
    } catch {
      continue
    }
  }

  for (const element of source.querySelectorAll<HTMLElement>('[itemtype]')) {
    const itemTypes = (element.getAttribute('itemtype') ?? '').split(/\s+/)
    if (!itemTypes.some((type) => type.slice(Math.max(type.lastIndexOf('/'), type.lastIndexOf('#')) + 1).toLowerCase() === 'product')) continue
    const nameElement = element.querySelector<HTMLElement>('[itemprop="name"]')
    const urlElement = element.querySelector<HTMLElement>('[itemprop="url"]')
    const descriptionElement = element.querySelector<HTMLElement>('[itemprop="description"]')
    const name = nameElement?.getAttribute('content') || nameElement?.textContent?.trim() || ''
    const productUrl = urlElement?.getAttribute('href') || urlElement?.getAttribute('content') || ''
    const description = descriptionElement?.getAttribute('content') || descriptionElement?.textContent?.trim() || ''
    addProduct(name, productUrl, `${name} ${description} ${(element.innerText || element.textContent || '').trim()}`, readRating(element))
  }

  const productPath = /\/(?:dp|gp\/product|product|products|product-item|product_item|sku|p|item|items|itm|catalogue|catalog|pl|goods|grocery|groceries)\/[^/?#]+|\/buy(?:[/?#]|$)/i
  const pricePattern = /(?:₹|Rs\.?|INR|[$£€])\s?[\d,]+|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:INR|USD|EUR|GBP)\b/i
  const productCardSelector = '[itemtype*="Product"],[data-product-id],[data-item-id],[data-testid*="product"],[data-testid*="item"],[class*="product-card"],[class*="productCard"],[class*="product-item"],[class*="item-card"]'
  for (const anchor of source.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    let productUrl: string
    try {
      productUrl = new URL(anchor.getAttribute('href') ?? '', productBaseUrl).href
    } catch {
      continue
    }
    const productPathMatch = productPath.test(new URL(productUrl).pathname)
    const productCard = anchor.closest<HTMLElement>(productCardSelector)
    if (!productPathMatch && !productCard) continue
    const anchorText = (anchor.innerText || anchor.textContent || '').replace(/\s+/g, ' ').trim()
    const imageText = Array.from(anchor.querySelectorAll('img')).map((image) => image.alt.trim()).filter(Boolean).join(' ')
    let cardText = ''
    let container = productCard ?? anchor.parentElement
    for (let depth = 0; container && depth < 6; depth += 1, container = container.parentElement) {
      const candidate = (container.innerText || container.textContent || '').replace(/\s+/g, ' ').trim()
      if (candidate.length > 900) break
      if (candidate.length >= 15 && (pricePattern.test(candidate) || productPathMatch || container.matches(productCardSelector))) {
        cardText = candidate
        break
      }
    }
    const usefulAnchorText = anchorText.length >= 5 && !/^(?:buy now|shop now|view product|view details|quick view|add to cart|shop all|view all|see all|browse all)$/i.test(anchorText)
    const name = usefulAnchorText ? anchorText : imageText || cardText.slice(0, 200)
    if (!name) continue
    addProduct(name, productUrl, cardText || name, readRating(productCard ?? anchor))
  }

  return { products: [...products.values()], truncated }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'COLLECT_PAGE' || message?.type === 'COLLECT_PAGE_CURRENT') {
    const snapshot = collectPage()
    const pageText = document.body?.innerText ?? ''
    const productPath = /\/(?:dp|product|products|item|items|p|sku|grocery|groceries)\//i.test(location.pathname)
    if (snapshot.reviewTexts.length === 0 && (productPath || /\breviews?\b|\bratings?\b/i.test(pageText))) {
      const deadline = Date.now() + 5000
      const retryForReviews = () => {
        const reviewTexts = collectReviewTexts(document, location.href)
        if (reviewTexts.length > 0 || Date.now() >= deadline) {
          sendResponse({ type: 'PAGE_SNAPSHOT', data: collectPage(reviewTexts) })
          return
        }
        window.setTimeout(retryForReviews, 500)
      }
      window.setTimeout(retryForReviews, 500)
    } else {
      sendResponse({ type: 'PAGE_SNAPSHOT', data: snapshot })
    }
  }
  return true
})

let lastUrl = location.href
const notifyPageChange = () => {
  if (location.href !== lastUrl) {
    lastUrl = location.href
    chrome.runtime.sendMessage({ type: 'PAGE_CHANGED', data: collectPage() }).catch(() => undefined)
  }
}

window.addEventListener('popstate', notifyPageChange)
new MutationObserver(() => notifyPageChange()).observe(document.documentElement, { subtree: true, childList: true })
})()
