export type Severity = 'Low' | 'Medium' | 'High'
export type RiskLevel = 'No signals detected' | 'Low observed risk' | 'Moderate Risk' | 'High Risk'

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
  products?: ProductSnapshot[]
  productsTruncated?: boolean
}

export interface ProductSnapshot {
  name: string
  url: string
  text: string
}

export interface ProductAssessment {
  total: number
  warningCount: number
  products: Array<ProductSnapshot & { warningText?: string }>
  truncated: boolean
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
  categories: Partial<Record<Issue['category'], number>>
  issues: Issue[]
  productAssessment?: ProductAssessment
  summaries: string[]
  limitations?: string[]
}

export interface ScanSettings {
  notifications: boolean
  autoScan: boolean
  smartScan: boolean
  darkPatterns: boolean
  security: boolean
  riskThreshold: number
  theme: 'light' | 'dark' | 'auto'
}
