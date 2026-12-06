const informationLinkPattern = /\b(?:contact|support|help|about|privacy|terms|refund|returns?|shipping|delivery|cancellations?|cancel|policy|reviews?|ratings?|customer\s+service|faq)\b/i

function prioritizeLinks<T extends { url: string; text: string }>(links: T[], limit = 300): T[] {
  const relevant: T[] = []
  const remaining: T[] = []
  for (const link of links) {
    if (informationLinkPattern.test(`${link.text} ${link.url}`)) relevant.push(link)
    else remaining.push(link)
  }
  return [...relevant, ...remaining].slice(0, limit)
}

function collectPage(): unknown {
  const text = document.body?.innerText ?? ''
  const productCapture = collectProducts(document, location.href)
  const forms = Array.from(document.forms).map((form) => ({
    action: form.action || location.href,
    passwordFields: form.querySelectorAll('input[type="password"]').length,
  }))
  const links = prioritizeLinks(Array.from(document.querySelectorAll('a')).map((anchor) => ({
    url: anchor.href,
    text: anchor.textContent?.trim() || anchor.getAttribute('aria-label')?.trim() || '',
  })).filter((link) => Boolean(link.url)))
  const insecureResources = location.protocol === 'https:'
    ? Array.from(document.querySelectorAll<HTMLScriptElement | HTMLImageElement | HTMLIFrameElement | HTMLLinkElement | HTMLSourceElement | HTMLMediaElement>(
      'script[src],img[src],iframe[src],link[href],source[src],video[src],audio[src]',
    )).map((element) => element instanceof HTMLLinkElement ? element.href : element.src)
      .filter((resourceUrl) => resourceUrl.startsWith('http://'))
      .slice(0, 20)
    : []

  return {
    url: location.href,
    title: document.title,
    text: text.slice(0, 12000),
    headings: Array.from(document.querySelectorAll('h1,h2,h3')).map((el) => el.textContent?.trim() ?? '').filter(Boolean).slice(0, 40),
    buttons: Array.from(document.querySelectorAll('button,a')).map((el) => el.textContent?.trim() ?? '').filter(Boolean).slice(0, 80),
    links: links.map((link) => link.url),
    linkTexts: links.map((link) => link.text).filter(Boolean),
    forms,
    scripts: Array.from(document.scripts).map((script) => script.src).filter(Boolean).slice(0, 100),
    iframes: document.querySelectorAll('iframe').length,
    insecureResources,
    products: productCapture.products,
    productsTruncated: productCapture.truncated,
    structured: true,
  }
}

