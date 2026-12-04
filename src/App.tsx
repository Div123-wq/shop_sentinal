import { useEffect, useState } from 'react'
import { ANALYSIS_VERSION, analyzePage } from './analysis'
import type { Issue, PageSnapshot, ScanResult, ScanSettings } from './types'
import './App.css'

function App() {
  const [result, setResult] = useState<ScanResult | null>(null)
  const [history, setHistory] = useState<ScanResult[]>([])
  const [scanning, setScanning] = useState(false)
  const [tabUrl, setTabUrl] = useState('')
  const [tabTitle, setTabTitle] = useState('')
  const [view, setView] = useState<'overview' | 'issues' | 'history' | 'watchlist' | 'settings'>('overview')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyFilter, setHistoryFilter] = useState<'All' | 'Safe' | 'Moderate Risk' | 'High Risk'>('All')
  const [issueSeverity, setIssueSeverity] = useState<'All' | 'Low' | 'Medium' | 'High'>('All')
  const [issueCategory, setIssueCategory] = useState<'All' | Issue['category']>('All')
  const [toast, setToast] = useState('')
  const [watchlist, setWatchlist] = useState<string[]>([])
  const [previewUrl, setPreviewUrl] = useState('https://example-shop.com')
  const isPreview = typeof chrome === 'undefined' || !chrome.tabs
  const [settings, setSettings] = useState<ScanSettings>({ notifications: true, autoScan: false, smartScan: true, darkPatterns: true, security: true, policies: true, legitimacy: true, reviews: true, riskThreshold: 60, theme: 'light' })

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
            if (cache[activeUrl]?.analysisVersion === ANALYSIS_VERSION) setResult(cache[activeUrl])
          })
        }
      })
      refreshTab()
      chrome.storage?.local.get(['shopSentinelHistory', 'shopSentinelSettings', 'shopSentinelCache'], (stored) => {
        const validHistory = Array.isArray(stored.shopSentinelHistory)
          ? stored.shopSentinelHistory.filter((item: ScanResult) => item.analysisVersion === ANALYSIS_VERSION)
          : []
        setHistory(validHistory)
        if (validHistory.length !== (stored.shopSentinelHistory?.length ?? 0)) {
          chrome.storage.local.set({ shopSentinelHistory: validHistory })
        }
        chrome.storage.local.get(['shopSentinelWatchlist'], (watchlistStored) => {
          setWatchlist(Array.isArray(watchlistStored.shopSentinelWatchlist) ? watchlistStored.shopSentinelWatchlist : [])
        })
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
    try {
      const savedHistory = JSON.parse(localStorage.getItem('shopSentinelHistory') ?? '[]') as ScanResult[]
      const savedSettings = JSON.parse(localStorage.getItem('shopSentinelSettings') ?? '{}') as Partial<ScanSettings>
      const savedWatchlist = JSON.parse(localStorage.getItem('shopSentinelWatchlist') ?? '[]') as string[]
      const validHistory = Array.isArray(savedHistory)
        ? savedHistory.filter((item) => item.analysisVersion === ANALYSIS_VERSION)
        : []
      setHistory(validHistory)
      localStorage.setItem('shopSentinelHistory', JSON.stringify(validHistory))
      setSettings((current) => ({ ...current, ...savedSettings }))
      setWatchlist(Array.isArray(savedWatchlist) ? savedWatchlist : [])
      setTheme(savedSettings.theme === 'dark' ? 'dark' : savedSettings.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    } catch {
      setHistory([])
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
        setHistory((current) => {
          const nextHistory = [scan, ...current.filter((item) => item.url !== scan.url)].slice(0, 100)
          localStorage.setItem('shopSentinelHistory', JSON.stringify(nextHistory))
          return nextHistory
        })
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
    if (key === 'theme') setTheme(value === 'dark' || (value === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light')
    if (typeof chrome !== 'undefined' && chrome.storage) chrome.storage.local.set({ shopSentinelSettings: next })
    else localStorage.setItem('shopSentinelSettings', JSON.stringify(next))
  }

  function toggleTheme() {
    const nextTheme = theme === 'light' ? 'dark' : 'light'
    updateSetting('theme', nextTheme)
  }

  function clearHistory() {
    setHistory([])
    setResult(null)
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.set({ shopSentinelHistory: [], shopSentinelCache: {} })
    } else {
      localStorage.removeItem('shopSentinelHistory')
    }
  }

  function exportReport() {
    if (!result) return
    const report = JSON.stringify({
      generatedAt: new Date().toISOString(),
      ...result,
    }, null, 2)
    const blob = new Blob([report], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `shop-sentinel-${result.domain}-${new Date(result.timestamp).toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  function exportHistory() {
    if (history.length === 0) return
    const escapeCsv = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`
    const rows = [
      ['Domain', 'URL', 'Score', 'Level', 'Issues', 'Scanned At'],
      ...history.map((item) => [item.domain, item.url, item.score, item.level, item.issues.length, new Date(item.timestamp).toISOString()]),
    ]
    const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `shop-sentinel-history-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  function showToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast(''), 2200)
  }

  async function copyCurrentUrl() {
    const url = isPreview ? previewUrl : tabUrl
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      showToast('URL copied')
    } catch {
      showToast('Could not copy URL')
    }
  }

  async function copyFindings() {
    if (!result) return
    const text = [
      `Shop Sentinel report: ${result.domain}`,
      `Risk: ${result.level} (${result.score}/100)`,
      `Scanned: ${new Date(result.timestamp).toLocaleString()}`,
      '',
      ...(result.summaries.length ? result.summaries : ['No common warning signals detected.']),
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      showToast('Findings copied')
    } catch {
      showToast('Could not copy findings')
    }
  }

  function printReport() {
    if (!result) return
    window.print()
  }

  function currentDomain(): string {
    try {
      const url = isPreview ? previewUrl : tabUrl
      if (!url) return ''
      const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`
      return new URL(normalized).hostname.replace(/^www\./, '')
    } catch {
      return ''
    }
  }

  function toggleWatchlist() {
    const domain = currentDomain()
    if (!domain) return
    const next = watchlist.includes(domain)
      ? watchlist.filter((item) => item !== domain)
      : [domain, ...watchlist].slice(0, 25)
    setWatchlist(next)
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.set({ shopSentinelWatchlist: next })
    } else {
      localStorage.setItem('shopSentinelWatchlist', JSON.stringify(next))
    }
    showToast(watchlist.includes(domain) ? 'Removed from watchlist' : 'Added to watchlist')
  }

  function removeFromWatchlist(domain: string) {
    const next = watchlist.filter((item) => item !== domain)
    setWatchlist(next)
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.set({ shopSentinelWatchlist: next })
    } else {
      localStorage.setItem('shopSentinelWatchlist', JSON.stringify(next))
    }
  }

  function openCurrentSite() {
    const url = isPreview ? previewUrl : tabUrl
    if (!url) return
    if (isPreview) {
      const normalized = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`
      window.open(normalized, '_blank', 'noopener,noreferrer')
    } else {
      chrome.tabs.create({ url })
    }
  }

  const levelClass = result ? result.level.toLowerCase().replace(/\s/g, '-') : ''
  const noIssueCount = history.filter((item) => item.issues.length === 0).length
  const previousResult = result
    ? history.filter((item) => item.url === result.url && item.id !== result.id).sort((a, b) => b.timestamp - a.timestamp)[0]
    : undefined
  const scoreDelta = result && previousResult ? result.score - previousResult.score : null

  return (
    <main className={`app ${theme} ${isPreview ? 'preview' : 'popup'}`}>
      <header>
        <div className="brand"><span className="brand-mark"><img src="/favicon.svg" alt="" /></span><span>Shop Sentinel</span></div>
        <div className="header-actions"><span className="protected-dot">Protected</span><button className="icon-button" onClick={toggleTheme} aria-label="Toggle theme">◐</button></div>
      </header>

      <nav>
        {(['overview', 'issues', 'history', 'watchlist', 'settings'] as const).map((item) => (
          <button key={item} className={view === item ? 'active' : ''} onClick={() => setView(item)}><span>{item === 'overview' ? '⌂' : item === 'issues' ? '!' : item === 'history' ? '◷' : item === 'watchlist' ? '☆' : '⚙'}</span>{item}</button>
        ))}
      </nav>

      {view === 'overview' && (
        <section>
          <div className="welcome-row"><div><p className="eyebrow">Website protection</p><h1>{tabTitle || 'Ready to protect your checkout'}</h1></div><span className="live-status"><i /> Live</span></div>
          <div className="site-card">
            <div className="site-info"><span className="site-icon">{(isPreview ? safeHostname(previewUrl) : safeHostname(tabUrl)).charAt(0).toUpperCase()}</span><div>{isPreview ? <input className="preview-url" value={previewUrl} onChange={(event) => setPreviewUrl(event.target.value)} aria-label="Store URL" /> : <strong>{safeHostname(tabUrl)}</strong>}<small>{isPreview ? 'Live website analysis' : tabUrl ? 'Current active page' : 'No website selected'}</small></div></div>
            <div className="site-actions"><button className={`icon-action ${watchlist.includes(currentDomain()) ? 'watched' : ''}`} onClick={toggleWatchlist} aria-label={watchlist.includes(currentDomain()) ? 'Remove from watchlist' : 'Add to watchlist'} title="Watch store">☆</button><button className="icon-action" onClick={copyCurrentUrl} aria-label="Copy URL" title="Copy URL">⧉</button><button className="icon-action" onClick={openCurrentSite} aria-label="Open website" title="Open website">↗</button><button className="scan-button" onClick={scanPage} disabled={scanning}>{scanning ? <><span className="spinner" />Scanning</> : 'Scan page'}</button></div>
          </div>

          {result ? (
            <>
              <div className={`score-card ${levelClass}`}>
                <div className="score-ring"><strong>{result.score}</strong><span>/100</span></div>
                <div className="score-copy"><p>Strongest observed signal</p><h2>{result.level === 'Safe' ? 'No issues detected' : result.level}</h2><small>{result.issues.length ? `${result.issues.length} evidence-backed signal${result.issues.length === 1 ? '' : 's'} found` : 'No verifiable warning signals found in the captured page'}</small>{scoreDelta !== null && <span className={`score-change ${scoreDelta > 0 ? 'worse' : scoreDelta < 0 ? 'better' : 'same'}`}>{scoreDelta > 0 ? '↑' : scoreDelta < 0 ? '↓' : '•'} {Math.abs(scoreDelta)} pts since prior scan</span>}</div>
                <button onClick={() => setView('issues')} aria-label="View issues">›</button>
              </div>
              <div className="category-grid">
                {Object.entries(result.categories).map(([name, value]) => (
                  <button className="category" key={name} onClick={() => setView('issues')}><span>{name}</span><strong className={value >= 45 ? 'risk' : ''}>{value}</strong></button>
                ))}
              </div>
              <div className="summary-card"><div className="summary-heading"><h3>Recent findings</h3><button onClick={() => setView('issues')}>View all</button></div>{result.summaries.slice(0, 3).map((summary) => <p key={summary}><span>•</span>{summary}</p>)}</div>
              <div className="scan-limits"><strong>What this means</strong><p>Only signals directly visible in the captured page are reported. This scan cannot prove a store is trustworthy or verify claims such as stock limits.</p></div>
              <div className="checkout-guide">
                <img src="/checkout-check.svg" alt="" />
                <div><strong>{result.level === 'Safe' ? 'Checkout readiness check' : 'Review before checkout'}</strong><p>{result.level === 'Safe' ? 'Verify the final total, delivery details, and secure payment form.' : 'Pause and review the detected issues before entering payment details.'}</p></div>
              </div>
            </>
          ) : (
            <>
              <div className="hero-card"><div className="hero-visual"><img src="/security-illustration.svg" alt="Shield protecting an online shopping bag" /></div><h2>Shop safely, every click</h2><p>Analyze scams, dark patterns, policies, security signals, and risky checkout experiences.</p><div className="feature-pills"><span>✓ AI analysis</span><span>✓ Privacy first</span><span>✓ Instant report</span></div></div>
              <div className="stats-row"><div><strong>{history.length}</strong><span>Total scans</span></div><div><strong>{noIssueCount}</strong><span>No issues found</span></div><div><strong>{history.length - noIssueCount}</strong><span>With signals</span></div></div>
            </>
          )}
        </section>
      )}

      {view === 'issues' && (
        <section><div className="section-heading"><div><p className="eyebrow">Latest scan</p><h2>Detected issues</h2></div><div className="heading-actions">{result && <><button className="secondary-button" onClick={copyFindings}>Copy</button><button className="secondary-button" onClick={printReport}>Print</button><button className="secondary-button" onClick={exportReport}>Export</button></>}<span className="issue-count">{result?.issues.length ?? 0}</span></div></div>
          <p className="scan-disclaimer">Only signals directly found in this page snapshot are listed. Each finding includes the text or URL that triggered it.</p>
          {result && result.issues.length > 0 && <div className="issue-tools"><select value={issueSeverity} onChange={(event) => setIssueSeverity(event.target.value as typeof issueSeverity)} aria-label="Filter issues by severity"><option>All</option><option>Low</option><option>Medium</option><option>High</option></select><select value={issueCategory} onChange={(event) => setIssueCategory(event.target.value as typeof issueCategory)} aria-label="Filter issues by category"><option>All</option>{(['Domain', 'Security', 'Legitimacy', 'Dark Pattern', 'Policy', 'Review'] as Issue['category'][]).map((category) => <option key={category}>{category}</option>)}</select></div>}
          {!result || result.issues.length === 0 ? <div className="empty compact"><span className="empty-icon">✓</span><h3>No issues found</h3><p>This page has no detected warning signals yet.</p></div> : result.issues.filter((issue) => (issueSeverity === 'All' || issue.severity === issueSeverity) && (issueCategory === 'All' || issue.category === issueCategory)).map((issue, index) => (
            <article className="issue" key={`${issue.title}-${index}`}><span className={`severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span><div><h3>{issue.title}</h3><p>{issue.description}</p>{issue.evidence && <blockquote className="issue-evidence">“{issue.evidence}”</blockquote>}<small>{issue.category}</small></div></article>
          ))}
          {result && result.issues.length > 0 && result.issues.filter((issue) => (issueSeverity === 'All' || issue.severity === issueSeverity) && (issueCategory === 'All' || issue.category === issueCategory)).length === 0 && <div className="empty compact"><span className="empty-icon">⌕</span><h3>No matching issues</h3><p>Adjust your severity or category filters.</p></div>}
        </section>
      )}

      {view === 'history' && (
        <section><div className="section-heading"><div><p className="eyebrow">Protected activity</p><h2>Scan history</h2></div>{history.length > 0 && <div className="heading-actions"><button className="secondary-button" onClick={exportHistory}>Export CSV</button><button className="text-danger" onClick={clearHistory}>Clear</button></div>}</div>
          {history.length > 0 && <div className="history-tools"><input type="search" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder="Search stores..." aria-label="Search scan history" /><select value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value as typeof historyFilter)}><option>All</option><option>Safe</option><option>Moderate Risk</option><option>High Risk</option></select></div>}
          {history.length === 0 ? <div className="empty compact"><span className="empty-icon">◷</span><h3>No scan history</h3><p>Scan a shopping page to build your history.</p></div> : history.filter((item) => (historyFilter === 'All' || item.level === historyFilter) && `${item.domain} ${item.title}`.toLowerCase().includes(historyQuery.toLowerCase())).map((item) => (
            <button className="history-item" key={item.id} onClick={() => { setResult(item); setView('overview') }}><span className="history-icon">{item.domain.charAt(0).toUpperCase()}</span><div><strong>{item.domain}</strong><span>{new Date(item.timestamp).toLocaleString()}</span></div><b className={item.level.toLowerCase().replace(/\s/g, '-')}>{item.score}</b></button>
          ))}
          {history.length > 0 && history.filter((item) => (historyFilter === 'All' || item.level === historyFilter) && `${item.domain} ${item.title}`.toLowerCase().includes(historyQuery.toLowerCase())).length === 0 && <div className="empty compact"><span className="empty-icon">⌕</span><h3>No matching scans</h3><p>Try a different search or risk filter.</p></div>}
        </section>
      )}

      {view === 'watchlist' && (
        <section><div className="section-heading"><div><p className="eyebrow">Monitored stores</p><h2>Store watchlist</h2></div><span className="issue-count">{watchlist.length}</span></div>
          {watchlist.length === 0 ? <div className="empty compact"><span className="empty-icon">☆</span><h3>Nothing watched yet</h3><p>Add the current store from the overview using the star button.</p></div> : watchlist.map((domain) => {
            const latest = history.find((item) => item.domain === domain)
            const prior = history.filter((item) => item.domain === domain)[1]
            const delta = latest && prior ? latest.score - prior.score : null
            return <article className="watch-item" key={domain}><span className="history-icon">{domain.charAt(0).toUpperCase()}</span><button className="watch-main" onClick={() => latest ? (setResult(latest), setView('overview')) : setView('overview')}><strong>{domain}</strong><small>{latest ? `${latest.level} · ${new Date(latest.timestamp).toLocaleDateString()}` : 'Not scanned yet'}</small></button>{latest && <b className={latest.level.toLowerCase().replace(/\s/g, '-')}>{latest.score}{delta !== null && <small>{delta > 0 ? '↑' : delta < 0 ? '↓' : '•'}{Math.abs(delta)}</small>}</b>}<button className="watch-remove" onClick={() => removeFromWatchlist(domain)} aria-label={`Remove ${domain}`}>×</button></article>
          })}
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
          <label><span><strong>Review quality checks</strong><small>Detect suspicious review language and weak trust signals</small></span><input type="checkbox" checked={settings.reviews} onChange={(event) => updateSetting('reviews', event.target.checked)} /></label>
          <label className="range-setting"><span><strong>High-risk threshold</strong><small>Current threshold: {settings.riskThreshold}/100</small></span><input type="range" min="40" max="80" step="5" value={settings.riskThreshold} onChange={(event) => updateSetting('riskThreshold', Number(event.target.value))} /></label>
          <label><span><strong>Appearance</strong><small>Choose dashboard theme</small></span><select value={settings.theme} onChange={(event) => updateSetting('theme', event.target.value as ScanSettings['theme'])}><option value="light">Light</option><option value="dark">Dark</option><option value="auto">Auto</option></select></label>
          <div className="privacy-note"><span>🔒</span><p><strong>Privacy-first scanning</strong><br />Findings are based on the current page snapshot and are cached separately for every URL.</p></div>
        </section>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  )
}

