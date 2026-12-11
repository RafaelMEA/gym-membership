import type { Request, Response, NextFunction } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import jwt from 'jsonwebtoken'
import { env } from '../../config/env.js'
import { renderStandalone } from './render.js'

// ─────────────────────────────────────────────────────────────
// Public landing page
//
// information.json is the source of truth for promo copy and photos.
// This module reads it, resolves every picture_name to a file that
// really exists in src/assets/ (the repo spells a few of them
// differently), and hands the view a small view model. Prices and
// captions are never written here — they come from the JSON.
// ─────────────────────────────────────────────────────────────

const currentDir = path.dirname(fileURLToPath(import.meta.url))
/** src/ in dev, dist/ at runtime — information.json sits one level above both. */
const projectRoot = path.resolve(currentDir, '../../..')
/** src/assets in dev, dist/assets after `npm run build`. */
const assetsDir = path.resolve(currentDir, '../../assets')

interface InfoPicture {
  id: number
  picture_name: string
  description?: string
}

interface PromoPicture extends InfoPicture {
  description: string
}

interface InformationFile {
  logo?: InfoPicture[]
  map_and_direction_to_gym?: InfoPicture[]
  "gym_promo's"?: PromoPicture[]
  inside_gym_pictures?: InfoPicture[]
}

export interface AssetImage {
  url: string
  width: number | null
  height: number | null
}

export interface Rate {
  label: string
  value: string
  note: string
}

export interface LongTermRow {
  duration: string
  student: string
  regular: string
}

export interface LongTermPromo {
  image: AssetImage | null
  /** the promo's own title line, e.g. "Long Term Promo" */
  heading: string
  /** remaining source lines: package scope, promo window, … */
  badges: string[]
  table: LongTermRow[]
}

export interface GalleryItem {
  image: AssetImage
  alt: string
}

interface LandingModel {
  title: string
  logo: AssetImage
  hero: AssetImage
  rates: Rate[]
  rateNotes: string[]
  ratePoster: AssetImage | null
  longTerm: LongTermPromo | null
  gallery: GalleryItem[]
  maps: AssetImage[]
  /** renderStandalone takes open-ended template locals */
  [key: string]: unknown
}

/**
 * Natural size of each asset, measured from the files themselves.
 * width/height keep the layout from shifting while images load.
 */
const IMAGE_SIZE: Record<string, [number, number]> = {
  'logo.jpeg': [447, 447],
  'pic1.jpg': [2048, 1072],
  'pic2.jpg': [2048, 1155],
  'pic3.jpg': [2048, 1072],
  'promo_2.jpg': [1122, 1402],
  'promo_2026.jpg': [1122, 1402],
  'map_and_directions_to_gym.jpg': [945, 1541],
  'map_and_directions_to_gym_2.jpg': [1080, 1649],
}

/**
 * information.json gives every gallery photo the same generic description,
 * so alt text that actually distinguishes the images lives here. Both
 * collages are four-panel compositions; the hero shot is never shown twice.
 */
const GALLERY_ALT: Record<string, string> = {
  'pic1.jpg':
    'Four-panel collage of dumbbells, benches and cable machines inside ARMZTRONG GYM',
  'pic3.jpg':
    'Four-panel collage of treadmills, plate machines and free weights inside ARMZTRONG GYM',
}

/**
 * information.json names a couple of pictures differently from the files
 * on disk (pic_1.jpg vs pic1.jpg, map_and_direction_ vs map_and_directions_).
 * Try the JSON name first, then the known spellings. Anything that cannot
 * be resolved is dropped rather than rendered as a broken image.
 */
function assetFor(pictureName: string): AssetImage | null {
  const candidates = [
    pictureName,
    pictureName.replace(/^pic_/, 'pic'),
    pictureName.replace(/^map_and_direction_/, 'map_and_directions_'),
  ]

  for (const name of candidates) {
    if (!fs.existsSync(path.join(assetsDir, name))) continue
    const size = IMAGE_SIZE[name]
    return {
      url: `/assets/${name}`,
      width: size ? size[0] : null,
      height: size ? size[1] : null,
    }
  }
  return null
}

function readInformation(): InformationFile {
  try {
    const raw = fs.readFileSync(path.join(projectRoot, 'information.json'), 'utf8')
    return JSON.parse(raw) as InformationFile
  } catch {
    // A missing or malformed file must not take the landing page down.
    return {}
  }
}

/**
 * information.json writes dates as "december 31, 2026"; presentation
 * capitalizes month names without touching any other wording.
 */
function capitalizeMonths(line: string): string {
  return line.replace(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi,
    (month) => month.charAt(0).toUpperCase() + month.slice(1).toLowerCase(),
  )
}

/**
 * Split a promo description into lines. The gym name and branch lines are
 * left out: the page already states the confirmed spelling (ARMZTRONG GYM)
 * in the header, footer and hero, and PRODUCT.md records that the
 * "Armstrong Gym" spelling in information.json is not the owner's.
 */
