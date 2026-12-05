import type { Issue, PageSnapshot, RiskLevel, ScanResult, ScanSettings } from './types'

export const ANALYSIS_VERSION = 3

const urgencyPatterns = [
  /\bonly\s+\d+\s+(?:left|remaining)\b/i,
  /\blimited\s+time\s+only\b/i,
  /\b(?:sale|offer)\s+ends?\s+(?:today|tonight|in\s+\d+\s+(?:minutes?|hours?))\b/i,
  /\bcountdown\s+ends?\s+(?:in\s+)?\d+/i,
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

export function analyzePage(page: PageSnapshot, settings?: ScanSettings): ScanResult {
  const issues: Issue[] = []
  const url = new URL(page.url)
  const domain = url.hostname.replace(/^www\./, '')
  const linkText = (page.linkTexts ?? []).join(' ')
  const linkUrls = page.links.join(' ')
  const visibleText = `${page.title} ${page.text} ${page.headings.join(' ')} ${page.buttons.join(' ')} ${linkText}`
  const capturedText = `${visibleText} ${linkUrls}`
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

  if (page.structured !== false && capturedText.trim()) {
    if (settings?.legitimacy !== false) {
      const hasContactDetails = /\b(?:contact(?:\s+us)?|support|customer service|help center|about us|phone|call us)\b|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(capturedText)
      if (!hasContactDetails) {
        issues.push({
          category: 'Legitimacy',
          title: 'No contact details found in this page snapshot',
          description: 'No contact, support, phone, or email details were detected in the content captured from this page. This does not mean they are absent elsewhere on the site.',
          severity: 'Low',
          evidence: 'Checked captured page text and link labels; no contact details matched.',
        })
      }
    }

    if (settings?.policies !== false) {
      const hasPolicyInfo = /\b(?:privacy|terms|refunds?|returns?|shipping|delivery|cancellations?|legal)\b/i.test(capturedText)
      if (!hasPolicyInfo) {
        issues.push({
          category: 'Policy',
          title: 'No policy information found in this page snapshot',
          description: 'No privacy, terms, returns, refund, shipping, or delivery information was detected in the captured page or links.',
          severity: 'Low',
          evidence: `Checked ${page.links.length} captured links and visible page text.`,
        })
      }
    }

    if (settings?.reviews !== false) {
      const hasReviewInfo = /\b(?:customer\s+)?reviews?\b|\bratings?\b|\b[1-5]\s*(?:\/\s*5|stars?)\b|★/i.test(capturedText)
      if (!hasReviewInfo) {
        issues.push({
          category: 'Review',
          title: 'No reviews or ratings found in this page snapshot',
          description: 'No review or rating details were detected in the captured content. This is not evidence that the site has no reviews.',
          severity: 'Low',
          evidence: 'Checked captured page text and link labels for review or rating details.',
        })
      }
    }
  }

  const categories = {
    Domain: categoryScore(issues, 'Domain'),
    Security: categoryScore(issues, 'Security'),
    Legitimacy: categoryScore(issues, 'Legitimacy'),
    'Dark Pattern': categoryScore(issues, 'Dark Pattern'),
    Policy: categoryScore(issues, 'Policy'),
    Review: categoryScore(issues, 'Review'),
  }

  const score = Math.min(100, issues.reduce((total, issue) => total + severityPoints(issue.severity), 0))
  const riskThreshold = Math.min(80, Math.max(40, settings?.riskThreshold ?? 60))
  const level: RiskLevel = score <= 25 ? 'Safe' : score <= riskThreshold ? 'Moderate Risk' : 'High Risk'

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
    summaries: issues.length
      ? issues.slice(0, 4).map((issue) => `${issue.title}: ${issue.description}`)
      : ['No verifiable warning signals were detected in the captured page content.'],
    limitations: page.contentTruncated ? ['The page exceeded the scan size limit; content near the end may not have been analyzed.'] : [],
  }
}
