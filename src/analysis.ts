import type { Issue, PageSnapshot, RiskLevel, ScanResult, ScanSettings } from './types'

export const ANALYSIS_VERSION = 2

const urgencyPatterns = [
  /\bonly\s+\d+\s+(?:left|remaining)\b/i,
  /\blimited\s+time\s+only\b/i,
  /\b(?:sale|offer)\s+ends?\s+(?:today|tonight|in\s+\d+\s+(?:minutes?|hours?))\b/i,
  /\bcountdown\s+ends?\s+(?:in\s+)?\d+/i,
]

function categoryScore(issues: Issue[], category: Issue['category']): number {
  const matches = issues.filter((issue) => issue.category === category)
  return matches.reduce((highest, issue) => Math.max(highest, issue.severity === 'High' ? 75 : issue.severity === 'Medium' ? 45 : 20), 0)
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
  const visibleText = `${page.text} ${page.headings.join(' ')} ${page.buttons.join(' ')}`
  const securityEnabled = settings?.security !== false
  const darkPatternsEnabled = settings?.darkPatterns !== false
  const smartScanEnabled = settings?.smartScan !== false

  if (securityEnabled && url.protocol !== 'https:') {
    issues.push({
      category: 'Security',
      title: 'Page is not using HTTPS',
      description: 'The current page URL uses an unencrypted HTTP connection.',
      severity: 'High',
      evidence: url.href,
    })
  }

  if (securityEnabled && url.protocol === 'https:') {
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
        evidence: insecurePasswordForm.action,
      })
    }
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

  const categories = {
    Domain: categoryScore(issues, 'Domain'),
    Security: categoryScore(issues, 'Security'),
    Legitimacy: categoryScore(issues, 'Legitimacy'),
    'Dark Pattern': categoryScore(issues, 'Dark Pattern'),
    Policy: categoryScore(issues, 'Policy'),
    Review: categoryScore(issues, 'Review'),
  }

  const score = Math.max(...Object.values(categories))
  const riskThreshold = settings?.riskThreshold ?? 60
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
  }
}
