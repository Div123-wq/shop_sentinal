function collectPage(): unknown {
  const text = document.body?.innerText ?? ''
  const forms = Array.from(document.forms).map((form) => ({
    action: form.action || location.href,
    passwordFields: form.querySelectorAll('input[type="password"]').length,
  }))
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
    links: Array.from(document.querySelectorAll('a')).map((a) => a.href).filter(Boolean).slice(0, 100),
    linkTexts: Array.from(document.querySelectorAll('a')).map((a) => a.textContent?.trim() ?? '').filter(Boolean).slice(0, 100),
    forms,
    scripts: Array.from(document.scripts).map((script) => script.src).filter(Boolean).slice(0, 100),
    iframes: document.querySelectorAll('iframe').length,
    insecureResources,
    structured: true,
  }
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
