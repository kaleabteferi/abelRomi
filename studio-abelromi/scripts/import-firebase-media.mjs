import {initializeApp} from 'firebase/app'
import {collection, getDocs, getFirestore, orderBy, query} from 'firebase/firestore'
import {getCliClient} from 'sanity/cli'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const firebaseConfig = {
  apiKey: 'AIzaSyCQy-_19559pHagELHGWaoDROH46BQCzB4',
  authDomain: 'abelromi-97626.firebaseapp.com',
  projectId: 'abelromi-97626',
  storageBucket: 'abelromi-97626.firebasestorage.app',
  messagingSenderId: '441743356623',
  appId: '1:441743356623:web:87e42678f342e1a6fb3dba',
  measurementId: 'G-8V7YBDSE64',
}

function toDateTime(value) {
  if (!value) return null
  if (typeof value === 'number') return new Date(value).toISOString()
  if (typeof value?.toDate === 'function') return value.toDate().toISOString()
  return null
}

function extractConstExpression(source, constName) {
  const startToken = `const ${constName}`
  const startIdx = source.indexOf(startToken)
  if (startIdx < 0) return ''

  const eqIdx = source.indexOf('=', startIdx)
  if (eqIdx < 0) return ''

  let i = eqIdx + 1
  while (i < source.length && /\s/.test(source[i])) i += 1
  if (i >= source.length) return ''

  const openChar = source[i]
  const closeChar = openChar === '[' ? ']' : openChar === '{' ? '}' : ''
  if (!closeChar) return ''

  let depth = 0
  let quote = ''
  let escaped = false

  for (let j = i; j < source.length; j += 1) {
    const ch = source[j]

    if (quote) {
      if (escaped) {
        escaped = false
        continue
      }
      if (ch === '\\') {
        escaped = true
        continue
      }
      if (ch === quote) {
        quote = ''
      }
      continue
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      continue
    }

    if (ch === openChar) depth += 1
    if (ch === closeChar) depth -= 1

    if (depth === 0) {
      return source.slice(i, j + 1).trim()
    }
  }

  return ''
}

function evaluateExpression(expression) {
  if (!expression) return null
  return new Function(`return (${expression})`)()
}

function getYouTubeVideoId(input) {
  const value = String(input || '').trim()
  if (!value) return ''
  if (/^[a-zA-Z0-9_-]{11}$/.test(value)) return value
  try {
    const url = new URL(value)
    if (url.hostname.includes('youtu.be')) return url.pathname.split('/').filter(Boolean)[0] || ''
    if (url.searchParams.get('v')) return url.searchParams.get('v') || ''
    const parts = url.pathname.split('/').filter(Boolean)
    const idx = parts.findIndex((part) => ['embed', 'live', 'shorts'].includes(part))
    if (idx >= 0 && parts[idx + 1]) return parts[idx + 1]
    return parts[parts.length - 1] || ''
  } catch {
    return ''
  }
}

function loadLocalFallbackMedia() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const htmlPath = path.resolve(scriptDir, '../../AbelromiPhotography.html')
  const source = fs.readFileSync(htmlPath, 'utf8')

  const seedExpr = extractConstExpression(source, 'SEED')
  const videosExpr = extractConstExpression(source, 'DEFAULT_VIDEOS')

  const seed = JSON.parse(seedExpr)
  const defaultVideos = evaluateExpression(videosExpr)

  const photos = Array.isArray(seed) ? seed : []
  const videos = Array.isArray(defaultVideos) ? defaultVideos : []

  return {photos, videos}
}

async function main() {
  const client = getCliClient({apiVersion: '2025-05-01'})
  let photos = []
  let videos = []

  try {
    const app = initializeApp(firebaseConfig)
    const db = getFirestore(app)
    const [photoSnap, videoSnap] = await Promise.all([
      getDocs(query(collection(db, 'photos'), orderBy('createdAt', 'desc'))),
      getDocs(query(collection(db, 'videos'), orderBy('createdAt', 'desc'))),
    ])

    photos = photoSnap.docs.map((docSnap) => ({id: docSnap.id, ...docSnap.data()}))
    videos = videoSnap.docs.map((docSnap) => ({id: docSnap.id, ...docSnap.data()}))
    console.log(`Fetched ${photos.length} photos and ${videos.length} videos from Firebase.`)
  } catch (err) {
    const fallback = loadLocalFallbackMedia()
    photos = fallback.photos.map((item, index) => ({
      id: item.id || `seed-photo-${index + 1}`,
      src: item.src,
      cat: item.cat || item.category || 'Uncategorized',
      label: item.label || 'Untitled',
      createdAt: item.createdAt || null,
    }))
    videos = fallback.videos.map((item, index) => ({
      id: item.id || `seed-video-${index + 1}`,
      url: item.url,
      videoId: item.videoId || getYouTubeVideoId(item.url),
      cat: item.cat || item.category || 'Uncategorized',
      label: item.label || 'Featured Film',
      createdAt: item.createdAt || null,
    }))
    console.warn('Firebase access failed. Falling back to local HTML seed data.')
    console.warn(err)
  }

  let photoCount = 0
  for (const data of photos) {
    if (!data?.src || !data?.cat) continue

    await client.createOrReplace({
      _id: `photo-${data.id}`,
      _type: 'photo',
      label: data.label || 'Untitled',
      category: data.cat,
      src: data.src,
      firebaseId: data.id,
      storagePath: data.storagePath || '',
      createdAt: toDateTime(data.createdAt),
    })
    photoCount += 1
  }

  let videoCount = 0
  for (const data of videos) {
    if (!data?.url || !data?.videoId || !data?.cat) continue

    await client.createOrReplace({
      _id: `video-${data.id}`,
      _type: 'video',
      label: data.label || 'Featured Film',
      category: data.cat,
      url: data.url,
      videoId: data.videoId,
      firebaseId: data.id,
      createdAt: toDateTime(data.createdAt),
    })
    videoCount += 1
  }

  console.log(`Imported ${photoCount} photos and ${videoCount} videos into Sanity.`)
}

main().catch((err) => {
  console.error('Import failed:', err)
  process.exit(1)
})
