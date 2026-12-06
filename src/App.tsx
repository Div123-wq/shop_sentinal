import { useEffect, useState, type FormEvent } from 'react'
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
} from '@firebase/auth'
import { ANALYSIS_VERSION, analyzePage } from './analysis'
import type { AssistantContext, AssistantMessage } from './assistant'
import { firebaseAuth } from './firebase'
import { prioritizePageLinks } from './page-links'
import { collectReviewTexts } from './page-observations'
import type { Issue, PageSnapshot, ProductAssessment, ProductSnapshot, ReviewAssessment, ReviewTextSnapshot, ScanResult, ScanSettings } from './types'
import './App.css'

const featuredStores = [
  { name: 'Amazon', hostname: 'amazon.com', url: 'https://www.amazon.com/', mark: 'a', color: '#b96b00', background: '#fff3df' },
  { name: 'Flipkart', hostname: 'flipkart.com', url: 'https://www.flipkart.com/', mark: 'f', color: '#1769d2', background: '#eaf2ff' },
  { name: 'Meesho', hostname: 'meesho.com', url: 'https://www.meesho.com/', mark: 'm', color: '#a82079', background: '#fceafa' },
  { name: 'Myntra', hostname: 'myntra.com', url: 'https://www.myntra.com/', mark: 'M', color: '#db2b68', background: '#fff0f5' },
  { name: 'AJIO', hostname: 'ajio.com', url: 'https://www.ajio.com/', mark: 'A', color: '#234b43', background: '#e9f4f0' },
  { name: 'Nykaa', hostname: 'nykaa.com', url: 'https://www.nykaa.com/', mark: 'N', color: '#d52e83', background: '#fff0f8' },
  { name: 'BigBasket', hostname: 'bigbasket.com', url: 'https://www.bigbasket.com/', mark: 'B', color: '#548b24', background: '#f0f8e9' },
  { name: 'Blinkit', hostname: 'blinkit.com', url: 'https://blinkit.com/', mark: 'B', color: '#d5a500', background: '#fff9dc' },
  { name: 'Zepto', hostname: 'zepto.com', url: 'https://www.zepto.com/', mark: 'Z', color: '#6b3bc4', background: '#f3edff' },
  { name: 'Instacart', hostname: 'instacart.com', url: 'https://www.instacart.com/', mark: 'I', color: '#13804a', background: '#e8f7ef' },
]

