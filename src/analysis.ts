import type { Issue, PageSnapshot, ProductSnapshot, RiskLevel, ScanResult, ScanSettings } from './types'

export const ANALYSIS_VERSION = 20

const counterfeitWordingPattern = /\b(?:counterfeit|replica|(?:first|1st)[ -]?copy|knock[- ]?off|imitation|fake)\b/i

const reviewComplaintPatterns = [
  {
    title: 'Customer reviews report delivery problems',
    description: 'delivery delays, missing orders, or shipping problems',
    pattern: /\b(?:late|delayed|slow|missing|never arrived|not delivered|didn't arrive|did not arrive|never received|didn't receive|did not receive|took too long)\b.{0,70}\b(?:delivery|shipping|order|package|parcel)\b|\b(?:delivery|shipping|order|package|parcel)\b.{0,70}\b(?:late|delayed|slow|missing|never arrived|not delivered|didn't arrive|did not arrive|lost|problem|issue)\b/i,
  },
  {
    title: 'Customer reviews report product quality problems',
    description: 'damaged, spoiled, expired, defective, poor-quality, or misrepresented products',
    pattern: /\b(?:arrived damaged|damaged|broken|defective|faulty|unusable|poor|bad|low|terrible|awful)\s+(?:product\s+)?quality\b|\b(?:damaged|broken|defective|faulty|unusable|spoiled|expired|rotten|stale|moldy|mouldy|contaminated|infested|leaking|stopped working|fell apart|poorly made|not as described|not as shown|wrong (?:item|product|size|color|colour)|counterfeit|fake|replica)\b/i,
  },
  {
    title: 'Customer reviews report refund or return problems',
    description: 'refunds or returns that were refused, delayed, or not processed',
    pattern: /\b(?:refund|return|replacement|exchange)\b.{0,60}\b(?:denied|refused|pending|ignored|delayed|not received|no response|difficult|impossible|never processed)\b|\b(?:no refund|refund (?:not (?:issued|received|processed)|never (?:issued|received|processed))|still waiting (?:for|on) (?:a )?refund)\b|\b(?:refused|refuses|won't|will not|can't|cannot)\s+(?:to\s+)?refund\b|\b(?:still waiting|never received|didn't receive|have not received|haven't received)\b.{0,50}\b(?:refund|money back|replacement)\b/i,
  },
  {
    title: 'Customer reviews report support problems',
    description: 'unresponsive or unhelpful customer service or sellers',
    pattern: /\b(?:customer service|customer support|customer care|support team|seller|merchant)\b.{0,70}\b(?:ignored|unresponsive|rude|unhelpful|never responded|never replied|didn't respond|did not respond|didn't reply|did not reply|no response|no reply|no one (?:responded|replied)|nobody (?:responded|replied)|not responding)\b|\b(?:ignored|unresponsive|rude|unhelpful|never responded|never replied|didn't respond|did not respond|didn't reply|did not reply|no response|no reply|no one (?:responded|replied)|nobody (?:responded|replied)|not responding)\b.{0,70}\b(?:customer service|customer support|customer care|support team|seller|merchant|email|message)\b|\b(?:can't|cannot|unable to|no way to)\s+(?:reach|contact|get hold of)\b.{0,60}\b(?:support|seller|customer service|customer care)\b/i,
  },
]

function severityPoints(severity: Issue['severity']): number {
  return severity === 'High' ? 70 : severity === 'Medium' ? 35 : 10
}

function categoryScore(issues: Issue[], category: Issue['category']): number {
  return Math.min(100, issues
    .filter((issue) => issue.category === category)
    .reduce((total, issue) => total + severityPoints(issue.severity), 0))
}

function findEvidence(text: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(text)
  if (!match || match.index === undefined) return undefined
  const start = Math.max(0, match.index - 45)
  const end = Math.min(text.length, match.index + match[0].length + 45)
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`
}

function findReviewPageUrl(links: string[], origin: string): string | undefined {
  for (const link of links) {
    try {
      const candidate = new URL(link, origin)
      const target = `${candidate.pathname} ${candidate.search} ${candidate.hash}`
      if (candidate.origin !== origin || !/(?:review|rating|feedback|comment)/i.test(target) || /(?:image|photo)/i.test(target)) continue
      if (['aid', 'cat', 'vert'].some((parameter) => candidate.searchParams.has(parameter))) continue
      return candidate.href
    } catch {
      continue
    }
  }
  return undefined
}

function reviewMentionsProblem(text: string, pattern: RegExp): boolean {
  const match = pattern.exec(text)
  if (!match || match.index === undefined) return false
  const beforeMatch = text.slice(0, match.index)
  const negatedInMatch = /\b(?:not|isn't|wasn't|aren't|weren't|without|never|won't|will not|don't|doesn't|didn't|can't|cannot)\s+(?:(?:very|really|too|ever)\s+)?(?:late|delayed|slow|missing|damaged|broken|defective|faulty|spoiled|expired|rotten|stale|moldy|mouldy|contaminated|infested|leaking|poor|bad|low|wrong|ignored|unresponsive|rude|unhelpful)\b/i.test(match[0])
  const negatedBeforeMatch = /\b(?:not|isn't|wasn't|aren't|weren't|without|never|won't|will not|don't|doesn't|didn't|can't|cannot)\s+(?:\w+\s+){0,2}$/i.test(beforeMatch)
  return !negatedInMatch && !negatedBeforeMatch
}

export function analyzePage(page: PageSnapshot, settings?: ScanSettings): ScanResult {
  const issues: Issue[] = []
  const url = new URL(page.url)
  const domain = url.hostname.replace(/^www\./, '')
  const securityEnabled = settings?.security !== false

  if (securityEnabled && url.protocol !== 'https:') {
    issues.push({
      category: 'Security',
      title: 'Page is not using HTTPS',
      description: 'The current page URL uses an unencrypted HTTP connection.',
      severity: 'High',
      evidence: `${url.protocol} connection`,
      location: `Page URL: ${url.href}`,
    })
  }

  if (securityEnabled) {
    const insecureResources = page.insecureResources ?? []
    if (insecureResources.length > 0) {
      issues.push({
        category: 'Security',
        title: 'Insecure resources loaded',
        description: `${insecureResources.length} page resource${insecureResources.length === 1 ? ' uses' : 's use'} HTTP on this HTTPS page.`,
        severity: 'Medium',
        evidence: insecureResources.slice(0, 3).join(', '),
        location: 'Page resources; listed resource URLs identify the affected elements',
      })
    }

    const insecurePasswordForm = page.forms.find((form) => {
      if (form.passwordFields < 1) return false
      try {
        return new URL(form.action || page.url, page.url).protocol !== 'https:'
      } catch {
        return false
      }
    })
    if (insecurePasswordForm) {
      issues.push({
        category: 'Security',
        title: 'Password form submits over HTTP',
        description: 'A form containing a password field targets an unencrypted HTTP URL.',
        severity: 'High',
        evidence: insecurePasswordForm.action || page.url,
        location: `Password form targeting ${insecurePasswordForm.action || page.url}`,
      })
    }
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (hostname.split('.').some((label) => label.startsWith('xn--'))) {
    issues.push({
      category: 'Domain',
      title: 'Domain uses an internationalized encoding',
      description: 'Punycode domains can be legitimate, but visually similar characters may be hard to distinguish. Verify the spelling through a trusted source.',
      severity: 'Low',
      evidence: hostname,
      location: `Website hostname: ${hostname}`,
    })
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
    issues.push({
      category: 'Domain',
      title: 'Website uses an IP address instead of a domain',
      description: 'An IP address in place of a recognizable domain makes the operator harder to verify.',
      severity: 'Medium',
      evidence: hostname,
      location: `Website hostname: ${hostname}`,
    })
  }

  const products = uniqueProducts(page.products ?? [], page.url).slice(0, 500)
  const assessedProducts = products.map((product) => ({
    ...product,
    warningText: findEvidence(`${product.name} ${product.text}`, counterfeitWordingPattern),
    ratingOutOfFive: product.rating !== undefined
      && Number.isFinite(product.rating)
      && Number.isFinite(product.ratingScale ?? 5)
      && (product.ratingScale ?? 5) > 0
      && product.rating >= 0
      && product.rating <= (product.ratingScale ?? 5)
      ? Math.round((product.rating / (product.ratingScale ?? 5)) * 500) / 100
      : undefined,
  })).map((product) => ({
    ...product,
    ratingStatus: product.ratingOutOfFive === undefined
      ? undefined
      : product.ratingOutOfFive > 4
        ? 'Good' as const
        : product.ratingOutOfFive >= 3
          ? 'Mixed' as const
          : 'Low' as const,
  }))
  const ratedProducts = assessedProducts.filter((product) => product.ratingOutOfFive !== undefined)
  const lowRatedProducts = ratedProducts.filter((product) => product.ratingStatus === 'Low')
  const productAssessment = {
    total: assessedProducts.length,
    warningCount: assessedProducts.filter((product) => product.warningText).length,
    ratedCount: ratedProducts.length,
    averageRating: ratedProducts.length
      ? Math.round(ratedProducts.reduce((total, product) => total + (product.ratingOutOfFive ?? 0), 0) / ratedProducts.length * 10) / 10
      : undefined,
    goodRatingCount: ratedProducts.filter((product) => product.ratingStatus === 'Good').length,
    mixedRatingCount: ratedProducts.filter((product) => product.ratingStatus === 'Mixed').length,
    lowRatingCount: lowRatedProducts.length,
    products: assessedProducts,
    truncated: page.productsTruncated === true,
  }
  for (const product of assessedProducts) {
    if (!product.warningText) continue
    issues.push({
      category: 'Legitimacy',
      title: 'Product listing uses counterfeit-like wording',
      description: 'This listing contains wording commonly used for imitations. Review the item or seller before purchase; the wording alone does not prove the product is counterfeit.',
      severity: 'Low',
      evidence: product.warningText,
      location: `Product listing: ${product.name}`,
      sourceUrl: product.url,
    })
  }
  for (const product of lowRatedProducts) {
    const reviewCount = product.ratingCount !== undefined ? ` from ${product.ratingCount} ratings/reviews` : ''
    issues.push({
      category: 'Review',
      title: 'Low product rating',
      description: `This listing is rated ${product.ratingOutOfFive}/5${reviewCount}. Check the customer feedback before buying; a low rating is a warning, not proof of a defect.`,
      severity: 'Low',
      evidence: `${product.ratingOutOfFive}/5 rating${reviewCount}`,
      location: `Product listing: ${product.name}`,
      sourceUrl: product.url,
    })
  }
  const reviewComplaintIssues: Issue[] = []
  for (const complaint of reviewComplaintPatterns) {
    const matches = (page.reviewTexts ?? []).filter((review) => reviewMentionsProblem(review.text, complaint.pattern))
    if (matches.length === 0) continue
    const issue: Issue = {
      category: 'Review',
      title: complaint.title,
      description: `${matches.length} visible customer review${matches.length === 1 ? '' : 's'} ${matches.length === 1 ? 'mentions' : 'mention'} ${complaint.description}.`,
      severity: matches.length >= 3 ? 'Medium' : 'Low',
      evidence: matches.slice(0, 3).map((review, index) => {
        const excerpt = findEvidence(review.text, complaint.pattern) ?? review.text
        return `Review ${index + 1}: ${excerpt}`
      }).join('\n'),
      location: [...new Set(matches.slice(0, 3).map((review) => review.location))].join('; '),
    }
    issues.push(issue)
    reviewComplaintIssues.push(issue)
  }
  const reviewUrl = findReviewPageUrl(page.links, url.origin)
  const reviewAssessment = {
    capturedCount: page.reviewTexts?.length ?? 0,
    ...(reviewUrl ? { reviewUrl } : {}),
    complaints: reviewComplaintIssues.map(({ title, description, evidence, location }) => ({ title, description, evidence, location })),
  }

  const categories = {
    Domain: categoryScore(issues, 'Domain'),
    Security: categoryScore(issues, 'Security'),
    Legitimacy: categoryScore(issues, 'Legitimacy'),
    Review: categoryScore(issues, 'Review'),
  }

  const score = Math.min(100, issues.reduce((total, issue) => total + severityPoints(issue.severity), 0))
  const riskThreshold = Math.min(80, Math.max(40, settings?.riskThreshold ?? 60))
  const level: RiskLevel = score === 0
    ? 'No signals detected'
    : score <= 25
      ? 'Low observed risk'
      : score <= riskThreshold
        ? 'Moderate Risk'
        : 'High Risk'

  return {
    analysisVersion: ANALYSIS_VERSION,
    id: `${Date.now()}-${domain}`,
    url: page.url,
    domain,
    title: page.title,
    score,
    level,
    timestamp: Date.now(),
    categories,
    issues,
    productAssessment,
    reviewAssessment,
    summaries: issues.length
      ? issues.slice(0, 4).map((issue) => `${issue.title}: ${issue.description}`)
      : ['No verifiable warning signals were detected in the captured page content.'],
    limitations: [
      ...(page.contentTruncated ? ['The page exceeded the scan size limit; content near the end may not have been analyzed.'] : []),
      ...(page.productsTruncated ? ['More than 500 product listings were detected; product wording checks were limited to the first 500 unique listings.'] : []),
    ],
  }
}

function uniqueProducts(products: ProductSnapshot[], pageUrl: string): ProductSnapshot[] {
  const unique = new Map<string, ProductSnapshot>()
  for (const product of products) {
    const name = product.name.trim()
    if (!name) continue
    let key = name.toLocaleLowerCase()
    try {
      const url = new URL(product.url, pageUrl)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        url.hash = ''
        url.search = ''
        key = url.href
      }
    } catch {
      // Fall back to the product name when the captured URL is invalid.
    }
    if (!unique.has(key)) unique.set(key, { ...product, name })
  }
  return [...unique.values()]
}