function sourceLines(description: string): string[] {
  return description
    .split(/\r?\n|\/n/)
    .map((line) => line.trim())
    .map(capitalizeMonths)
    .filter((line) => line !== '')
    .filter((line) => !/^(armstrong gym|gen luna branch)$/i.test(line))
}

/** "Long Term 2 months students = ₱760 and regular = ₱960" → a table row. */
const LONG_TERM =
  /^Long Term\s+(.+?)\s+students\s*=\s*₱?\s*([\d,]+)\s+and regular\s*=\s*₱?\s*([\d,]+)$/i

function buildLongTerm(promo: PromoPicture): LongTermPromo {
  const lines = sourceLines(promo.description)
  const table: LongTermRow[] = []
  const rest: string[] = []

  for (const line of lines) {
    const match = line.match(LONG_TERM)
    const [, duration, student, regular] = match ?? []
    if (duration && student && regular) {
      table.push({ duration: duration.trim(), student, regular })
    } else {
      rest.push(line)
    }
  }

  const headingIndex = rest.findIndex((line) => /long term promo/i.test(line))
  const heading = (headingIndex >= 0 ? rest[headingIndex] : undefined) ?? 'Long-term promo'
  const badges = rest.filter((_, index) => index !== headingIndex)

  return { image: assetFor(promo.picture_name), heading, badges, table }
}

/**
 * Pull the headline rates out of the promo copy. Anything that does not
 * parse stays visible as a note, so no source line is ever dropped.
 */
function buildRates(promos: PromoPicture[]): {
  rates: Rate[]
  notes: string[]
  poster: AssetImage | null
} {
  const source =
    promos.find((promo) => /per session|per month for students/i.test(promo.description)) ?? null
  if (!source) return { rates: [], notes: [], poster: null }

  const rates: Rate[] = []
  const notes: string[] = []

  for (const line of sourceLines(source.description)) {
    const session = line.match(/₱\s*([\d,]+)\s*per session/i)
    const monthly = line.match(
      /₱\s*([\d,]+)\s*per month for students and\s*₱\s*([\d,]+)\s*for regular/i,
    )

    if (session) {
      rates.push({
        label: 'Per session',
        value: `₱${session[1]}`,
        note: /as low as/i.test(line) ? 'As low as' : '',
      })
    } else if (monthly) {
      rates.push({ label: 'Students', value: `₱${monthly[1]}`, note: 'per month' })
      rates.push({ label: 'Regular members', value: `₱${monthly[2]}`, note: 'per month' })
    } else {
      notes.push(line)
    }
  }

  return { rates, notes, poster: assetFor(source.picture_name) }
}

function buildModel(): LandingModel {
  const info = readInformation()
  const promos = info["gym_promo's"] ?? []

  const { rates, notes, poster } = buildRates(promos)
  const longTermPromo = promos.find((promo) =>
    sourceLines(promo.description).some((line) => LONG_TERM.test(line)),
  )

  // The hero uses the clean single shot (pic2.jpg); the gallery shows the
  // remaining photos so the same image never appears twice on the page.
  const hero =
    assetFor('pic2.jpg') ?? { url: '/assets/pic2.jpg', width: 2048, height: 1155 }

  const gallery = (info.inside_gym_pictures ?? [])
    .map((picture) => {
      const image = assetFor(picture.picture_name)
      if (!image) return null
      const name = image.url.replace('/assets/', '')
      const alt = GALLERY_ALT[name] ?? picture.description ?? 'Inside ARMZTRONG GYM'
      return { image, alt }
    })
    .filter(
      (item): item is GalleryItem => item !== null && item.image.url !== hero.url,
    )

  const maps = (info.map_and_direction_to_gym ?? [])
    .map((picture) => assetFor(picture.picture_name))
    .filter((image): image is AssetImage => image !== null)

  const logo =
    assetFor(info.logo?.[0]?.picture_name ?? '') ??
    assetFor('logo.jpeg') ?? { url: '/assets/logo.jpeg', width: 447, height: 447 }

  return {
    title: 'Rates, promos & directions',
    logo,
    hero,
    rates,
    rateNotes: notes,
    ratePoster: poster,
    longTerm: longTermPromo ? buildLongTerm(longTermPromo) : null,
    gallery,
    maps,
  }
}

/**
 * Cheap session probe for the "/" route: signed-in staff keep landing on
 * the dashboard, everyone else gets the landing page. Only the token is
 * checked here — requirePageAuth does the database work (and the
 * redirect) for the authenticated path.
 */
export function hasStaffSession(req: Request): boolean {
  const token = req.cookies?.token
  if (!token) return false
  try {
    jwt.verify(token, env.JWT_SECRET)
    return true
  } catch {
    return false
  }
}

/** GET / — public landing page. */
export async function index(req: Request, res: Response, next: NextFunction) {
  try {
    // A stale cookie must not linger on the public entry point.
    if (req.cookies?.token && !hasStaffSession(req)) res.clearCookie('token')

    await renderStandalone(res, 'landing/index.ejs', buildModel())
  } catch (err) {
    next(err)
  }
}
