chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason !== 'install') return
  chrome.storage.local.set({ shopSentinelHistory: [], shopSentinelCache: {}, shopSentinelSettings: { notifications: true, smartScan: true, autoScan: false, darkPatterns: true, security: true, policies: true, legitimacy: true, reviews: true, riskThreshold: 60, theme: 'light' } })
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'SAVE_SCAN') {
    chrome.storage.local.get(['shopSentinelHistory'], (stored) => {
      const history = Array.isArray(stored.shopSentinelHistory) ? stored.shopSentinelHistory : []
      const next = [message.result, ...history].slice(0, 100)
      chrome.storage.local.set({ shopSentinelHistory: next }, () => {
        const settings = { notifications: true }
        chrome.storage.local.get(['shopSentinelSettings'], (current) => {
          const enabled = current.shopSentinelSettings?.notifications ?? settings.notifications
          if (enabled && message.result.level === 'High Risk') {
            chrome.notifications.create({
              type: 'basic',
              iconUrl: 'favicon.svg',
              title: 'High-risk website detected',
              message: `${message.result.domain} received a risk score of ${message.result.score}/100.`,
            })
          }
          sendResponse({ ok: true })
        })
      })
    })
    return true
  }

  if (message?.type === 'PAGE_CHANGED') {
    chrome.storage.local.set({ shopSentinelLastPage: message.data }, () => sendResponse({ ok: true }))
    return true
  }
})
