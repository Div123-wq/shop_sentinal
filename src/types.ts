export type Severity = 'Low' | 'Medium' | 'High'
export type RiskLevel = 'Safe' | 'Moderate Risk' | 'High Risk'

export interface Issue {
  category: 'Domain' | 'Security' | 'Legitimacy' | 'Dark Pattern' | 'Policy' | 'Review'
  title: string
  description: string
  severity: Severity
  evidence?: string
}

export interface PageSnapshot {
  url: string
  title: string
  text: string
  headings: string[]
  buttons: string[]
  links: string[]
  linkTexts?: string[]
  forms: Array<{ action: string; passwordFields: number }>
  scripts: string[]
  iframes: number
  insecureResources?: string[]
  structured?: boolean
  contentTruncated?: boolean
}

export interface ScanResult {
  analysisVersion: number
  id: string
  url: string
  domain: string
  title: string
  score: number
  level: RiskLevel
  timestamp: number
  categories: Record<Issue['category'], number>
  issues: Issue[]
  summaries: string[]
  limitations?: string[]
}

export interface ScanSettings {
  notifications: boolean
  autoScan: boolean
  smartScan: boolean
  darkPatterns: boolean
  security: boolean
  policies: boolean
  legitimacy: boolean
  reviews: boolean
  riskThreshold: number
  theme: 'light' | 'dark' | 'auto'
}
