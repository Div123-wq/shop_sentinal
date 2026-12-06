import type { Issue, PageSnapshot, ProductSnapshot, RiskLevel, ScanResult, ScanSettings } from './types'

export const ANALYSIS_VERSION = 7

const urgencyPatterns = [
  /\bonly\s+\d+\s+(?:left|remaining)\b/i,
  /\blimited\s+time\s+only\b/i,
  /\b(?:sale|offer)\s+ends?\s+(?:today|tonight|in\s+\d+\s+(?:minutes?|hours?))\b/i,
  /\bcountdown\s+ends?\s+(?:in\s+)?\d+/i,
]

const counterfeitWordingPattern = /\b(?:counterfeit|replica|(?:first|1st)[ -]?copy|knock[- ]?off|imitation|fake)\b/i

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

export function analyzePage(page: PageSnapshot, settings?: ScanSettings): ScanResult {
  const issues: Issue[] = []
  const url = new URL(page.url)
  const domain = url.hostname.replace(/^www\./, '')
  const linkText = (page.linkTexts ?? []).join(' ')
  const visibleText = `${page.title} ${page.text} ${page.headings.join(' ')} ${page.buttons.join(' ')} ${linkText}`
  const securityEnabled = settings?.security !== false
  const darkPatternsEnabled = settings?.darkPatterns !== false
  const smartScanEnabled = settings?.smartScan !== false

  if (securityEnabled && url.protocol !== 'https:') {
    issues.push({
      category: 'Security',
      title: 'Page is not using HTTPS',
      description: 'The current page URL uses an unencrypted HTTP connection.',
      severity: 'High',
      evidence: `${url.protocol} connection`,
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
    })
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) {
    issues.push({
      category: 'Domain',
      title: 'Website uses an IP address instead of a domain',
      description: 'An IP address in place of a recognizable domain makes the operator harder to verify.',
      severity: 'Medium',
      evidence: hostname,
    })
  }

  if (smartScanEnabled && darkPatternsEnabled) {
    for (const pattern of urgencyPatterns) {
      const evidence = findEvidence(visibleText, pattern)
      if (evidence) {
        issues.push({
          category: 'Dark Pattern',
          title: 'Time or stock pressure wording',
          description: 'This wording creates urgency. The scan cannot determine whether the stated limit is genuine; verify it before relying on it.',
          severity: 'Low',
          evidence,
        })
        break
      }
    }
  }

  const products = uniqueProducts(page.products ?? [], page.url).slice(0, 100)
  const assessedProducts = products.map((product) => ({
    ...product,
    warningText: findEvidence(`${product.name} ${product.text}`, counterfeitWordingPattern),
  }))
  const productAssessment = {
    total: assessedProducts.length,
    warningCount: assessedProducts.filter((product) => product.warningText).length,
    products: assessedProducts,
    truncated: page.productsTruncated === true,
  }

  const categories = {
    Domain: categoryScore(issues, 'Domain'),
    Security: categoryScore(issues, 'Security'),
    'Dark Pattern': categoryScore(issues, 'Dark Pattern'),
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
    summaries: issues.length
      ? issues.slice(0, 4).map((issue) => `${issue.title}: ${issue.description}`)
      : ['No verifiable warning signals were detected in the captured page content.'],
    limitations: [
      ...(page.contentTruncated ? ['The page exceeded the scan size limit; content near the end may not have been analyzed.'] : []),
      ...(page.productsTruncated ? ['More than 100 product listings were detected; product wording checks were limited to the first 100 unique listings.'] : []),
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