function collectProducts(source: Document, pageUrl: string): { products: Array<{ name: string; url: string; text: string }>; truncated: boolean } {
  const products = new Map<string, { name: string; url: string; text: string }>()
  let truncated = false
  let productBaseUrl = pageUrl
  const declaredBase = source.querySelector('base[href]')?.getAttribute('href')
  if (declaredBase) {
    try {
      productBaseUrl = new URL(declaredBase, pageUrl).href
    } catch {
      productBaseUrl = pageUrl
    }
  }
  const addProduct = (nameValue: string, urlValue: string, textValue: string) => {
    const name = nameValue.trim().replace(/\s+/g, ' ').slice(0, 200)
    if (!name) return
    let url = pageUrl
    try {
      const parsed = new URL(urlValue || pageUrl, productBaseUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
      url = parsed.href
    } catch {
      return
    }
    let key = name.toLowerCase()
    if (url !== pageUrl) {
      const canonical = new URL(url)
      canonical.hash = ''
      canonical.search = ''
      key = canonical.href
    }
    if (products.has(key)) return
    if (products.size >= 100) {
      truncated = true
      return
    }
    products.set(key, { name, url, text: textValue.trim().replace(/\s+/g, ' ').slice(0, 600) })
  }

  const visitStructuredData = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(visitStructuredData)
      return
    }
    if (!value || typeof value !== 'object') return
    const record = value as Record<string, unknown>
    const typeValue = record['@type']
    const types = typeof typeValue === 'string' ? [typeValue] : Array.isArray(typeValue) ? typeValue.filter((type): type is string => typeof type === 'string') : []
    if (types.some((type) => type.slice(Math.max(type.lastIndexOf('/'), type.lastIndexOf('#')) + 1).toLowerCase() === 'product') && typeof record.name === 'string') {
      const offer = Array.isArray(record.offers) ? record.offers[0] : record.offers
      const offerUrl = offer && typeof offer === 'object' && 'url' in offer && typeof offer.url === 'string' ? offer.url : ''
      const productUrl = typeof record.url === 'string' ? record.url : offerUrl
      const description = typeof record.description === 'string' ? record.description : ''
      addProduct(record.name, productUrl, `${record.name} ${description}`)
    }
    Object.values(record).forEach(visitStructuredData)
  }

  for (const script of source.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visitStructuredData(JSON.parse(script.textContent ?? ''))
    } catch {
      continue
    }
  }

  for (const element of source.querySelectorAll<HTMLElement>('[itemtype]')) {
    const itemTypes = (element.getAttribute('itemtype') ?? '').split(/\s+/)
    if (!itemTypes.some((type) => type.slice(Math.max(type.lastIndexOf('/'), type.lastIndexOf('#')) + 1).toLowerCase() === 'product')) continue
    const nameElement = element.querySelector<HTMLElement>('[itemprop="name"]')
    const urlElement = element.querySelector<HTMLElement>('[itemprop="url"]')
    const descriptionElement = element.querySelector<HTMLElement>('[itemprop="description"]')
    const name = nameElement?.getAttribute('content') || nameElement?.textContent?.trim() || ''
    const productUrl = urlElement?.getAttribute('href') || urlElement?.getAttribute('content') || ''
    const description = descriptionElement?.getAttribute('content') || descriptionElement?.textContent?.trim() || ''
    addProduct(name, productUrl, `${name} ${description} ${(element.innerText || element.textContent || '').trim()}`)
  }

  const productPath = /\/(?:dp|gp\/product|product|products|p|item|itm|catalogue|catalog|pl|goods)\/[^/?#]+|\/buy(?:[/?#]|$)/i
  const pricePattern = /(?:₹|Rs\.?|INR|[$£€])\s?[\d,]+|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:INR|USD|EUR|GBP)\b/i
  const productCardSelector = '[itemtype*="Product"],[data-product-id],[data-testid*="product"],[class*="product-card"],[class*="productCard"]'
  for (const anchor of source.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    let productUrl: string
    try {
      productUrl = new URL(anchor.getAttribute('href') ?? '', productBaseUrl).href
    } catch {
      continue
    }
    const productPathMatch = productPath.test(new URL(productUrl).pathname)
    const productCard = anchor.closest<HTMLElement>(productCardSelector)
    if (!productPathMatch && !productCard) continue
    const anchorText = (anchor.innerText || anchor.textContent || '').replace(/\s+/g, ' ').trim()
    const imageText = Array.from(anchor.querySelectorAll('img')).map((image) => image.alt.trim()).filter(Boolean).join(' ')
    let cardText = ''
    let container = productCard ?? anchor.parentElement
    for (let depth = 0; container && depth < 6; depth += 1, container = container.parentElement) {
      const candidate = (container.innerText || container.textContent || '').replace(/\s+/g, ' ').trim()
      if (candidate.length > 900) break
      if (candidate.length >= 15 && (pricePattern.test(candidate) || productPathMatch || container.matches(productCardSelector))) {
        cardText = candidate
        break
      }
    }
    const usefulAnchorText = anchorText.length >= 5 && !/^(?:buy now|shop now|view product|view details|quick view|add to cart|shop all|view all|see all|browse all)$/i.test(anchorText)
    const name = usefulAnchorText ? anchorText : imageText || cardText.slice(0, 200)
    if (!name) continue
    addProduct(name, productUrl, cardText || name)
  }

  return { products: [...products.values()], truncated }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'COLLECT_PAGE') {
    sendResponse({ type: 'PAGE_SNAPSHOT', data: collectPage() })
  }
  return true
})

let lastUrl = location.href
const notifyPageChange = () => {
  if (location.href !== lastUrl) {
    lastUrl = location.href
    chrome.runtime.sendMessage({ type: 'PAGE_CHANGED', data: collectPage() }).catch(() => undefined)
  }
}

window.addEventListener('popstate', notifyPageChange)
new MutationObserver(() => notifyPageChange()).observe(document.documentElement, { subtree: true, childList: true })