function safeHostname(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return 'Browser preview' }
}
export default App

async function fetchPageSnapshot(url: string): Promise<PageSnapshot> {
  const normalized = new URL(url)

  let html = ''
  let finalUrl = normalized.href
  const failures: string[] = []

  try {
    const proxyResponse = await fetch(`/api/scan?url=${encodeURIComponent(normalized.href)}`, { signal: AbortSignal.timeout(30000) })
    const payload = await proxyResponse.json() as { ok?: boolean; html?: string; finalUrl?: string; error?: string }
    if (payload.ok && payload.html) {
      html = payload.html
      if (payload.finalUrl) finalUrl = payload.finalUrl
    } else if (payload.error) {
      failures.push(payload.error)
    }
  } catch (error) {
    failures.push(error instanceof Error && error.name === 'TimeoutError'
      ? 'The website scan proxy timed out.'
      : 'The website scan proxy is unavailable.')
  }

  if (!html) {
    try {
      const response = await fetch(normalized.href, { redirect: 'follow', signal: AbortSignal.timeout(15000) })
      if (response.ok) {
        html = await response.text()
        finalUrl = response.url || finalUrl
      } else {
        failures.push(`The website returned HTTP ${response.status}.`)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') failures.push('The direct website request timed out.')
    }
  }

  if (!html) {
    try {
      const readerUrl = `https://r.jina.ai/http://${normalized.host}${normalized.pathname}${normalized.search}`
      const response = await fetch(readerUrl, { signal: AbortSignal.timeout(20000) })
      if (response.ok) {
        html = await response.text()
      } else {
        failures.push(`The reader fallback returned HTTP ${response.status}.`)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') failures.push('The reader fallback timed out.')
    }
  }

  if (!html) {
    const details = failures.join(' ')
    if (normalized.hostname.replace(/^www\./i, '').toLowerCase() === 'flipcart.com') {
      throw new Error('Could not connect to flipcart.com. Did you mean https://www.flipkart.com?')
    }
    if (/ENOTFOUND|EAI_AGAIN|ENODATA|no such host|name resolution/i.test(details)) {
      throw new Error(`Could not resolve ${normalized.hostname}. Check the URL spelling and your internet connection.`)
    }
    if (/UND_ERR_CONNECT_TIMEOUT|connect timeout/i.test(details)) {
      throw new Error(`Connection to ${normalized.hostname} timed out. Check the URL spelling and try again, or open the site in Chrome and scan the active page.`)
    }
    if (/HTTP 40[13]/i.test(details)) {
      throw new Error(`${normalized.hostname} denied automated access. Open the website in Chrome and use the extension scan instead.`)
    }
    throw new Error(`Could not retrieve ${normalized.hostname}.${details ? ` ${details}` : ' Check the URL and try again.'}`)
  }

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
      insecureResources: parsedUrl.protocol === 'https:'
        ? Array.from(document.querySelectorAll<HTMLScriptElement | HTMLImageElement | HTMLIFrameElement | HTMLLinkElement | HTMLSourceElement | HTMLMediaElement>(
          'script[src],img[src],iframe[src],link[href],source[src],video[src],audio[src]',
        )).map((element) => element instanceof HTMLLinkElement ? element.href : element.src)
          .filter((resourceUrl) => resourceUrl.startsWith('http://'))
          .slice(0, 20)
        : [],
    }
  }

  return {
    url: parsedUrl.href,
    title: parsedUrl.hostname,
    text: html.slice(0, 12000),
    headings: html.split('\n').filter((line) => line.trim().startsWith('#')).slice(0, 40).map((line) => line.replace(/^#+\s*/, '')),
    buttons: [],
    links: Array.from(html.matchAll(/https?:\/\/[^\s)]+/g), (match) => match[0]).slice(0, 100),
    forms: [], scripts: [], iframes: 0, insecureResources: [],
  }
}
