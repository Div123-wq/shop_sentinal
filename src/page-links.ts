export interface CapturedPageLink {
  url: string
  text: string
}

const informationLinkPattern = /\b(?:contact|support|help|about|privacy|terms|refund|returns?|shipping|delivery|cancellations?|cancel|policy|reviews?|ratings?|customer\s+service|faq)\b/i

export function prioritizePageLinks(links: CapturedPageLink[], limit = 300): CapturedPageLink[] {
  const relevant: CapturedPageLink[] = []
  const remaining: CapturedPageLink[] = []

  for (const link of links) {
    if (informationLinkPattern.test(`${link.text} ${link.url}`)) relevant.push(link)
    else remaining.push(link)
  }

  return [...relevant, ...remaining].slice(0, limit)
}
