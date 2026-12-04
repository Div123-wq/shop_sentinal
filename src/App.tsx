import { useEffect, useState } from 'react'
import { analyzePage } from './analysis'
import type { PageSnapshot, ScanResult, ScanSettings } from './types'
import './App.css'

function App() {
  const [result, setResult] = useState<ScanResult | null>(null)
  const [history, setHistory] = useState<ScanResult[]>([])
  const [scanning, setScanning] = useState(false)
  const [tabUrl, setTabUrl] = useState('')
  const [tabTitle, setTabTitle] = useState('')
  const [view, setView] = useState<'overview' | 'issues' | 'policies' | 'assistant' | 'history' | 'compare' | 'settings'>('overview')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [previewUrl, setPreviewUrl] = useState('https://example-shop.com')
  const isPreview = typeof chrome === 'undefined' || !chrome.tabs
  const [settings, setSettings] = useState<ScanSettings>({ notifications: true, autoScan: false, smartScan: true, darkPatterns: true, security: true, policies: true, legitimacy: true, reviews: true, riskThreshold: 60, theme: 'light' })
  const [assistantQuestion, setAssistantQuestion] = useState('')
  const [assistantAnswer, setAssistantAnswer] = useState('')

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      const refreshTab = () => chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        setTabUrl(tab.url ?? '')
        setTabTitle(tab.title ?? '')
        setResult(null)
        const activeUrl = tab.url
        if (activeUrl) {
          chrome.storage.local.get(['shopSentinelCache'], (stored) => {
            const cache = stored.shopSentinelCache ?? {}
            if (cache[activeUrl]) setResult(cache[activeUrl])
          })
        }
      })
      refreshTab()
      chrome.storage?.local.get(['shopSentinelHistory', 'shopSentinelSettings', 'shopSentinelCache'], (stored) => {
        setHistory(Array.isArray(stored.shopSentinelHistory) ? stored.shopSentinelHistory : [])
        const saved = stored.shopSentinelSettings ?? {}
        setSettings((current) => ({ ...current, ...saved }))
        if (saved.theme === 'dark') setTheme('dark')
      })
      const onActivated = () => refreshTab()
      const onUpdated = (_tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
        if (changeInfo.status === 'complete') {
          refreshTab()
          chrome.storage.local.get(['shopSentinelSettings'], (stored) => {
            if (stored.shopSentinelSettings?.autoScan === true) window.setTimeout(() => void scanPage(), 500)
          })
        }
      }
      chrome.tabs.onActivated.addListener(onActivated)
      chrome.tabs.onUpdated.addListener(onUpdated)
      return () => {
        chrome.tabs.onActivated.removeListener(onActivated)
        chrome.tabs.onUpdated.removeListener(onUpdated)
      }
    }
    setTabUrl(window.location.href)
    setTabTitle('Shop Sentinel Preview')
  }, [])

  async function scanPage() {
    setScanning(true)
    try {
      if (typeof chrome === 'undefined' || !chrome.tabs) {
        let liveUrl = previewUrl.trim()
        if (!/^https?:\/\//i.test(liveUrl)) liveUrl = `https://${liveUrl}`
        const livePage = await fetchPageSnapshot(liveUrl)
        const scan = analyzePage(livePage, settings)
        setResult(scan)
        setHistory((current) => [scan, ...current.filter((item) => item.url !== scan.url)].slice(0, 100))
        return
      }

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (!tab.id || !tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
        throw new Error('Open a regular shopping website before scanning.')
      }
      let response: { data: PageSnapshot } | undefined
      try {
        response = await chrome.tabs.sendMessage(tab.id, { type: 'COLLECT_PAGE' })
      } catch {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
        response = await chrome.tabs.sendMessage(tab.id, { type: 'COLLECT_PAGE' })
      }
      if (!response?.data) throw new Error('Could not read this page.')
      const scan = analyzePage(response.data, settings)
      setResult(scan)
      await chrome.runtime.sendMessage({ type: 'SAVE_SCAN', result: scan })
      const pageUrl = tab.url
      if (pageUrl) {
        chrome.storage.local.get(['shopSentinelCache'], (stored) => {
          const cache = stored.shopSentinelCache ?? {}
          chrome.storage.local.set({ shopSentinelCache: { ...cache, [pageUrl]: scan } })
        })
      }
      setHistory((current) => [scan, ...current].slice(0, 100))
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Unable to scan this page.')
    } finally {
      setScanning(false)
    }
  }

  function updateSetting<K extends keyof ScanSettings>(key: K, value: ScanSettings[K]) {
    const next = { ...settings, [key]: value }
    setSettings(next)
    if (key === 'theme') setTheme(value === 'dark' ? 'dark' : 'light')
    if (typeof chrome !== 'undefined' && chrome.storage) chrome.storage.local.set({ shopSentinelSettings: next })
  }

  function askAssistant(question: string) {
    const text = question.toLowerCase()
    let answer = 'Scan this page first so I can use its findings to answer accurately.'
    if (result) {
      if (/safe|risk|score|shop/.test(text)) answer = `${result.domain} has a ${result.score}/100 risk score and is classified as ${result.level}. ${result.issues.length ? `The main warning signals are ${result.issues.slice(0, 3).map((issue) => issue.title.toLower()).join(', ')}.` : 'No common warning signals were detected.'}`
      else if (/refund|return|policy/.test(text)) answer = result.issues.some((issue) => issue.category === 'Policy') ? 'The policy check found possible missing or incomplete policy indicators. Review the Policies tab and confirm the exact terms on the seller page.' : 'The visible page did not trigger a policy warning. Check the seller page directly for the actual return and refund terms.'
      else if (/payment|checkout|buy/.test(text)) answer = 'Before payment, verify HTTPS, inspect the checkout domain, confirm policy terms, and use a payment method with fraud protection.'
      else if (/dark|urgent|scarcity|pattern/.test(text)) answer = result.issues.some((issue) => issue.category === 'Dark Pattern') ? 'A dark-pattern signal was detected. Review scarcity, urgency, hidden-cost, and forced-action warnings before continuing.' : 'No dark-pattern warning was detected in the latest page snapshot.'
      else answer = `The latest scan for ${result.domain} found ${result.issues.length} warning(s). ${result.summaries.slice(0, 2).join(' ')}`
    }
    setAssistantAnswer(answer)
  }

  function exportReport(format: 'json' | 'print') {
    if (!result) return
    if (format === 'print') {
      window.print()
      return
    }
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `shop-sentinel-${result.domain}-${new Date(result.timestamp).toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  function clearStoredData() {
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.set({ shopSentinelHistory: [], shopSentinelCache: {} })
    }
    setHistory([])
    setResult(null)
  }

  const levelClass = result ? result.level.toLowerCase().replace(/\s/g, '-') : ''
  const safeCount = history.filter((item) => item.level === 'Safe').length

  return (
    <main className={`app ${theme} ${isPreview ? 'preview' : 'popup'}`}>
      <header>
        <div className="brand"><span className="brand-mark"><span>✓</span></span><span>Shop Sentinel</span></div>
        <div className="header-actions"><span className="protected-dot">Protected</span><button className="icon-button" onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} aria-label="Toggle theme">◐</button></div>
      </header>

      <nav>
        {(['overview', 'issues', 'policies', 'assistant', 'history', 'compare', 'settings'] as const).map((item) => (
          <button key={item} className={view === item ? 'active' : ''} onClick={() => setView(item)}><span>{item === 'overview' ? '⌂' : item === 'issues' ? '!' : item === 'history' ? '◷' : '⚙'}</span>{item}</button>
        ))}
      </nav>

      {view === 'overview' && (
        <section>
          <div className="welcome-row"><div><p className="eyebrow">Website protection</p><h1>{tabTitle || 'Ready to protect your checkout'}</h1></div><span className="live-status"><i /> Live</span></div>
          <div className="site-card">
            <div className="site-info"><span className="site-icon">{(isPreview ? safeHostname(previewUrl) : safeHostname(tabUrl)).charAt(0).toUpperCase()}</span><div>{isPreview ? <input className="preview-url" value={previewUrl} onChange={(event) => setPreviewUrl(event.target.value)} aria-label="Store URL" /> : <strong>{safeHostname(tabUrl)}</strong>}<small>{isPreview ? 'Live website analysis' : tabUrl ? 'Current active page' : 'No website selected'}</small></div></div>
            <button className="scan-button" onClick={scanPage} disabled={scanning}>{scanning ? <><span className="spinner" />Scanning</> : 'Scan page'}</button>
          </div>

          {result ? (
            <>
              <div className={`score-card ${levelClass}`}>
                <div className="score-ring"><strong>{result.score}</strong><span>/100</span></div>
                <div className="score-copy"><p>Overall risk score</p><h2>{result.level}</h2><small>{result.issues.length ? `${result.issues.length} signals need review` : 'No common risks detected'}</small></div>
                <button onClick={() => setView('issues')} aria-label="View issues">›</button>
              </div>
              <div className="category-grid">
                {Object.entries(result.categories).map(([name, value]) => (
                  <button className="category" key={name} onClick={() => setView('issues')}><span>{name}</span><strong className={value >= 45 ? 'risk' : ''}>{value}</strong></button>
                ))}
              </div>
              <div className="summary-card"><div className="summary-heading"><h3>Recent findings</h3><button onClick={() => setView('issues')}>View all</button></div>{result.summaries.slice(0, 3).map((summary) => <p key={summary}><span>•</span>{summary}</p>)}</div>
            </>
          ) : (
            <>
              <div className="hero-card"><div className="hero-orbit"><span>🛡️</span></div><h2>Shop safely, every click</h2><p>Analyze scams, dark patterns, policies, security signals, and risky checkout experiences.</p><div className="feature-pills"><span>✓ AI analysis</span><span>✓ Privacy first</span><span>✓ Instant report</span></div></div>
              <div className="stats-row"><div><strong>{history.length}</strong><span>Total scans</span></div><div><strong>{safeCount}</strong><span>Safe stores</span></div><div><strong>{history.length - safeCount}</strong><span>To review</span></div></div>
            </>
          )}
        </section>
      )}

      {view === 'issues' && (
        <section><div className="section-heading"><div><p className="eyebrow">Latest scan</p><h2>Detected issues</h2></div><span className="issue-count">{result?.issues.length ?? 0}</span></div>
          {!result || result.issues.length === 0 ? <div className="empty compact"><span className="empty-icon">✓</span><h3>No issues found</h3><p>This page has no detected warning signals yet.</p></div> : result.issues.map((issue, index) => (
            <article className="issue" key={`${issue.title}-${index}`}><span className={`severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span><div><h3>{issue.title}</h3><p>{issue.description}</p><small>{issue.category}</small></div></article>
          ))}
        </section>
      )}

      {view === 'policies' && (
        <section><div className="section-heading"><div><p className="eyebrow">Latest scan</p><h2>Policy compliance</h2></div></div>
          {!result || !result.policies.length ? <div className="empty compact"><span className="empty-icon">✓</span><h3>No policy issues found</h3><p>This page complies with the expected policy signals.</p></div> : result.policies.map((issue, index) => (
            <article className="issue" key={`${issue.title}-${index}`}><span className={`severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span><div><h3>{issue.title}</h3><p>{issue.description}</p><small>{issue.category}</small></div></article>
          ))}
        </section>
      )}

      {view === 'assistant' && (
        <section className="assistant"><div className="section-heading"><div><p className="eyebrow">AI Assistant</p><h2>Get insights and advice</h2></div></div>
          <div className="assistant-content">
            <p>Ask questions about website safety, policies, or how to identify scams.</p>
            <textarea value={assistantQuestion} onChange={(e) => setAssistantQuestion(e.target.value)} placeholder="What would you like to know?" />
            <button onClick={async () => {
              if (!assistantQuestion.trim()) return
              const question = assistantQuestion.trim()
              setAssistantAnswer('Thinking...')
              try {
                const response = await fetch('/api/assistant', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ question }),
                })
                const data = await response.json()
                setAssistantAnswer(data.answer || 'Sorry, I could not find an answer.')
              } catch {
                setAssistantAnswer('Error: Could not reach the assistant.')
              }
            }}>Ask</button>
            <div className="assistant-response">
              {assistantAnswer && <p>{assistantAnswer}</p>}
            </div>
          </div>
        </section>
      )}

      {view === 'history' && (
        <section><div className="section-heading"><div><p className="eyebrow">Protected activity</p><h2>Scan history</h2></div></div>
          {history.length === 0 ? <div className="empty compact"><span className="empty-icon">◷</span><h3>No scan history</h3><p>Scan a shopping page to build your history.</p></div> : history.map((item) => (
            <button className="history-item" key={item.id} onClick={() => { setResult(item); setView('overview') }}><span className="history-icon">{item.domain.charAt(0).toUpperCase()}</span><div><strong>{item.domain}</strong><span>{new Date(item.timestamp).toLocaleString()}</span></div><b className={item.level.toLowerCase().replace(/\s/g, '-')}>{item.score}</b></button>
          ))}
        </section>
      )}

      {view === 'compare' && (
        <section><div className="section-heading"><div><p className="eyebrow">Comparison</p><h2>Scan results comparison</h2></div></div>
          <div className="compare-intro">
            <p>Compare the scan results of two different pages.</p>
            <div className="compare-inputs">
              <input type="text" placeholder="Enter first URL" value={previewUrl} onChange={(e) => setPreviewUrl(e.target.value)} />
              <input type="text" placeholder="Enter second URL" />
            </div>
            <button>Compare</button>
          </div>
          <div className="compare-results">
            {/* Comparison results will be displayed here */}
          </div>
        </section>
      )}

      {view === 'settings' && (
        <section className="settings"><div className="section-heading"><div><p className="eyebrow">Preferences</p><h2>Protection settings</h2></div></div>
          <label><span><strong>High-risk notifications</strong><small>Alert when the custom threshold is exceeded</small></span><input type="checkbox" checked={settings.notifications} onChange={(event) => updateSetting('notifications', event.target.checked)} /></label>
          <label><span><strong>Automatic page rescan</strong><small>Update findings after tab or page navigation</small></span><input type="checkbox" checked={settings.autoScan} onChange={(event) => updateSetting('autoScan', event.target.checked)} /></label>
          <label><span><strong>Smart scam detection</strong><small>Analyze visible text, urgency, and checkout signals</small></span><input type="checkbox" checked={settings.smartScan} onChange={(event) => updateSetting('smartScan', event.target.checked)} /></label>
          <label><span><strong>Dark pattern detection</strong><small>Scarcity, hidden costs, and forced actions</small></span><input type="checkbox" checked={settings.darkPatterns} onChange={(event) => updateSetting('darkPatterns', event.target.checked)} /></label>
          <label><span><strong>Security checks</strong><small>HTTPS, insecure forms, and mixed content</small></span><input type="checkbox" checked={settings.security} onChange={(event) => updateSetting('security', event.target.checked)} /></label>
          <label><span><strong>Policy checks</strong><small>Return, refund, shipping, privacy, and terms</small></span><input type="checkbox" checked={settings.policies} onChange={(event) => updateSetting('policies', event.target.checked)} /></label>
          <label><span><strong>Legitimacy checks</strong><small>Contact, About, and trust evidence</small></span><input type="checkbox" checked={settings.legitimacy} onChange={(event) => updateSetting('legitimacy', event.target.checked)} /></label>
          <label className="range-setting"><span><strong>High-risk threshold</strong><small>Current threshold: {settings.riskThreshold}/100</small></span><input type="range" min="40" max="80" step="5" value={settings.riskThreshold} onChange={(event) => updateSetting('riskThreshold', Number(event.target.value))} /></label>
          <label><span><strong>Appearance</strong><small>Choose dashboard theme</small></span><select value={settings.theme} onChange={(event) => updateSetting('theme', event.target.value as ScanSettings['theme'])}><option value="light">Light</option><option value="dark">Dark</option><option value="auto">Auto</option></select></label>
          <div className="privacy-note"><span>🔒</span><p><strong>Privacy-first scanning</strong><br />Findings are based on the current page snapshot and are cached separately for every URL.</p></div>
        </section>
      )}
    </main>
  )
}

function safeHostname(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return 'Browser preview' }
}
export default App

async function fetchPageSnapshot(url: string): Promise<PageSnapshot> {
  const normalized = new URL(url)
  if (normalized.protocol === 'http:') normalized.protocol = 'https:'

  let html = ''
  let finalUrl = normalized.href

  try {
    const proxyResponse = await fetch(`/api/scan?url=${encodeURIComponent(normalized.href)}`, { signal: AbortSignal.timeout(30000) })
    const payload = await proxyResponse.json() as { ok?: boolean; html?: string; finalUrl?: string; error?: string }
    if (payload.ok && payload.html) {
      html = payload.html
      if (payload.finalUrl) finalUrl = payload.finalUrl
    }
  } catch {
    html = ''
  }

  if (!html) {
    try {
      const response = await fetch(normalized.href, { redirect: 'follow', signal: AbortSignal.timeout(15000) })
      if (response.ok) {
        html = await response.text()
        finalUrl = response.url || finalUrl
      }
    } catch {
      html = ''
    }
  }

  if (!html) {
    try {
      const readerUrl = `https://r.jina.ai/http://${normalized.host}${normalized.pathname}${normalized.search}`
      const response = await fetch(readerUrl, { signal: AbortSignal.timeout(20000) })
      if (response.ok) html = await response.text()
    } catch {
      html = ''
    }
  }

  if (!html) throw new Error(`Could not access ${normalized.hostname}. Load the site in Chrome and use the extension scan.`)

  const parsedUrl = new URL(finalUrl)
  if (html.trim().startsWith('<')) {
    const document = new DOMParser().parseFromString(html, 'text/html')
    const text = document.body?.innerText ?? document.body?.textContent ?? ''
    return {
      url: parsedUrl.href,
      title: document.title || parsedUrl.hostname,
      text: text.slice(0, 12000),
      headings: Array.from(document.querySelectorAll('h1,h2,h3')).map((element) => element.textContent?.trim() ?? '').filter(Boolean).slice(0, 40),
      buttons: Array.from(document.querySelectorAll('button,a')).map((element) => element.textContent?.trim() ?? '').filter(Boolean).slice(0, 80),
      links: Array.from(document.querySelectorAll('a')).map((anchor) => anchor.href).filter(Boolean).slice(0, 100),
      forms: Array.from(document.forms).map((form) => ({ action: form.action || parsedUrl.href, passwordFields: form.querySelectorAll('input[type="password"]').length })),
      scripts: Array.from(document.scripts).map((script) => script.src).filter(Boolean).slice(0, 100),
      iframes: document.querySelectorAll('iframe').length,
    }
  }

  return {
    url: parsedUrl.href,
    title: parsedUrl.hostname,
    text: html.slice(0, 12000),
    headings: html.split('\n').filter((line) => line.trim().startsWith('#')).slice(0, 40).map((line) => line.replace(/^#+\s*/, '')),
    buttons: [],
    links: Array.from(html.matchAll(/https?:\/\/[^\s)]+/g), (match) => match[0]).slice(0, 100),
    forms: [], scripts: [], iframes: 0,
  }
}
