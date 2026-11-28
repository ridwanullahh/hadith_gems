/**
 * hadith_gems — static-site API shim (client-only). BismiLLAH.
 *
 * The public reading experience must work on PURE STATIC hosting (Hostless
 * object-store, no server routes). This plugin intercepts window.fetch and
 * answers the KNOWN public endpoints from the build-time JSON emitted by
 * scripts/gen-static-data.mjs, synthesizing real Response objects with the
 * SAME shapes the server routes produced — so pages need NO template changes
 * and EVERY fetcher instance (useFetch, $fetch, ofetch) is covered.
 *
 * Anything unmatched (admin writes, server-only endpoints) falls through to
 * the real network — which fails honestly on static hosting by design.
 */
import { defineNuxtPlugin } from '#app'

interface PoolHadith { id: number; [k: string]: any }

const LS_BOOKMARKS = 'hg-bookmarks'

function readBookmarks(): number[] {
  try { return JSON.parse(localStorage.getItem(LS_BOOKMARKS) || '[]') as number[] } catch { return [] }
}
function writeBookmarks(ids: number[]) {
  try { localStorage.setItem(LS_BOOKMARKS, JSON.stringify(ids)) } catch { /* honest */ }
}

function jsonRes(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-HadithGems-Static': '1' },
  })
}

export default defineNuxtPlugin(() => {
  if (typeof window === 'undefined') return
  const g = window as any
  if (g.__hgStaticShim) return
  g.__hgStaticShim = true

  const realFetch = window.fetch.bind(window)

  // lazily-cached static datasets (loaded once per session)
  const cache: Record<string, any> = {}
  async function data<T = any>(rel: string): Promise<T> {
    if (cache[rel]) return cache[rel]
    const r = await realFetch(`/data/${rel}`)
    if (!r.ok) throw new Error(`static data missing: ${rel}`)
    const v = JSON.parse(await r.text())
    cache[rel] = v
    return v
  }

  // daily-hadith rotation: first pick is day-seeded; each refresh advances
  let dailyCursor = -1

  function paginate<T>(rows: T[], page: number, limit: number) {
    const total = rows.length
    const totalPages = Math.max(1, Math.ceil(total / limit))
    const p = Math.min(Math.max(1, page), totalPages)
    return { data: rows.slice((p - 1) * limit, p * limit), pagination: { total, totalPages, page: p, limit } }
  }

  async function bodyOf(input: any): Promise<any> {
    try {
      if (!input || typeof input !== 'object') return {}
      const b = (input as RequestInit).body
      if (!b) return {}
      if (typeof b === 'string') return JSON.parse(b)
      return b
    } catch { return {} }
  }

  const shim = async (input: any, init: any = {}): Promise<Response> => {
    try {
      const url = typeof input === 'string' ? input : input?.url ?? ''
      const path = String(url).replace(/^https?:\/\/[^/]+/, '')
      const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase()
      const qs = path.includes('?') ? path.slice(path.indexOf('?') + 1) : ''
      const clean = path.split('?')[0]

      // ── bookmarks (localStorage-backed on static hosting) ──
      if (clean === '/api/bookmarks' && method === 'GET') {
        const ids = readBookmarks()
        const rows = []
        for (const id of ids) {
          try {
            const h = await data<PoolHadith>(`hadiths/${id}.json`)
            rows.push({ ...h, id: h.id, bookmarkId: h.id })
          } catch { /* removed hadith — skip */ }
        }
        return jsonRes({ data: rows, pagination: { total: rows.length, totalPages: 1, page: 1 } })
      }
      if (clean === '/api/bookmarks' && method === 'POST') {
        const body = await bodyOf(init ?? input)
        const hadithId = Number(body?.hadithId)
        const ids = readBookmarks()
        if (hadithId && !ids.includes(hadithId)) ids.unshift(hadithId)
        writeBookmarks(ids)
        return jsonRes({ ok: true, id: hadithId })
      }
      const bmDel = clean.match(/^\/api\/bookmarks\/(\d+)$/)
      if (bmDel && method === 'DELETE') {
        writeBookmarks(readBookmarks().filter((x) => x !== Number(bmDel[1])))
        return jsonRes({ ok: true })
      }

      if (method === 'GET') {
        const q = new URLSearchParams(qs)
        if (clean === '/api/collections') return jsonRes(await data('collections.json'))
        if (clean === '/api/stats') return jsonRes(await data('stats.json'))
        if (clean === '/api/hadiths/random') {
          const pool = await data<PoolHadith[]>('daily-pool.json')
          if (!pool?.length) return realFetch(input, init)
          if (dailyCursor < 0) {
            const daySeed = Math.floor(Date.now() / 86_400_000)
            dailyCursor = daySeed % pool.length
          } else {
            dailyCursor = (dailyCursor + 1) % pool.length
          }
          return jsonRes(pool[dailyCursor])
        }
        if (clean === '/api/books') {
          const idx = await data<Record<string, any[]>>('books-index.json')
          const cid = q.get('collectionId')
          const rows = cid ? (idx[cid] ?? []) : Object.values(idx).flat()
          return jsonRes({ data: rows, pagination: { total: rows.length, totalPages: 1, page: 1 } })
        }
        const colSlug = clean.match(/^\/api\/collections\/([a-z0-9-]+)$/)
        if (colSlug) {
          const col = await data(`collections/${colSlug[1]}.json`)
          const idx = await data<Record<string, any[]>>('books-index.json')
          return jsonRes({ ...col, books: idx[String(col.id)] ?? [] })
        }
        const hadithById = clean.match(/^\/api\/hadiths\/(\d+)$/)
        if (hadithById) return jsonRes(await data(`hadiths/${hadithById[1]}.json`))
        if (clean === '/api/hadiths') {
          const bookId = q.get('bookId')
          const page = Number(q.get('page') ?? 1)
          const limit = Number(q.get('limit') ?? 20)
          const idx = await data<Record<string, any[]>>('books-index.json')
          let cid: string | null = null
          for (const [c, bs] of Object.entries(idx)) {
            if (bs.some((b: any) => String(b.id) === String(bookId))) { cid = c; break }
          }
          if (!cid) return jsonRes(paginate([], page, limit))
          const book = await data<{ hadiths: any[] }>(`books/${cid}/${bookId}.json`)
          return jsonRes(paginate(book.hadiths ?? [], page, limit))
        }
        if (clean === '/api/hadiths/search') {
          const term = (q.get('q') ?? '').trim().toLowerCase()
          const page = Number(q.get('page') ?? 1)
          const limit = Number(q.get('limit') ?? 20)
          if (!term) return jsonRes({ data: [], pagination: { total: 0, totalPages: 1, page: 1 } })
          const idx = await data<any[]>('search-index.json')
          const hits = idx.filter((h) =>
            (h.text_en ?? h.textEn ?? '').toLowerCase().includes(term)
            || String(h.text_ar ?? '').includes(term))
          return jsonRes(paginate(hits, page, limit))
        }
      }

      // unmatched — real network (honest 404 on static for server-only endpoints)
      return realFetch(input, init)
    } catch (e) {
      return realFetch(input, init)
    }
  }

  window.fetch = shim as typeof window.fetch
})
