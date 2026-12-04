function collectPage(): unknown {
  const text = document.body?.innerText ?? ''
  const forms = Array.from(document.forms).map((form) => ({
    action: form.action || location.href,
    passwordFields: form.querySelectorAll('input[type="password"]').length,
  }))

  return {
    url: location.href,
    title: document.title,
    text: text.slice(0, 12000),
    headings: Array.from(document.querySelectorAll('h1,h2,h3')).map((el) => el.textContent?.trim() ?? '').filter(Boolean).slice(0, 40),
    buttons: Array.from(document.querySelectorAll('button,a')).map((el) => el.textContent?.trim() ?? '').filter(Boolean).slice(0, 80),
    links: Array.from(document.querySelectorAll('a')).map((a) => a.href).filter(Boolean).slice(0, 100),
    forms,
    scripts: Array.from(document.scripts).map((script) => script.src).filter(Boolean).slice(0, 100),
    iframes: document.querySelectorAll('iframe').length,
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
