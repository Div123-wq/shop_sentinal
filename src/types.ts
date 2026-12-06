export type Severity = 'Low' | 'Medium' | 'High'
export type RiskLevel = 'No signals detected' | 'Low observed risk' | 'Moderate Risk' | 'High Risk'

export interface Issue {
  category: 'Domain' | 'Security' | 'Legitimacy' | 'Policy' | 'Review'
  title: string
  description: string
  severity: Severity
  evidence?: string
  location?: string
  sourceUrl?: string
}

export interface ReviewTextSnapshot {
  text: string
  location: string
}

export interface PageSnapshot {
  url: string
  title: string
  text: string
  reviewTexts?: ReviewTextSnapshot[]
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
  rating?: number
  ratingScale?: number
  ratingCount?: number
}

export interface ProductAssessment {
  total: number
  warningCount: number
  ratedCount: number
  averageRating?: number
  goodRatingCount: number
  mixedRatingCount: number
  lowRatingCount: number
  products: Array<ProductSnapshot & { warningText?: string; ratingOutOfFive?: number; ratingStatus?: 'Good' | 'Mixed' | 'Low' }>
  truncated: boolean
}

export interface ReviewAssessment {
  capturedCount: number
  reviewUrl?: string
  complaints?: Array<Pick<Issue, 'title' | 'description' | 'evidence' | 'location'>>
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
  reviewAssessment?: ReviewAssessment
  summaries: string[]
  limitations?: string[]
}

export interface ScanSettings {
  notifications: boolean
  autoScan: boolean
  security: boolean
  riskThreshold: number
  theme: 'light' | 'dark' | 'auto'
}