function App() {
  const isPreview = typeof chrome === 'undefined' || !chrome.tabs
  const [result, setResult] = useState<ScanResult | null>(null)
  const [assistantReviews, setAssistantReviews] = useState<ReviewTextSnapshot[]>([])
  const [history, setHistory] = useState<ScanResult[]>([])
  const [scanning, setScanning] = useState(false)
  const [tabUrl, setTabUrl] = useState('')
  const [tabTitle, setTabTitle] = useState('')
  const [view, setView] = useState<'home' | 'learn' | 'login' | 'signup' | 'overview' | 'issues' | 'history' | 'watchlist' | 'settings'>(isPreview ? 'home' : 'overview')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyFilter, setHistoryFilter] = useState<'All' | ScanResult['level']>('All')
  const [issueSeverity, setIssueSeverity] = useState<'All' | 'Low' | 'Medium' | 'High'>('All')
  const [issueCategory, setIssueCategory] = useState<'All' | Issue['category']>('All')
  const [toast, setToast] = useState('')
  const [watchlist, setWatchlist] = useState<string[]>([])
  const [previewUrl, setPreviewUrl] = useState('https://example-shop.com')
  const [authUser, setAuthUser] = useState<{ name: string; email: string } | null>(null)
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '', confirmation: '' })
  const [authError, setAuthError] = useState('')
  const [settings, setSettings] = useState<ScanSettings>({ notifications: true, autoScan: false, security: true, riskThreshold: 60, theme: 'light' })

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs) {
      const refreshTab = () => chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        setTabUrl(tab.url ?? '')
        setTabTitle(tab.title ?? '')
        setResult(null)
        setAssistantReviews([])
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
          ? stored.shopSentinelHistory.filter(isScanResult)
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
        ? savedHistory.filter(isScanResult)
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

  useEffect(() => {
    if (!firebaseAuth) return
    return onAuthStateChanged(firebaseAuth, (user) => {
      setAuthUser(user ? { name: user.displayName || user.email?.split('@')[0] || 'Shopper', email: user.email ?? '' } : null)
    })
  }, [])

  async function scanPage(targetUrl?: string) {
    setScanning(true)
    try {
      if (typeof chrome === 'undefined' || !chrome.tabs) {
        const liveUrl = normalizeStoreUrl(targetUrl ?? previewUrl)
        setPreviewUrl(liveUrl)
        if (result?.url !== liveUrl) {
          setResult(null)
          setAssistantReviews([])
        }
        const livePage = await fetchPageSnapshot(liveUrl)
        const scan = analyzePage(livePage, settings)
        setAssistantReviews(livePage.reviewTexts ?? [])
        setResult(scan)
        setHistory((current) => {
          const nextHistory = [scan, ...current.filter((item) => item.url !== scan.url)].slice(0, 100)
          localStorage.setItem('shopSentinelHistory', JSON.stringify(nextHistory))
          return nextHistory
        })
        return
      }

      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      if (tab.id === undefined || !tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) {
        throw new Error('Open a regular shopping website before scanning.')
      }
      await waitForTabToFinishLoading(tab.id)
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
      let response: { data: PageSnapshot } | undefined
      try {
        response = await chrome.tabs.sendMessage(tab.id, { type: 'COLLECT_PAGE_CURRENT' })
      } catch {
        response = undefined
      }
      if (!response?.data) throw new Error('The active page did not return scan data. Reload the product page and try again; some browser or store pages block extension access.')
      const scan = analyzePage(response.data, settings)
      setAssistantReviews(response.data.reviewTexts ?? [])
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

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (view === 'signup' && authForm.password !== authForm.confirmation) {
      setAuthError('Your passwords do not match.')
      return
    }
    if (!firebaseAuth) {
      setAuthError('Authentication is not configured. Add your Firebase web app settings to .env.local.')
      return
    }

    const email = authForm.email.trim()
    try {
      if (view === 'signup') {
        const name = authForm.name.trim()
        const { user } = await createUserWithEmailAndPassword(firebaseAuth, email, authForm.password)
        if (name) await updateProfile(user, { displayName: name })
        setAuthUser({ name: name || email.split('@')[0], email })
      } else {
        const { user } = await signInWithEmailAndPassword(firebaseAuth, email, authForm.password)
        setAuthUser({ name: user.displayName || email.split('@')[0], email })
      }
      setAuthForm({ name: '', email: '', password: '', confirmation: '' })
      setAuthError('')
      setView('overview')
      showToast('Signed in successfully')
    } catch (error) {
      setAuthError(firebaseAuthErrorMessage(error))
    }
  }

  async function signInWithGoogle() {
    if (!firebaseAuth) {
      setAuthError('Google sign-in is not configured. Add your Firebase web app settings to .env.local.')
      return
    }
    try {
      const { user } = await signInWithPopup(firebaseAuth, new GoogleAuthProvider())
      setAuthUser({ name: user.displayName || user.email?.split('@')[0] || 'Shopper', email: user.email ?? '' })
      setAuthError('')
      setView('overview')
      showToast('Signed in with Google')
    } catch (error) {
      setAuthError(firebaseAuthErrorMessage(error))
    }
  }

  async function signOut() {
    if (!firebaseAuth) return
    try {
      await firebaseSignOut(firebaseAuth)
      setAuthUser(null)
      setView(isPreview ? 'home' : 'overview')
    } catch (error) {
      showToast(firebaseAuthErrorMessage(error))
    }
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
      `Page: ${result.title || 'Untitled page'}`,
      `URL: ${result.url}`,
      `Observed risk: ${result.level} (${result.score}/100)`,
      `Scanned: ${new Date(result.timestamp).toLocaleString()}`,
      `Findings: ${result.issues.length}`,
      `Customer review excerpts analyzed: ${result.reviewAssessment?.capturedCount ?? 'not recorded'}`,
      `Product listings detected: ${result.productAssessment?.total ?? 'not available'}`,
      `Listings with explicit warning wording: ${result.productAssessment?.warningCount ?? 'not available'}`,
      `Listings with no flagged wording: ${result.productAssessment ? result.productAssessment.total - result.productAssessment.warningCount : 'not available'}`,
      ...(result.productAssessment?.ratedCount ? [
        `Product ratings captured: ${result.productAssessment.ratedCount}`,
        `Ratings above 4/5: ${result.productAssessment.goodRatingCount}; 3–4/5: ${result.productAssessment.mixedRatingCount}; below 3/5: ${result.productAssessment.lowRatingCount}`,
      ] : []),
      'Product wording is not proof of authenticity or fraud.',
      ...(result.productAssessment?.products.filter((product) => product.warningText).map((product) =>       `Potential warning: ${product.name} — ${product.warningText}`) ?? []),
      '',
      'Scope: Read-only review of one page snapshot. No site crawling, form submission, sign-in, exploit testing, or business-claim verification.',
      'The score is heuristic and is not a security certification or guarantee of safety.',
      '',
      ...(result.issues.length
        ? result.issues.map((issue) => `${issue.severity} — ${issue.category}: ${issue.title}\n${issue.description}${issue.location ? `\nFound in: ${issue.location}` : ''}${issue.sourceUrl ? `\nListing: ${issue.sourceUrl}` : ''}${issue.evidence ? `\nEvidence: ${issue.evidence}` : ''}\nSuggested next step: ${recommendationForIssue(issue)}`)
        : ['No verifiable warning signals were detected in the captured page content.']),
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
      return new URL(normalizeStoreUrl(url)).hostname.replace(/^www\./, '')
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
      const normalized = normalizeStoreUrl(url)
      window.open(normalized, '_blank', 'noopener,noreferrer')
    } else {
      chrome.tabs.create({ url })
    }
  }

  const levelClass = result ? result.level.toLowerCase().replace(/\s/g, '-') : ''
  const noIssueCount = history.filter((item) => item.issues.length === 0).length
  const previousResult = result
    ? history.filter((item) => item.analysisVersion === ANALYSIS_VERSION && item.url === result.url && item.id !== result.id).sort((a, b) => b.timestamp - a.timestamp)[0]
    : undefined
  const scoreDelta = result && previousResult ? result.score - previousResult.score : null
  const severityCounts = result ? {
    High: result.issues.filter((issue) => issue.severity === 'High').length,
    Medium: result.issues.filter((issue) => issue.severity === 'Medium').length,
    Low: result.issues.filter((issue) => issue.severity === 'Low').length,
  } : null

  return (
    <main className={`app ${theme} ${isPreview ? 'preview' : 'popup'}`}>
      <header>
        <button className="brand brand-link" onClick={() => setView(isPreview ? 'home' : 'overview')}><span className="brand-mark"><img src="/favicon.svg" alt="" /></span><span>Shop Sentinel</span></button>
        {isPreview && <div className="marketing-nav"><button onClick={() => setView('home')}>Home</button><button onClick={() => setView('learn')}>Safety guide</button></div>}
        <div className="header-actions">
          <span className="protected-dot">{authUser ? `Hi, ${authUser.name}` : isPreview ? 'Privacy first' : 'Protected'}</span>
          {isPreview && (authUser
            ? <><button className="header-link" onClick={() => setView('overview')}>Dashboard</button><button className="header-link" onClick={signOut}>Sign out</button></>
            : <><button className="header-link" onClick={() => { setAuthError(''); setView('login') }}>Sign in</button><button className="header-signup" onClick={() => { setAuthError(''); setView('signup') }}>Get started</button></>)}
          <button className="icon-button" onClick={toggleTheme} aria-label="Toggle theme">◐</button>
        </div>
      </header>

      {(!isPreview || ['overview', 'issues', 'history', 'watchlist', 'settings'].includes(view)) && <nav>
        {(['overview', 'issues', 'history', 'watchlist', 'settings'] as const).map((item) => (
          <button key={item} className={view === item ? 'active' : ''} onClick={() => setView(item)}><span>{item === 'overview' ? '⌂' : item === 'issues' ? '!' : item === 'history' ? '◷' : item === 'watchlist' ? '☆' : '⚙'}</span>{item}</button>
        ))}
      </nav>}

      {view === 'home' && (
        <section className="marketing-home">
          <div className="marketing-hero">
            <div className="marketing-copy">
              <span className="marketing-kicker"><span /> A little more confidence at checkout</span>
              <h1>Shop online.<br /><span>Stay one step safer.</span></h1>
              <p>Get a clearer view of a store’s visible safety signals before you share your details or place an order.</p>
              <div className="marketing-actions">
                <button className="marketing-primary" onClick={() => setView('overview')}>Try a store scan <span>→</span></button>
                <button className="marketing-secondary" onClick={() => setView('learn')}>Explore the safety guide</button>
              </div>
              <div className="marketing-proof"><span className="proof-check">✓</span> No account needed to try a scan <i /> Your scan history stays on this device</div>
            </div>
            <div className="marketing-art">
              <img src="/shop-safety-hero.svg" alt="Illustration of an online shopping bag protected by a shield" />
              <div className="art-note art-note-top"><span>✓</span><div><strong>Safer choices</strong><small>One check at a time</small></div></div>
              <div className="art-note art-note-bottom"><span className="art-sparkle">✦</span><div><strong>Look before you leap</strong><small>Know what to review</small></div></div>
            </div>
          </div>
          <div className="marketing-highlights">
            <div><strong>01</strong><span>Check visible store signals</span></div>
            <div><strong>02</strong><span>Understand what stands out</span></div>
            <div><strong>03</strong><span>Choose your next step</span></div>
          </div>
          <div className="marketing-section">
            <div className="marketing-section-heading"><span className="marketing-kicker">A calmer way to shop</span><h2>Helpful checks, without the guesswork.</h2><p>Shop Sentinel brings common warning signs together so you can make a more informed choice.</p></div>
            <div className="feature-cards">
              <article className="feature-card"><div className="feature-art"><img src="/store-scan.svg" alt="" /></div><span className="feature-number">01 / STORE CHECK</span><h3>Inspect observable page signals</h3><p>Review connection, domain, and urgency signals captured from the active page.</p></article>
              <article className="feature-card"><div className="feature-art lavender"><img src="/payment-shield.svg" alt="" /></div><span className="feature-number">02 / CHECKOUT CARE</span><h3>Notice pressure tactics</h3><p>Spot urgency language and checkout details worth a closer look.</p></article>
              <article className="feature-card"><div className="feature-art peach"><img src="/risk-signals.svg" alt="" /></div><span className="feature-number">03 / YOUR CALL</span><h3>Keep your options open</h3><p>See the evidence behind each signal and decide what feels right for you.</p></article>
            </div>
          </div>
          <div className="marketing-bottom-cta"><div><span className="marketing-kicker">Ready when you are</span><h2>Take a closer look at your next store.</h2><p>Start with a quick scan, then explore the details at your own pace.</p></div><button className="marketing-primary" onClick={() => setView('overview')}>Open the scanner <span>→</span></button></div>
          <footer className="marketing-footer"><span>© Shop Sentinel</span><button onClick={() => setView('learn')}>Shopping safety guide</button><span>Informational signals only — not a guarantee of store safety.</span></footer>
        </section>
      )}

      {view === 'learn' && (
        <section className="guide-page">
          <div className="guide-intro"><span className="marketing-kicker">The Shop Sentinel guide</span><h1>Shop with a little more clarity.</h1><p>A few thoughtful checks can help you understand what a store is showing you—and what it isn’t.</p><button className="marketing-primary" onClick={() => setView('overview')}>Try a store scan <span>→</span></button></div>
          <div className="guide-grid">
            <article className="guide-card"><img src="/store-scan.svg" alt="" /><span>01</span><h2>Check the basics</h2><p>Before buying, verify contact details and read return and delivery terms. The scanner only checks the current page; missing information there is not proof it is absent from the whole site.</p></article>
            <article className="guide-card"><img src="/risk-signals.svg" alt="" /><span>02</span><h2>Read the page carefully</h2><p>Be wary of intense countdowns, unusually high-pressure language, or costs that only appear late in checkout. Take time to verify the final total.</p></article>
            <article className="guide-card"><img src="/payment-shield.svg" alt="" /><span>03</span><h2>Protect your information</h2><p>Use payment methods with buyer protections when available, avoid sharing unnecessary details, and contact your bank if a payment seems unfamiliar.</p></article>
          </div>
          <div className="guide-disclaimer"><span>ⓘ</span><p><strong>What a scan can—and can’t—tell you</strong><br />Shop Sentinel reports signals visible in a page snapshot. A low-risk result cannot prove a store is legitimate, and a warning signal alone does not establish fraud. Use your judgment and verify important claims independently.</p></div>
          <button className="guide-back" onClick={() => setView('home')}>← Back to Shop Sentinel</button>
        </section>
      )}

      {(view === 'login' || view === 'signup') && (
        <section className="auth-page">
          <div className="auth-card">
            <div className="auth-illustration"><img src="/shop-safety-hero.svg" alt="" /><span>Shop mindfully. Feel more informed.</span></div>
            <div className="auth-content">
              <span className="marketing-kicker">{view === 'signup' ? 'Create account' : 'Welcome back'}</span>
              <h1>{view === 'signup' ? 'Create your account' : 'Sign in to your account'}</h1>
              <p className="auth-subtitle">{view === 'signup' ? 'Create an account with your email or Google.' : 'Sign in with your email or Google account.'}</p>
              <form className="auth-form" onSubmit={submitAuth}>
                {view === 'signup' && <label>Your name<input autoComplete="name" value={authForm.name} onChange={(event) => setAuthForm({ ...authForm, name: event.target.value })} placeholder="Alex Shopper" required /></label>}
                <label>Email address<input type="email" autoComplete="email" value={authForm.email} onChange={(event) => setAuthForm({ ...authForm, email: event.target.value })} placeholder="you@example.com" required /></label>
                <label>Password<input type="password" autoComplete={view === 'signup' ? 'new-password' : 'current-password'} value={authForm.password} onChange={(event) => setAuthForm({ ...authForm, password: event.target.value })} placeholder="At least 8 characters" minLength={8} required /></label>
                {view === 'signup' && <label>Confirm password<input type="password" autoComplete="new-password" value={authForm.confirmation} onChange={(event) => setAuthForm({ ...authForm, confirmation: event.target.value })} placeholder="Enter your password again" minLength={8} required /></label>}
                {authError && <p className="auth-error" role="alert">{authError}</p>}
                <button className="marketing-primary auth-submit" type="submit">{view === 'signup' ? 'Create account' : 'Sign in'} <span>→</span></button>
              </form>
              <div className="auth-divider"><span>or</span></div>
              <button className="google-signin" type="button" onClick={signInWithGoogle}><span className="google-mark" aria-hidden="true">G</span>Continue with Google</button>
              <p className="auth-switch">{view === 'signup' ? 'Already have an account?' : 'New to Shop Sentinel?'} <button onClick={() => { setAuthError(''); setView(view === 'signup' ? 'login' : 'signup') }}>{view === 'signup' ? 'Sign in' : 'Create an account'}</button></p>
            </div>
          </div>
        </section>
      )}

      {view === 'overview' && (
        <section>
          <div className="welcome-row"><div><p className="eyebrow">Website protection</p><h1>{tabTitle || 'Ready to protect your checkout'}</h1></div><span className="live-status"><i /> Live</span></div>
          <div className="site-card">
            <div className="site-info"><span className="site-icon">{(isPreview ? safeHostname(previewUrl) : safeHostname(tabUrl)).charAt(0).toUpperCase()}</span><div>{isPreview ? <input className="preview-url" value={previewUrl} onChange={(event) => setPreviewUrl(event.target.value)} aria-label="Store URL" /> : <strong>{safeHostname(tabUrl)}</strong>}<small>{isPreview ? 'Live website analysis' : tabUrl ? 'Current active page' : 'No website selected'}</small></div></div>
            <div className="site-actions"><button className={`icon-action ${watchlist.includes(currentDomain()) ? 'watched' : ''}`} onClick={toggleWatchlist} aria-label={watchlist.includes(currentDomain()) ? 'Remove from watchlist' : 'Add to watchlist'} title="Watch store">☆</button><button className="icon-action" onClick={copyCurrentUrl} aria-label="Copy URL" title="Copy URL">⧉</button><button className="icon-action" onClick={openCurrentSite} aria-label="Open website" title="Open website">↗</button><button className="scan-button" onClick={() => void scanPage()} disabled={scanning}>{scanning ? <><span className="spinner" />Scanning</> : 'Scan page'}</button></div>
          </div>

          {isPreview && <div className="store-picker">
            <div className="store-picker-heading"><div><p className="eyebrow">Quick scan</p><h2>Popular stores</h2></div><span>One homepage per scan</span></div>
            <div className="store-picker-grid">{featuredStores.map((store) => (
              <button className="store-shortcut" key={store.name} onClick={() => void scanPage(store.url)} disabled={scanning} aria-label={`Scan ${store.name} homepage`}>
                <span className="store-shortcut-mark" style={{ color: store.color, background: store.background }} aria-hidden="true">{store.mark}</span>
                <span className="store-shortcut-copy"><strong>{store.name}</strong><small>{store.hostname}</small></span>
                <span className="store-shortcut-action">{scanning && previewUrl === store.url ? 'Scanning…' : 'Scan →'}</span>
              </button>
            ))}</div>
            <p className="store-picker-note">Scan a shopping or grocery homepage, or enter any store URL above—including a product or category page. Only the submitted page is checked.</p>
          </div>}

          {result ? (
            <>
              <div className="summary-card overview-findings">
                <div className="summary-heading"><h3>Problems found ({result.issues.length})</h3>{result.issues.length > 0 && <button onClick={() => setView('issues')}>View all</button>}</div>
                {result.issues.length === 0
                  ? <p>{!result.reviewAssessment?.complaints ? 'Review analysis was not recorded for this saved scan; run a new scan to check customer reviews.' : result.reviewAssessment.capturedCount > 0 ? 'No matching review complaint patterns were found in the captured comments.' : 'No customer review text was captured on this page, so review-based issues could not be checked.'}</p>
                  : result.issues.slice(0, 5).map((issue, index) => (
                    <article className="issue" key={`overview-${issue.title}-${index}`}>
                      <span className={`severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span>
                      <div><h3>{issue.title}</h3><p>{issue.description}</p>{issue.location && <p className="issue-location"><strong>Found in:</strong> {issue.location}</p>}{issue.evidence && <blockquote className="issue-evidence">“{issue.evidence}”</blockquote>}<small>{issue.category}</small>{issue.sourceUrl && <a className="issue-link" href={issue.sourceUrl} target="_blank" rel="noreferrer">Open affected listing</a>}</div>
                    </article>
                  ))}
              </div>
              <ReviewCoverage assessment={result.reviewAssessment} url={result.url} />
              {result.productAssessment && result.productAssessment.ratedCount > 0 && <ProductRatingPanel assessment={result.productAssessment} />}
              <div className={`score-card ${levelClass}`}>
                <div className="score-ring"><strong>{result.score}</strong><span>/100</span></div>
                <div className="score-copy"><p>Page risk score</p><h2>{result.level}</h2><small>{result.issues.length} {result.issues.length === 1 ? 'problem' : 'problems'} found on this page</small>{scoreDelta !== null && <span className={`score-change ${scoreDelta > 0 ? 'worse' : scoreDelta < 0 ? 'better' : 'same'}`}>{scoreDelta > 0 ? '↑' : scoreDelta < 0 ? '↓' : '•'} {Math.abs(scoreDelta)} pts since prior scan</span>}</div>
                <button onClick={() => setView('issues')} aria-label="View issues">›</button>
              </div>
              <div className="category-grid">
                {Object.entries(result.categories).map(([name, value]) => (
                  <button className="category" key={name} onClick={() => setView('issues')}><span>{name}</span><strong className={value >= 45 ? 'risk' : ''}>{value}</strong></button>
                ))}
              </div>
              <div className="checkout-guide">
                <img src="/checkout-check.svg" alt="" />
                <div><strong>{result.issues.length === 0 ? 'Before checkout' : 'Review before checkout'}</strong><p>{result.issues.length === 0 ? 'Verify the final total, delivery details, and secure payment form.' : 'Pause and review the detected issues before entering payment details.'}</p></div>
              </div>
              <ScanAssistant
                key={result.id}
                context={assistantContextFor(result, assistantReviews)}
                endpoint={isPreview ? '/api/assistant' : 'http://localhost:5173/api/assistant'}
                isExtension={!isPreview}
              />
            </>
          ) : (
            <>
              <div className="hero-card"><div className="hero-visual"><img src="/security-illustration.svg" alt="Shield protecting an online shopping bag" /></div><h2>Shop with more clarity</h2><p>Review visible page signals, connection details, and store information before checkout.</p><div className="feature-pills"><span>✓ Evidence-led checks</span><span>✓ Privacy first</span><span>✓ Printable report</span></div></div>
              <div className="stats-row"><div><strong>{history.length}</strong><span>Total scans</span></div><div><strong>{noIssueCount}</strong><span>No signals detected</span></div><div><strong>{history.length - noIssueCount}</strong><span>With signals</span></div></div>
            </>
          )}
        </section>
      )}

      {view === 'issues' && (
        <section><div className="section-heading"><div><p className="eyebrow">Latest scan</p><h2>Detected issues</h2></div><div className="heading-actions">{result && <><button className="secondary-button" onClick={copyFindings}>Copy</button><button className="secondary-button" onClick={printReport}>Print</button><button className="secondary-button" onClick={exportReport}>Export</button></>}<span className="issue-count">{result?.issues.length ?? 0}</span></div></div>
          <p className="scan-disclaimer">Problems found on the scanned page, with their location and evidence. Review findings use customer comments captured from this page or its structured review data.</p>
          {result && <ReviewCoverage assessment={result.reviewAssessment} url={result.url} />}
          {result && severityCounts && (
            <article className="assessment-report">
              <div className="report-print-header"><div><strong>Shop Sentinel</strong><span>Read-only website signal assessment</span></div><small>Prepared locally from this scan record</small></div>
              <div className="report-cover">
                <div><p className="eyebrow">Assessment report</p><h2>{result.domain}</h2><p>{result.title || 'Untitled page'}</p><code>{result.url}</code></div>
                <div className={`report-score ${result.level.toLowerCase().replace(/\s/g, '-')}`}><strong>{result.score}</strong><span>/100</span><small>{result.level}</small></div>
              </div>
              <div className="report-meta">
                <div><span>Page scanned</span><strong>{new Date(result.timestamp).toLocaleString()}</strong></div>
                <div><span>Findings</span><strong>{result.issues.length}</strong></div>
                <div><span>Assessment ID</span><strong>{result.id}</strong></div>
              </div>
              <div className="report-category-block"><strong>Category observations</strong><div className="report-categories">{Object.entries(result.categories).map(([category, score]) => <div key={category}><span>{category}</span><b>{score}</b></div>)}</div></div>
              <div className="report-severity">
                <span><i className="high" />{severityCounts.High} High</span>
                <span><i className="medium" />{severityCounts.Medium} Medium</span>
                <span><i className="low" />{severityCounts.Low} Low</span>
              </div>
            </article>
          )}
          {result?.productAssessment && result.productAssessment.ratedCount > 0 && <ProductRatingPanel assessment={result.productAssessment} />}
          {result && result.issues.length > 0 && <div className="issue-tools"><select value={issueSeverity} onChange={(event) => setIssueSeverity(event.target.value as typeof issueSeverity)} aria-label="Filter issues by severity"><option>All</option><option>Low</option><option>Medium</option><option>High</option></select><select value={issueCategory} onChange={(event) => setIssueCategory(event.target.value as typeof issueCategory)} aria-label="Filter issues by category"><option>All</option>{(['Domain', 'Security', 'Legitimacy', 'Review'] as Issue['category'][]).map((category) => <option key={category}>{category}</option>)}</select></div>}
          {!result || result.issues.length === 0 ? <div className="empty compact"><span className="empty-icon">✓</span><h3>No matching issues found in the captured content</h3><p>Review coverage is shown above. A page scan cannot assess reviews that were not present in the captured page.</p></div> : result.issues.filter((issue) => (issueSeverity === 'All' || issue.severity === issueSeverity) && (issueCategory === 'All' || issue.category === issueCategory)).map((issue, index) => (
            <article className="issue visible-finding" key={`${issue.title}-${index}`}><span className={`severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span><div><h3>{issue.title}</h3><p>{issue.description}</p>{issue.location && <p className="issue-location"><strong>Found in:</strong> {issue.location}</p>}{issue.evidence && <blockquote className="issue-evidence">“{issue.evidence}”</blockquote>}<small>{issue.category}</small>{issue.sourceUrl && <p><a className="issue-link" href={issue.sourceUrl} target="_blank" rel="noreferrer">Open affected listing</a></p>}<p className="issue-recommendation"><strong>Suggested next step:</strong> {recommendationForIssue(issue)}</p></div></article>
          ))}
          {result && result.issues.length > 0 && <div className="print-findings"><h3>All findings</h3>{result.issues.map((issue, index) => (
            <article className="issue" key={`print-${issue.title}-${index}`}><span className={`severity ${issue.severity.toLowerCase()}`}>{issue.severity}</span><div><h3>{issue.title}</h3><p>{issue.description}</p>{issue.location && <p className="issue-location"><strong>Found in:</strong> {issue.location}</p>}{issue.evidence && <blockquote className="issue-evidence">“{issue.evidence}”</blockquote>}<small>{issue.category}</small>{issue.sourceUrl && <p><a className="issue-link" href={issue.sourceUrl} target="_blank" rel="noreferrer">Open affected listing</a></p>}<p className="issue-recommendation"><strong>Suggested next step:</strong> {recommendationForIssue(issue)}</p></div></article>
          ))}</div>}
          {result && result.issues.length > 0 && result.issues.filter((issue) => (issueSeverity === 'All' || issue.severity === issueSeverity) && (issueCategory === 'All' || issue.category === issueCategory)).length === 0 && <div className="empty compact filtered-empty"><span className="empty-icon">⌕</span><h3>No matching issues</h3><p>Adjust your severity or category filters.</p></div>}
        </section>
      )}

      {view === 'history' && (
        <section><div className="section-heading"><div><p className="eyebrow">Protected activity</p><h2>Scan history</h2></div>{history.length > 0 && <div className="heading-actions"><button className="secondary-button" onClick={exportHistory}>Export CSV</button><button className="text-danger" onClick={clearHistory}>Clear</button></div>}</div>
          {history.length > 0 && <div className="history-tools"><input type="search" value={historyQuery} onChange={(event) => setHistoryQuery(event.target.value)} placeholder="Search stores..." aria-label="Search scan history" /><select value={historyFilter} onChange={(event) => setHistoryFilter(event.target.value as typeof historyFilter)}><option>All</option><option>No signals detected</option><option>Low observed risk</option><option>Moderate Risk</option><option>High Risk</option></select></div>}
          {history.length === 0 ? <div className="empty compact"><span className="empty-icon">◷</span><h3>No scan history</h3><p>Scan a shopping page to build your history.</p></div> : history.filter((item) => (historyFilter === 'All' || item.level === historyFilter) && `${item.domain} ${item.title}`.toLowerCase().includes(historyQuery.toLowerCase())).map((item) => (
            <button className="history-item" key={item.id} onClick={() => { setResult(item); setAssistantReviews([]); setView('overview') }}><span className="history-icon">{item.domain.charAt(0).toUpperCase()}</span><div><strong>{item.domain}</strong><span>{new Date(item.timestamp).toLocaleString()}</span></div><b className={item.level.toLowerCase().replace(/\s/g, '-')}>{item.score}</b></button>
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
            return <article className="watch-item" key={domain}><span className="history-icon">{domain.charAt(0).toUpperCase()}</span><button className="watch-main" onClick={() => latest ? (setResult(latest), setAssistantReviews([]), setView('overview')) : setView('overview')}><strong>{domain}</strong><small>{latest ? `${latest.level} · ${new Date(latest.timestamp).toLocaleDateString()}` : 'Not scanned yet'}</small></button>{latest && <b className={latest.level.toLowerCase().replace(/\s/g, '-')}>{latest.score}{delta !== null && <small>{delta > 0 ? '↑' : delta < 0 ? '↓' : '•'}{Math.abs(delta)}</small>}</b>}<button className="watch-remove" onClick={() => removeFromWatchlist(domain)} aria-label={`Remove ${domain}`}>×</button></article>
          })}
        </section>
      )}

      {view === 'settings' && (
        <section className="settings"><div className="section-heading"><div><p className="eyebrow">Preferences</p><h2>Protection settings</h2></div></div>
          <label><span><strong>High-risk notifications</strong><small>Alert when the custom threshold is exceeded</small></span><input type="checkbox" checked={settings.notifications} onChange={(event) => updateSetting('notifications', event.target.checked)} /></label>
          <label><span><strong>Automatic page rescan</strong><small>Update findings after tab or page navigation</small></span><input type="checkbox" checked={settings.autoScan} onChange={(event) => updateSetting('autoScan', event.target.checked)} /></label>
          <label><span><strong>Security checks</strong><small>HTTPS, insecure forms, and mixed content</small></span><input type="checkbox" checked={settings.security} onChange={(event) => updateSetting('security', event.target.checked)} /></label>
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
  try { return new URL(normalizeStoreUrl(url)).hostname.replace(/^www\./, '') } catch { return 'Browser preview' }
}

function recommendationForIssue(issue: Issue): string {
  switch (issue.category) {
    case 'Domain':
      return 'Check the exact spelling against a trusted source you already know before sharing information.'
    case 'Security':
      return 'Do not enter sensitive information until the connection and any relevant form destination are secure.'
    case 'Legitimacy':
      return 'Verify the item through the brand’s official store or an authorized seller; wording alone is not proof of authenticity.'
    case 'Policy':
      return 'Read the complete return, delivery, privacy, and payment terms before ordering.'
    case 'Review':
      return 'Read the cited customer comments and check whether the same problem appears in other reviews.'
  }
}

function ProductRatingPanel({ assessment }: { assessment: ProductAssessment }) {
  const ratedProducts = assessment.products
    .filter((product) => product.ratingOutOfFive !== undefined)
    .sort((left, right) => (left.ratingOutOfFive ?? 0) - (right.ratingOutOfFive ?? 0))
    .slice(0, 5)

  return (
    <article className="product-assessment">
      <div className="product-assessment-heading">
        <div><p className="eyebrow">From this page</p><h3>Product ratings</h3></div>
        <span>{assessment.ratedCount} rated listings</span>
      </div>
      <p className="product-assessment-note">
        Average displayed rating: {assessment.averageRating?.toFixed(1) ?? '—'}/5. Above 4 is Good, 3–4 is Mixed, and below 3 is Low. Ratings and counts come from the scanned page and are not independently verified.
      </p>
      <div className="product-count-grid">
        <div className="product-count-good"><strong>{assessment.goodRatingCount}</strong><span>Good · above 4/5</span></div>
        <div className="product-count-mixed"><strong>{assessment.mixedRatingCount}</strong><span>Mixed · 3–4/5</span></div>
        <div className="product-count-warning"><strong>{assessment.lowRatingCount}</strong><span>Low · below 3/5</span></div>
      </div>
      <ul className="product-rating-list">
        {ratedProducts.map((product) => (
          <li className={`rating-${product.ratingStatus?.toLowerCase() ?? 'unknown'}`} key={product.url}>
            <strong>{product.name}</strong>
            <span>{product.ratingOutOfFive}/5{product.ratingCount !== undefined ? ` · ${product.ratingCount} ratings/reviews` : ' · count not shown'} · {product.ratingStatus}</span>
            <a href={product.url} target="_blank" rel="noreferrer">Open listing</a>
          </li>
        ))}
      </ul>
    </article>
  )
}

function assistantContextFor(result: ScanResult, reviews: ReviewTextSnapshot[]): AssistantContext {
  let url = result.url
  try {
    const parsedUrl = new URL(result.url)
    parsedUrl.username = ''
    parsedUrl.password = ''
    parsedUrl.search = ''
    parsedUrl.hash = ''
    url = parsedUrl.href
  } catch {
    url = result.url.slice(0, 2048)
  }
  const productAssessment = result.productAssessment
  return {
    url,
    title: result.title || result.domain,
    score: result.score,
    level: result.level,
    issues: result.issues.slice(0, 20).map(({ title, severity, description, evidence, location }) => ({
      title,
      severity,
      description,
      ...(evidence ? { evidence } : {}),
      ...(location ? { location } : {}),
    })),
    reviews: reviews.slice(0, 12).map(({ text, location }) => ({ text: text.slice(0, 500), location })),
    reviewCount: result.reviewAssessment?.capturedCount ?? reviews.length,
    ...(productAssessment ? {
      productSummary: `${productAssessment.total} detected listings; ${productAssessment.ratedCount} rated; ${productAssessment.lowRatingCount} rated below 3/5; ${productAssessment.warningCount} with flagged wording.`,
    } : {}),
  }
}

function ScanAssistant({ context, endpoint, isExtension }: { context: AssistantContext; endpoint: string; isExtension: boolean }) {
  const [messages, setMessages] = useState<AssistantMessage[]>([])
  const [question, setQuestion] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  async function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = question.trim()
    if (!text || sending) return

    const nextMessages = [...messages, { role: 'user' as const, text }].slice(-10)
    setMessages(nextMessages)
    setQuestion('')
    setError('')
    setSending(true)
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context, messages: nextMessages }),
        signal: AbortSignal.timeout(45000),
      })
      let payload: unknown
      try {
        payload = await response.json()
      } catch {
        throw new Error('The assistant server returned an invalid response.')
      }
      if (!payload || typeof payload !== 'object') throw new Error('The assistant returned an invalid response.')
      const responseData = payload as { ok?: boolean; answer?: string; error?: string }
      if (!response.ok || !responseData.ok || typeof responseData.answer !== 'string') {
        throw new Error(responseData.error || 'The assistant could not answer. Please try again.')
      }
      const answer = responseData.answer
      setMessages((current) => [...current, { role: 'assistant' as const, text: answer }].slice(-10))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'The assistant could not answer. Please try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <article className="scan-assistant">
      <div className="scan-assistant-heading"><div><p className="eyebrow">Gemini AI</p><h3>Ask about this scan</h3></div><span aria-hidden="true">✦</span></div>
      <p className="assistant-privacy-note">
        Your question, scan findings, page URL/title, and up to 12 captured review excerpts are sent to Google Gemini. Full page HTML is not sent.
        {isExtension && ' The extension connects to the local server at localhost:5173; add SHOP_SENTINEL_EXTENSION_ID to .env.local and restart it.'}
      </p>
      <div className="assistant-messages" role="log" aria-live="polite">
        {messages.length === 0
          ? <p className="assistant-empty">Ask for a summary of the customer complaints, help understanding a finding, or what to verify before buying.</p>
          : messages.map((message, index) => <p className={`assistant-message ${message.role}`} key={`${message.role}-${index}`}>{message.text}</p>)}
        {sending && <p className="assistant-message assistant">Reviewing this scan…</p>}
      </div>
      {error && <p className="assistant-error" role="alert">{error}</p>}
      <form className="assistant-form" onSubmit={(event) => void submitQuestion(event)}>
        <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about this page’s findings…" maxLength={1200} aria-label="Ask the AI assistant" disabled={sending} />
        <button type="submit" disabled={sending || !question.trim()}>{sending ? '…' : 'Ask'}</button>
      </form>
    </article>
  )
}

function ReviewCoverage({ assessment, url }: { assessment?: ReviewAssessment; url?: string }) {
  const complaints = assessment?.complaints
  let isReviewImageViewer = false
  try {
    isReviewImageViewer = /\/review-image-(?:fullscreen|grid)\b/i.test(new URL(url ?? '').pathname)
  } catch {
    isReviewImageViewer = false
  }
  const status = !assessment || !complaints
    ? 'Not assessed'
    : assessment.capturedCount === 0
      ? 'Not enough reviews'
      : complaints.length > 0
        ? 'Complaints found'
        : 'No complaints detected'

  return (
    <article className={`review-coverage ${status === 'Complaints found' ? 'has-complaints' : ''} ${status !== 'No complaints detected' ? 'incomplete' : ''}`}>
      <div className="review-coverage-heading">
        <strong>Product review assessment</strong>
        <span className={`review-status ${status.toLowerCase().replace(/\s+/g, '-')}`}>{status}</span>
      </div>
      {!assessment
        ? <p>Review analysis was not recorded for this saved scan. Run a new scan to assess customer reviews.</p>
        : !complaints
          ? <p>This saved scan does not include complaint analysis. Run a new scan to assess customer reviews.</p>
          : assessment.capturedCount === 0
            ? <p>{isReviewImageViewer
              ? 'This page is a review image viewer and does not expose the written review text. Return to the product’s Ratings & Reviews list and scan that page; review photos are not analyzed as text.'
              : assessment.reviewUrl
                ? 'This page has no written review text. Open its linked Ratings & Reviews page and scan that page to check customer comments.'
                : 'No review text was captured on this page. Open the product’s customer-review section and scan it to check customer comments.'}</p>
            : <p>Checked {assessment.capturedCount} review excerpt{assessment.capturedCount === 1 ? '' : 's'} captured from this page. No complaint pattern detected does not guarantee a product is safe or that every review was captured.</p>}
      {assessment?.capturedCount === 0 && assessment.reviewUrl && (
        <a className="review-page-link" href={assessment.reviewUrl} target="_blank" rel="noreferrer">Open linked Ratings & Reviews page</a>
      )}
      {complaints && complaints.length > 0 && <ul className="review-complaint-list">{complaints.map((complaint, index) => (
        <li key={`${complaint.title}-${index}`}>
          <strong>{complaint.title}</strong>
          <p>{complaint.description}</p>
          {complaint.evidence && <blockquote>“{complaint.evidence}”</blockquote>}
          {complaint.location && <small><strong>Found in:</strong> {complaint.location}</small>}
        </li>
      ))}</ul>}
    </article>
  )
}

function normalizeStoreUrl(input: string): string {
  const cleaned = input.trim().replace(/\s+(?:website|site)$/i, '')
  if (!cleaned) throw new Error('Enter a website URL before scanning.')

  const url = new URL(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS websites can be scanned.')
  if (url.username || url.password) throw new Error('Remove the username or password from the URL before scanning.')
  if (url.port) throw new Error('Only standard HTTP and HTTPS website ports can be scanned.')
  const hostname = url.hostname.toLowerCase().replace(/^www\./, '')
  if (['flipcart', 'flipcart.com', 'flipkart', 'flipkart.com'].includes(hostname)) {
    url.hostname = 'www.flipkart.com'
  }
  url.hash = ''
  return url.href
}

function isScanResult(value: unknown): value is ScanResult {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<ScanResult>
  return typeof candidate.analysisVersion === 'number'
    && typeof candidate.id === 'string'
    && typeof candidate.url === 'string'
    && typeof candidate.domain === 'string'
    && typeof candidate.score === 'number'
    && typeof candidate.timestamp === 'number'
    && Array.isArray(candidate.issues)
    && Array.isArray(candidate.summaries)
    && !!candidate.categories
    && typeof candidate.categories === 'object'
}

function firebaseAuthErrorMessage(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : ''
  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account already uses this email. Try signing in instead.'
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'That email and password combination was not recognized.'
    case 'auth/weak-password':
      return 'Choose a stronger password with at least 8 characters.'
    case 'auth/invalid-email':
      return 'Enter a valid email address.'
    case 'auth/operation-not-allowed':
      return 'Enable this sign-in method in your Firebase Authentication settings.'
    case 'auth/unauthorized-domain':
      return 'Add this site to the authorized domains in Firebase Authentication.'
    case 'auth/popup-blocked':
      return 'Allow pop-ups for this site, then try Google sign-in again.'
    case 'auth/popup-closed-by-user':
      return 'The Google sign-in window was closed before finishing.'
    default:
      return error instanceof Error ? error.message : 'Authentication failed. Please try again.'
  }
}

export default App

async function fetchPageSnapshot(url: string): Promise<PageSnapshot> {
  const normalized = new URL(url)
  let response: Response
  try {
    response = await fetch(`/api/scan?url=${encodeURIComponent(normalized.href)}`, { signal: AbortSignal.timeout(30000) })
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('The website scan timed out. Try again or open the site in Chrome and scan the active page.')
    }
    throw new Error('The local website scan service is unavailable. Restart the development server and try again.')
  }

  let payload: { ok?: boolean; html?: string; finalUrl?: string; error?: string; status?: number; truncated?: boolean }
  try {
    payload = await response.json() as typeof payload
  } catch {
    throw new Error('The local website scan service returned an invalid response.')
  }

  if (!payload.ok || !payload.html) {
    if ([401, 403, 429].includes(payload.status ?? 0)) {
      throw new Error(`${normalized.hostname} denied or rate-limited the automated request. Open the website in Chrome and use the extension to scan the active page.`)
    }
    throw new Error(payload.error ?? `Could not retrieve ${normalized.hostname}. Check the URL and try again.`)
  }

  const html = payload.html
  const finalUrl = payload.finalUrl || normalized.href
  const parsedUrl = new URL(finalUrl)
  if (html.trim().startsWith('<')) {
    const document = new DOMParser().parseFromString(html, 'text/html')
    let baseUrl = parsedUrl
    const declaredBase = document.querySelector('base[href]')?.getAttribute('href')
    if (declaredBase) {
      try {
        baseUrl = new URL(declaredBase, parsedUrl)
      } catch {
        baseUrl = parsedUrl
      }
    }
    const resolveUrl = (value: string | null): string => {
      if (!value) return ''
      try {
        return new URL(value, baseUrl).href
      } catch {
        return ''
      }
    }
    const anchors = Array.from(document.querySelectorAll('a'))
    const pageLinks = prioritizePageLinks(anchors.map((anchor) => ({
      url: resolveUrl(anchor.getAttribute('href')),
      text: anchor.textContent?.trim() || anchor.getAttribute('aria-label')?.trim() || '',
    })).filter((link) => Boolean(link.url)))
    const productCapture = collectProducts(document, baseUrl.href)
    const text = document.body?.innerText ?? document.body?.textContent ?? ''
    return {
      url: parsedUrl.href,
      title: document.title || parsedUrl.hostname,
      text: text.slice(0, 12000),
      reviewTexts: collectReviewTexts(document, parsedUrl.href),
      headings: Array.from(document.querySelectorAll('h1,h2,h3')).map((element) => element.textContent?.trim() ?? '').filter(Boolean).slice(0, 40),
      buttons: Array.from(document.querySelectorAll('button,a')).map((element) => element.textContent?.trim() ?? '').filter(Boolean).slice(0, 80),
      links: pageLinks.map((link) => link.url),
      linkTexts: pageLinks.map((link) => link.text).filter(Boolean),
      forms: Array.from(document.forms).map((form) => ({
        action: form.getAttribute('action') ? resolveUrl(form.getAttribute('action')) : parsedUrl.href,
        passwordFields: form.querySelectorAll('input[type="password"]').length,
      })),
      scripts: Array.from(document.scripts).map((script) => resolveUrl(script.getAttribute('src'))).filter(Boolean).slice(0, 100),
      iframes: document.querySelectorAll('iframe').length,
      insecureResources: parsedUrl.protocol === 'https:'
        ? Array.from(document.querySelectorAll<HTMLScriptElement | HTMLImageElement | HTMLIFrameElement | HTMLLinkElement | HTMLSourceElement | HTMLMediaElement>(
          'script[src],img[src],iframe[src],link[href],source[src],video[src],audio[src]',
        )).map((element) => resolveUrl(element instanceof HTMLLinkElement ? element.getAttribute('href') : element.getAttribute('src')))
          .filter((resourceUrl) => resourceUrl.startsWith('http://'))
          .slice(0, 20)
        : [],
      products: productCapture.products,
      productsTruncated: productCapture.truncated,
      structured: true,
      contentTruncated: payload.truncated,
    }
  }

  function collectProducts(source: Document, pageUrl: string): { products: ProductSnapshot[]; truncated: boolean } {
    const products = new Map<string, ProductSnapshot>()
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
    const parseRating = (value: unknown, scaleValue?: unknown, countValue?: unknown): Pick<ProductSnapshot, 'rating' | 'ratingScale' | 'ratingCount'> | undefined => {
      const rating = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(/,/g, '').trim()) : Number.NaN
      const ratingScale = typeof scaleValue === 'number' ? scaleValue : typeof scaleValue === 'string' ? Number(scaleValue.trim()) : 5
      const countText = typeof countValue === 'string' ? countValue : ''
      const countMatch = countText.match(/(\d[\d,]*(?:\.\d+)?)\s*([km])?/i)
      const ratingCount = typeof countValue === 'number'
        ? countValue
        : countMatch
          ? Math.round(Number(countMatch[1].replace(/,/g, '')) * (countMatch[2]?.toLowerCase() === 'k' ? 1000 : countMatch[2]?.toLowerCase() === 'm' ? 1000000 : 1))
          : undefined
      if (!Number.isFinite(rating) || !Number.isFinite(ratingScale) || ratingScale <= 0 || rating < 0 || rating > ratingScale) return undefined
      return {
        rating,
        ratingScale,
        ...(ratingCount !== undefined && Number.isFinite(ratingCount) && ratingCount >= 0 ? { ratingCount } : {}),
      }
    }
    const readRating = (root: Element): Pick<ProductSnapshot, 'rating' | 'ratingScale' | 'ratingCount'> | undefined => {
      const ratingElement = root.querySelector<HTMLElement>('[itemprop="ratingValue"],[data-rating],[aria-label*="out of 5" i],[aria-label*="star" i],[class*="rating" i]')
      if (!ratingElement) return undefined
      const rawValue = ratingElement.getAttribute('content')
        || ratingElement.getAttribute('data-rating')
        || ratingElement.getAttribute('aria-label')
        || ratingElement.getAttribute('title')
        || ratingElement.innerText
        || ratingElement.textContent
        || ''
      const ratingMatch = rawValue.match(/\d+(?:\.\d+)?/)
      if (!ratingMatch) return undefined
      const scaleMatch = rawValue.match(/(?:\/|out of)\s*(\d+(?:\.\d+)?)/i)
      const explicitScale = root.querySelector<HTMLElement>('[itemprop="bestRating"]')?.getAttribute('content')
        || root.querySelector<HTMLElement>('[itemprop="bestRating"]')?.textContent
      const countElement = root.querySelector<HTMLElement>('[itemprop="reviewCount"],[itemprop="ratingCount"],[data-review-count]')
      const countValue = countElement?.getAttribute('content')
        || countElement?.getAttribute('data-review-count')
        || countElement?.textContent
        || (root.textContent || '').match(/\b\d[\d,]*\s+(?:reviews?|ratings)\b/i)?.[0].match(/\d[\d,]*/)?.[0]
      return parseRating(ratingMatch[0], scaleMatch?.[1] || explicitScale || 5, countValue)
    }
    const addProduct = (nameValue: string, urlValue: string, textValue: string, rating?: Pick<ProductSnapshot, 'rating' | 'ratingScale' | 'ratingCount'>) => {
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
      const existing = products.get(key)
      if (existing) {
        if (rating) products.set(key, { ...existing, ...rating })
        return
      }
      if (products.size >= 500) {
        truncated = true
        return
      }
      products.set(key, { name, url, text: textValue.trim().replace(/\s+/g, ' ').slice(0, 600), ...rating })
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
        const aggregateRating = record.aggregateRating && typeof record.aggregateRating === 'object' && !Array.isArray(record.aggregateRating)
          ? record.aggregateRating as Record<string, unknown>
          : undefined
        const rating = aggregateRating ? parseRating(
          aggregateRating.ratingValue,
          aggregateRating.bestRating,
          aggregateRating.reviewCount ?? aggregateRating.ratingCount,
        ) : undefined
        addProduct(record.name, productUrl, `${record.name} ${description}`, rating)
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
      addProduct(name, productUrl, `${name} ${description} ${(element.innerText || element.textContent || '').trim()}`, readRating(element))
    }

    const productPath = /\/(?:dp|gp\/product|product|products|product-item|product_item|sku|p|item|items|itm|catalogue|catalog|pl|goods|grocery|groceries)\/[^/?#]+|\/buy(?:[/?#]|$)/i
    const pricePattern = /(?:₹|Rs\.?|INR|[$£€])\s?[\d,]+|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:INR|USD|EUR|GBP)\b/i
    const productCardSelector = '[itemtype*="Product"],[data-product-id],[data-item-id],[data-testid*="product"],[data-testid*="item"],[class*="product-card"],[class*="productCard"],[class*="product-item"],[class*="item-card"]'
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
      addProduct(name, productUrl, cardText || name, readRating(productCard ?? anchor))
    }

    return { products: [...products.values()], truncated }
  }

  return {
    url: parsedUrl.href,
    title: parsedUrl.hostname,
    text: html.slice(0, 12000),
    headings: html.split('\n').filter((line) => line.trim().startsWith('#')).slice(0, 40).map((line) => line.replace(/^#+\s*/, '')),
    buttons: [],
    links: Array.from(html.matchAll(/https?:\/\/[^\s)]+/g), (match) => match[0]).slice(0, 100),
    forms: [], scripts: [], iframes: 0, insecureResources: [],
    structured: false,
    contentTruncated: payload.truncated,
  }
}

async function waitForTabToFinishLoading(tabId: number): Promise<void> {
  const tab = await chrome.tabs.get(tabId)
  if (tab.status === 'complete') return

  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      chrome.tabs.onUpdated.removeListener(onUpdated)
      if (error) reject(error)
      else resolve()
    }
    const timeout = window.setTimeout(() => finish(new Error('The product page is still loading. Wait for it to finish, then scan again.')), 15000)
    const onUpdated = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== 'complete') return
      finish()
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    chrome.tabs.get(tabId).then((currentTab) => {
      if (currentTab.status === 'complete') finish()
    }, (error: unknown) => finish(error instanceof Error ? error : new Error('Could not check whether the product page finished loading.')))
  })
}
