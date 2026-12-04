import type { Issue, PageSnapshot, RiskLevel, ScanResult, ScanSettings } from './types'

const urgency = /limited\s*(time|offer|stock|quantity)|only\s*\d+\s*(left|remaining)|act\s*now|hurry|countdown|sale\s*ends/i
const hiddenCosts = /shipping.*(checkout|extra|fees?|cost)|taxes?.*(checkout|extra)|fees?.*(checkout|minimum)/i
const forcedAccount = /account.*required|sign.?up.*required|create.*account.*continue/i
const confirmation = /no,\s*i.*(don't|do not)|no thanks|maybe later/i

function categoryScore(issues: Issue[], category: Issue['category']): number {
  const matches = issues.filter((issue) => issue.category === category)
  return Math.min(100, matches.reduce((sum, issue) => sum + (issue.severity === 'High' ? 45 : issue.severity === 'Medium' ? 28 : 15), 0))
}

export function analyzePage(page: PageSnapshot, settings?: ScanSettings): ScanResult {
  const issues: Issue[] = []
  const url = new URL(page.url)
  const domain = url.hostname.replace(/^www\./, '')
  const combined = `${page.text} ${page.headings.join(' ')} ${page.buttons.join(' ')}`

  if (url.protocol !== 'https:') {
    issues.push({ category: 'Security', title: 'Unencrypted connection', description: 'The page is not using HTTPS.', severity: 'High' })
  }
  if (page.text.includes('http://')) {
    issues.push({ category: 'Security', title: 'Mixed content signal', description: 'HTTP resources or links appear on this page.', severity: 'Medium' })
  }
  if (page.forms.some((form) => form.passwordFields > 0 && !form.action.startsWith('https://'))) {
    issues.push({ category: 'Security', title: 'Insecure credential form', description: 'A password form may submit outside an HTTPS connection.', severity: 'High' })
  }
  if (page.iframes > 3) {
    issues.push({ category: 'Security', title: 'Multiple embedded frames', description: 'The page contains several iframes and should be reviewed.', severity: 'Low' })
  }
  if (urgency.test(combined)) {
    issues.push({ category: 'Dark Pattern', title: 'Possible false urgency', description: 'Countdown, limited-time, or scarcity language may pressure a rushed purchase.', severity: 'Medium' })
  }
  if (hiddenCosts.test(combined)) {
    issues.push({ category: 'Dark Pattern', title: 'Potential hidden costs', description: 'Shipping or fees may not be visible before checkout.', severity: 'Low' })
  }
  if (forcedAccount.test(combined)) {
    issues.push({ category: 'Dark Pattern', title: 'Forced account creation', description: 'The page appears to require an account to continue.', severity: 'Medium' })
  }
  if (confirmation.test(combined)) {
    issues.push({ category: 'Dark Pattern', title: 'Possible confirmshaming', description: 'Negative response text may discourage users from opting out.', severity: 'Low' })
  }
  if (!/(contact|support|about)/i.test(page.text) && page.links.length < 5) {
    issues.push({ category: 'Legitimacy', title: 'Limited contact evidence', description: 'Contact or About Us information was not clearly detected.', severity: 'Medium' })
  }
  const policyNames = ['return policy', 'refund policy', 'shipping policy', 'privacy policy', 'terms']
  const missingPolicies = policyNames.filter((name) => !combined.toLowerCase().includes(name))
  if (missingPolicies.length >= 3) {
    issues.push({ category: 'Policy', title: 'Policies may be missing', description: 'Several standard policy types were not detected on the visible page.', severity: 'Medium' })
  }

  const categories = {
    Domain: 0,
    Security: categoryScore(issues, 'Security'),
    Legitimacy: categoryScore(issues, 'Legitimacy'),
    'Dark Pattern': categoryScore(issues, 'Dark Pattern'),
    Policy: categoryScore(issues, 'Policy'),
    Review: 0,
  }

  const score = Math.round(
    categories.Domain * 0.25 + categories.Security * 0.20 + categories.Legitimacy * 0.15 +
    categories['Dark Pattern'] * 0.20 + categories.Policy * 0.10 + categories.Review * 0.10,
  )
  const riskThreshold = settings?.riskThreshold ?? 60
  const level: RiskLevel = score <= 25 ? 'Safe' : score <= riskThreshold ? 'Moderate Risk' : 'High Risk'

  return {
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
      : ['No common warning signals were detected on this page.'],
  }
}
