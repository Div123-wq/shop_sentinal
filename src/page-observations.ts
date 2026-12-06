import type { ReviewTextSnapshot } from './types'

export function collectReviewTexts(source: Document, pageUrl = source.URL): ReviewTextSnapshot[] {
  const observations: ReviewTextSnapshot[] = []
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
    if (observations.length >= 200) break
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
