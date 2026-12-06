export interface AssistantMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface AssistantIssue {
  title: string
  severity: string
  description: string
  evidence?: string
  location?: string
}

export interface AssistantReview {
  text: string
  location: string
}

export interface AssistantContext {
  url: string
  title: string
  score: number
  level: string
  issues: AssistantIssue[]
  reviews: AssistantReview[]
  reviewCount: number
  productSummary?: string
}

export interface AssistantRequest {
  context: AssistantContext
  messages: AssistantMessage[]
}

export async function retryGeminiOnServiceUnavailable(request: () => Promise<Response>): Promise<Response> {
  const response = await request()
  if (response.status !== 503) return response
  await new Promise((resolve) => setTimeout(resolve, 500))
  return request()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function boundedText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text ? text.slice(0, limit) : undefined
}

export function sanitizeAssistantRequest(value: unknown): AssistantRequest | undefined {
  if (!isRecord(value) || !isRecord(value.context) || !Array.isArray(value.messages)) return undefined

  const context = value.context
  const url = boundedText(context.url, 2048)
  const title = boundedText(context.title, 200)
  const level = boundedText(context.level, 40)
  if (!url || !title || !level || typeof context.score !== 'number' || !Number.isFinite(context.score) || context.score < 0 || context.score > 100) {
    return undefined
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    return undefined
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol) || parsedUrl.username || parsedUrl.password) return undefined
  parsedUrl.search = ''
  parsedUrl.hash = ''

  const messages = value.messages.slice(-10).flatMap((item): AssistantMessage[] => {
    if (!isRecord(item) || (item.role !== 'user' && item.role !== 'assistant')) return []
    const text = boundedText(item.text, 1200)
    return text ? [{ role: item.role, text }] : []
  })
  if (messages.length === 0 || messages[messages.length - 1].role !== 'user') return undefined

  const issues = Array.isArray(context.issues)
    ? context.issues.slice(0, 20).flatMap((item): AssistantIssue[] => {
      if (!isRecord(item)) return []
      const issueTitle = boundedText(item.title, 120)
      const severity = boundedText(item.severity, 20)
      const description = boundedText(item.description, 350)
      if (!issueTitle || !severity || !description) return []
      const evidence = boundedText(item.evidence, 400)
      const location = boundedText(item.location, 120)
      return [{ title: issueTitle, severity, description, ...(evidence ? { evidence } : {}), ...(location ? { location } : {}) }]
    })
    : []

  const reviews = Array.isArray(context.reviews)
    ? context.reviews.slice(0, 12).flatMap((item): AssistantReview[] => {
      if (!isRecord(item)) return []
      const text = boundedText(item.text, 500)
      const location = boundedText(item.location, 120)
      return text ? [{ text, location: location ?? 'Customer review' }] : []
    })
    : []

  const productSummary = boundedText(context.productSummary, 300)
  return {
    context: {
      url: parsedUrl.href,
      title,
      score: Math.round(context.score),
      level,
      issues,
      reviews,
      reviewCount: typeof context.reviewCount === 'number' && Number.isFinite(context.reviewCount)
        ? Math.max(0, Math.min(1000, Math.floor(context.reviewCount)))
        : reviews.length,
      ...(productSummary ? { productSummary } : {}),
    },
    messages,
  }
}
