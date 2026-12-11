import "server-only"

import {
  cmsLocale,
  libraryTypeName,
  routeLocale,
  type ArticleSource,
  submittedSourceRecords,
  type LibraryTypeValue,
  type LibrarySourceRecord,
  type LibraryNotice,
} from "@repo/shared-data"
import type { Data, UID } from "@repo/strapi-types"
import { draftMode } from "next/headers"
import type { Locale } from "next-intl"

import type { HomepageContinentSummary } from "@/components/home/homepage.types"
import {
  computeCompleteness,
  type OpeningTimesValue,
} from "@/components/library/library-page.helpers"
import type { ArticleContextData } from "@/lib/article-context"
import { BETA_LEGAL_SLUG } from "@/lib/beta/scope"
import {
  bridgeUserHeaders,
  strapiServiceHeaders,
} from "@/lib/bridge-user-headers"
import { buildLibraryPath } from "@/lib/library-helpers"
import { logNonBlockingError } from "@/lib/logging"
import { routing } from "@/lib/navigation"
import { PublicStrapiClient } from "@/lib/strapi-api"
import type { AvatarMedia } from "@/lib/types/profile"
import type {
  APIResponse,
  APIResponseCollection,
  StrapiLocalization,
} from "@/types/api"
import type { AppError, CustomFetchOptions } from "@/types/general"

type PopulatedPageData = Data.ContentType<"api::page.page"> & {
  localizations?: StrapiLocalization[]
  seo?: Data.Component<"shared.seo"> | null
}

type PopulatedFeaturedLibraryData = Data.ContentType<"api::library.library"> & {
  heroImage?: Data.ContentType<"plugin::upload.file"> | null
  continent?: Data.ContentType<"api::continent.continent"> | null
  country?: Data.ContentType<"api::country.country"> | null
  region?: Data.ContentType<"api::region.region"> | null
}

export type { PopulatedFeaturedLibraryData }

type PopulatedHomepageData = Data.ContentType<"api::homepage.homepage"> & {
  featuredLibraries?: PopulatedFeaturedLibraryData[]
  featuredServices?: Data.ContentType<"api::service.service">[]
  localizations?: StrapiLocalization[]
  seo?: Data.Component<"shared.seo"> | null
}

type PopulatedFooterData = Data.ContentType<"api::footer.footer"> & {
  links?: Data.Component<"utilities.link">[]
  socialLinks?: Data.Component<"shared.social">[]
  sections?: Data.Component<"elements.footer-item">[]
}

// ------ Locale fallback

/** A fetch result, flagged when it's the default-locale stand-in. */
export type WithLocaleFallback<R> = R & { localeFallback: boolean }

/**
 * Fetch `locale`'s version; when it's missing and `locale` isn't the
 * default, fetch the default locale instead and set `localeFallback`, so a
 * page renders the original with a "Not yet translated" line instead of 404.
 */
async function withLocaleFallback<R extends { data?: unknown }>(
  locale: string,
  fetchIn: (locale: Locale) => Promise<R | undefined>,
  defaultLocale: string = routing.defaultLocale
): Promise<WithLocaleFallback<R> | undefined> {
  const res = await fetchIn(locale as Locale)
  if (res?.data || locale === defaultLocale)
    return res ? { ...res, localeFallback: false } : undefined
  const fallback = await fetchIn(defaultLocale as Locale)
  if (fallback?.data) return { ...fallback, localeFallback: true }

  return res ? { ...res, localeFallback: false } : undefined
}

/** Keep the default taxonomy/navigation complete, with translations overriding by document. */
async function withLocaleNavigation<
  R extends { data: { documentId: string }[] },
>(locale: Locale, fetchIn: (locale: Locale) => Promise<R>): Promise<R> {
  if (locale === routing.defaultLocale) return fetchIn(locale)

  const [translated, original] = await Promise.all([
    fetchIn(locale),
    fetchIn(routing.defaultLocale),
  ])
  const entries = new Map<string, R["data"][number]>(
    original.data.map((entry) => [entry.documentId, entry])
  )
  for (const entry of translated.data) entries.set(entry.documentId, entry)

  return { ...translated, data: [...entries.values()] }
}

// ------ Page fetching functions

export async function fetchPage(
  slug: string,
  locale: Locale,
  requestInit?: RequestInit,
  options?: CustomFetchOptions
) {
  return withLocaleFallback(locale, (l) =>
    fetchPageIn(slug, l, requestInit, options)
  )
}

async function fetchPageIn(
  slug: string,
  locale: Locale,
  requestInit?: RequestInit,
  options?: CustomFetchOptions
) {
  const dm = await draftMode()

  try {
    return (await PublicStrapiClient.fetchOneBySlug(
      "api::page.page",
      slug,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
      },
      requestInit,
      options
    )) as APIResponse<PopulatedPageData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching page '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

export async function fetchAllPages(
  // eslint-disable-next-line @typescript-eslint/default-param-last
  uid: Extract<UID.ContentType, "api::page.page"> = "api::page.page",
  locale: Locale
) {
  try {
    return await PublicStrapiClient.fetchAll(uid, {
      locale,
      fields: ["slug", "locale", "updatedAt", "createdAt"],
      populate: {},
      status: "published",
    })
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching all pages for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

// ------ SEO fetching functions

export async function fetchSeo(
  // eslint-disable-next-line @typescript-eslint/default-param-last
  uid: Extract<UID.ContentType, "api::page.page"> = "api::page.page",
  slug: string | null,
  locale: Locale
) {
  return withLocaleFallback(locale, (l) => fetchSeoIn(uid, slug, l))
}

async function fetchSeoIn(
  uid: Extract<UID.ContentType, "api::page.page">,
  slug: string | null,
  locale: Locale
) {
  try {
    return (await PublicStrapiClient.fetchOneBySlug(uid, slug, {
      locale,
    })) as APIResponse<PopulatedPageData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching SEO for '${uid}' with slug '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

// ------ Homepage fetching functions

/** Editable homepage section copy (flat `homepage.*` components). */
const HOMEPAGE_SECTION_POPULATE = Object.fromEntries(
  [
    "journeys",
    "featuredIntro",
    "communityBand",
    "communitySteps",
    "tasksIntro",
    "atlasBand",
    "atlasImage",
    "plansIntro",
    "journalIntro",
    "knowledgeLinks",
    "finalCta",
    "openLinks",
  ].map((key) => [key, true])
)

/** Published pillar institutions, independent of the homepage’s handpicked relations. */
export async function fetchHomepagePillars(
  locale: Locale
): Promise<PopulatedFeaturedLibraryData[]> {
  try {
    const result = await withLocaleNavigation(locale, async (contentLocale) => {
      const response = await PublicStrapiClient.fetchAPI("/libraries", {
        locale: contentLocale,
        status: "published",
        filters: { featured: { $eq: true } },
        fields: ["name", "slug", "summary", "city", "locale"],
        sort: ["name:asc"],
        pagination: { pageSize: 36 },
        populate: {
          heroImage: { fields: ["url", "alternativeText"] },
          libraryType: { fields: ["name"] },
          continent: { fields: ["slug", "name"] },
          country: { fields: ["slug", "name"] },
          region: { fields: ["slug", "name"] },
        },
      } as Parameters<typeof PublicStrapiClient.fetchAPI>[1])

      return {
        data:
          (response as { data?: PopulatedFeaturedLibraryData[] }).data ?? [],
      }
    })

    return result.data
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", locale))
      .slice(0, 36)
  } catch {
    return []
  }
}

export async function fetchHomepage(locale: Locale) {
  return withLocaleFallback(locale, fetchHomepageIn)
}

async function fetchHomepageIn(locale: Locale) {
  const dm = await draftMode()

  try {
    return (await PublicStrapiClient.fetchOne(
      "api::homepage.homepage",
      undefined,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
        populate: {
          seo: true,
          ...HOMEPAGE_SECTION_POPULATE,
        },
      } as Parameters<typeof PublicStrapiClient.fetchOne>[2]
    )) as APIResponse<PopulatedHomepageData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching homepage for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

export async function fetchHomepageContinents(locale: Locale) {
  const dm = await draftMode()

  try {
    return (await PublicStrapiClient.fetchAPI("/homepage/continents", {
      locale,
      status: dm.isEnabled ? "draft" : "published",
    })) as APIResponseCollection<HomepageContinentSummary>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching homepage continents for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

// ------ Library fetching functions

export type LibrarySeoData = {
  metaTitle?: string | null
  metaDescription?: string | null
  metaImage?: { url?: string | null } | null
  openGraph?: {
    ogTitle?: string | null
    ogDescription?: string | null
    ogImage?: { url?: string | null } | null
    ogUrl?: string | null
    ogType?: string | null
  } | null
  keywords?: string | null
  metaRobots?: string | null
  canonicalURL?: string | null
  structuredData?: Record<string, unknown> | null
}

export type PopulatedLibraryData = Data.ContentType<"api::library.library"> & {
  homeLibrary?: PopulatedLibraryData | null
  mobileLibraries?: PopulatedLibraryData[]
  heroImage?: Data.ContentType<"plugin::upload.file"> | null
  continent?: Data.ContentType<"api::continent.continent"> | null
  country?: Data.ContentType<"api::country.country"> | null
  region?: Data.ContentType<"api::region.region"> | null
  area?: Data.ContentType<"api::area.area"> | null
  services?: Data.ContentType<"api::service.service">[]
  amenities?: Data.ContentType<"api::amenity.amenity">[]
  accessibility?: Data.ContentType<"api::accessibility.accessibility">[]
  seo?: LibrarySeoData | null
}

/** A library in `locale`, or the default-locale version flagged `localeFallback`. */
export async function fetchLibrary(slug: string, locale: Locale) {
  return withLocaleFallback(locale, (l) => fetchLibraryIn(slug, l))
}

/** Public text exports must ignore draft-mode cookies. */
export async function fetchPublishedLibrary(slug: string, locale: Locale) {
  return withLocaleFallback(locale, (l) =>
    fetchLibraryBySlug<PopulatedLibraryData>(slug, {
      locale: l,
      status: "published",
    })
  )
}

/**
 * One library by slug through `GET /libraries/by-slug/:slug`, whose
 * response is Strapi's **detail** shape (`LIBRARY_SHAPES.detail`): the
 * Mobile timetable, home base and vehicles, social links and long text.
 * The list route (`fetchOneBySlug`) keeps the light list shape and drops
 * them. Slug and locale identify the published record, so no sort is needed.
 */
async function fetchLibraryBySlug<T>(
  slug: string,
  params: { locale: Locale; status: "draft" | "published" },
  requestInit?: RequestInit
): Promise<APIResponse<T>> {
  // Match the by-slug endpoint's accepted grammar, including minted slugs
  // beginning with a dash. Malformed paths are misses without a CMS request.
  if (slug.length > 255 || !/^-?[a-z0-9][a-z0-9._-]*$/i.test(slug))
    return { data: null, meta: {} }

  try {
    const res = (await PublicStrapiClient.fetchAPI(
      `/libraries/by-slug/${encodeURIComponent(slug)}`,
      params,
      requestInit
    )) as { data?: T[] } | null

    if (
      !Array.isArray(res?.data) ||
      res.data.some((row) => !row || typeof row !== "object")
    )
      throw new Error("Invalid response from library lookup")

    return { data: res.data.at(-1) ?? null, meta: {} }
  } catch (error) {
    if (
      params.locale !== routing.defaultLocale &&
      isUnavailableLibraryLocale(error, params.locale)
    )
      return { data: null, meta: {} }

    throw error
  }
}

function isUnavailableLibraryLocale(error: unknown, locale: Locale): boolean {
  if (!(error instanceof Error)) return false

  try {
    const response = JSON.parse(error.message) as AppError | null

    // The CMS library query guard also rejects the mapped Taiwan locale,
    // so preserve the existing English fallback for that explicit response.
    return (
      response?.status === 400 &&
      (response.message === "Invalid locale" ||
        (response.message === "invalid_library_query" &&
          cmsLocale(locale) !== locale))
    )
  } catch {
    return false
  }
}

async function fetchLibraryIn(slug: string, locale: Locale) {
  const dm = await draftMode()

  return fetchLibraryBySlug<PopulatedLibraryData>(slug, {
    locale,
    status: dm.isEnabled ? "draft" : "published",
  })
}

type LibraryPathData = {
  slug: string
  locale?: string | null
  continent?: { slug: string } | null
  country?: { slug: string } | null
  region?: { slug: string } | null
}

/**
 * The paths of the featured ("pillar") libraries only: the set worth
 * prerendering at build time. Everything else renders on first request
 * (`dynamicParams = true`).
 */
export async function fetchFeaturedLibraryPaths(
  locale: Locale
): Promise<{ data: LibraryPathData[] }> {
  try {
    const result = await PublicStrapiClient.fetchAll("api::library.library", {
      locale,
      fields: ["slug", "locale"],
      filters: { featured: true },
      populate: {
        continent: { fields: ["slug"] },
        country: { fields: ["slug"] },
        region: { fields: ["slug"] },
      },
      status: "published",
    } as Parameters<typeof PublicStrapiClient.fetchAll>[1])

    return result as { data: LibraryPathData[] }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching featured library paths for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

export async function fetchAllLibraries(
  locale: Locale
): Promise<{ data: LibraryPathData[] }> {
  try {
    const result = await PublicStrapiClient.fetchAll("api::library.library", {
      locale,
      fields: ["slug", "locale", "updatedAt"],
      populate: {
        continent: { fields: ["slug"] },
        country: { fields: ["slug"] },
        region: { fields: ["slug"] },
      },
      status: "published",
    } as Parameters<typeof PublicStrapiClient.fetchAll>[1])

    return result as { data: LibraryPathData[] }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching all libraries for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

// ------ Continent fetching functions

// ── Shared component types ────────────────────────────────────────────────────

export type StatCard = {
  id?: number | null
  label: string
  value?: string | null
  icon?: string | null
  note?: string | null
  isComputed?: boolean | null
}

export type QuickLink = {
  id?: number | null
  label: string
  href: string
  icon?: IconHubValue | null
  description?: string | null
}

export type SpotlightCard = {
  id?: string | number | null
  eyebrow?: string | null
  title?: string | null
  summary?: string | null
  image?: { url?: string | null; alternativeText?: string | null } | null
  ctaLabel?: string | null
  ctaUrl?: string | null
  theme?: "default" | "heritage" | "digital" | "science" | "archive" | null
}

export type MapConfig = {
  centerLat?: number | null
  centerLng?: number | null
  defaultZoom?: number | null
  boundingBoxNE?: string | null
  boundingBoxSW?: string | null
  mapStyle?: "standard" | "satellite" | "topo" | null
}

export type IconHubValue = {
  iconData?: string | null // raw SVG path markup
  iconName?: string | null // iconify identifier, e.g. "mdi:book-open-variant"
  width?: number | null
  height?: number | null
  color?: string | null
}

export type HighlightCard = {
  id?: number | null
  eyebrow?: string | null
  title: string
  summary?: string | null
  icon?: IconHubValue | null
  ctaLabel?: string | null
  ctaUrl?: string | null
}

// ── Section component types (shared across continent/country/region) ──────────

export type EditorialBlock = {
  __component: "sections.editorial-block"
  id: number
  eyebrow?: string | null
  title: string
  body?: unknown
  image?: { url?: string | null; alternativeText?: string | null } | null
  imagePosition?: "left" | "right" | null
  primaryCtaLabel?: string | null
  primaryCtaUrl?: string | null
  secondaryCtaLabel?: string | null
  secondaryCtaUrl?: string | null
}

export type CtaBanner = {
  __component: "sections.cta-banner"
  id: number
  title: string
  subtitle?: string | null
  ctaLabel?: string | null
  ctaUrl?: string | null
}

export type PageSection = EditorialBlock | CtaBanner

// ── Location page fields (shared across continent/country/region) ─────────────

/** Published-library count per `libraryType`, largest first (computed by Strapi). */
export type LibraryTypeCount = { type: string; count: number }

/**
 * Programmatic by default: copy and metadata are derived from data. These are
 * the only CMS-authored fields, and every one is optional.
 */
type LocationCmsFields = {
  /** Optional hand-written context (country/continent only). Rendered only when set. */
  about?: unknown
  /** Optional overrides for the generated title/description/image. */
  seo?: Data.Component<"shared.seo"> | null
  libraryTypeCounts?: LibraryTypeCount[]
  statistics?: {
    libraries: boolean
    children: boolean
    types: boolean
    preview?: boolean
  }
}

// ── Child locations (computed by Strapi) ─────────────────────────────────────

export type LatLng = { lat: number; lng: number }

/** A country or region listed on its parent's page, with its library tally. */
export type LocationChildCount = {
  regionTypeLabel?: string | null
  regionsSectionLabel?: string | null
  descendantWithRecords?: number | null
  descendantTotal?: number | null
  areaTypeLabel?: string | null
  areasSectionLabel?: string | null
  placeBasedCount?: number
  documentId?: string
  /** Published libraries in this child. */
  libraryCount?: number
  /** Its map centre, else the mean position of its libraries. */
  center?: LatLng | null
}

// ── Continent ─────────────────────────────────────────────────────────────────

export type PopulatedContinentData = Omit<
  Data.ContentType<"api::continent.continent">,
  "countries"
> & {
  quickLinks?: QuickLink[]
  libraryCount?: number
  regionsWithLibraries?: number | null
  regionCount?: number
  countries?: ({
    name: string
    slug: string
    capitalCity?: string | null
    iso2?: string | null
  } & LocationChildCount)[]
  featuredLibraries?: PopulatedFeaturedLibraryData[]
} & LocationCmsFields

// ── Country ───────────────────────────────────────────────────────────────────

export type PopulatedCountryData = Omit<
  Data.ContentType<"api::country.country">,
  "regions"
> & {
  heroImage?: Data.ContentType<"plugin::upload.file"> | null
  heroTagline?: string | null
  featured?: boolean | null
  continent?: { name: string; slug: string; code?: string | null } | null
  regions?: ({
    name: string
    slug: string
    summary?: string | null
    typeLabel?: string | null
  } & LocationChildCount)[]
  nationalLibrary?: {
    name: string
    slug: string
    summary?: string | null
    libraryType?: LibraryTypeValue
    operationalStatus?: string | null
    heroImage?: { url?: string | null; alternativeText?: string | null } | null
  } | null
  featuredLibraries?: PopulatedFeaturedLibraryData[]
  quickLinks?: QuickLink[]
  mapConfig?: MapConfig | null
  libraryCount?: number
  regionCount?: number
} & LocationCmsFields

// ── Region ────────────────────────────────────────────────────────────────────

export type PopulatedRegionData = Omit<
  Data.ContentType<"api::region.region">,
  "libraries" | "areas"
> & {
  heroImage?: Data.ContentType<"plugin::upload.file"> | null
  heroTagline?: string | null
  featured?: boolean | null
  continent?: { name: string; slug: string; code?: string | null } | null
  country?: {
    name: string
    slug: string
    capitalCity?: string | null
    regionTypeLabel?: string | null
    regionsSectionLabel?: string | null
    areaTypeLabel?: string | null
    areasSectionLabel?: string | null
    continent?: { name: string; slug: string; code?: string | null } | null
  } | null
  featuredLibraries?: PopulatedFeaturedLibraryData[]
  quickLinks?: QuickLink[]
  mapConfig?: MapConfig | null
  libraryCount?: number
  areaCount?: number
  areas?: ({ name: string; slug: string } & LocationChildCount)[]
  /** Up to 100 of the region's libraries, featured first. */
  libraries?: RegionLibrary[]
  /** Map centre, else the mean position of its libraries. */
  center?: LatLng | null
  /** The other regions of its country, for the "Nearby" card. */
  siblings?: RegionSibling[]
} & LocationCmsFields

/** A library row on its region's page. */
export type RegionLibrary = {
  /** Omitted if the notice lookup failed; an empty array means no notices. */
  notices?: LibraryNotice[]
  mobileTimetable?: unknown
  absentFacilities?: unknown
  homeLibrary?: { name?: string; slug?: string } | null
  documentId: string
  name: string
  slug: string
  libraryType?: LibraryTypeValue
  city?: string | null
  district?: string | null
  summary?: string | null
  openingTimes?: OpeningTimesValue | null
  timezone?: string | null
  location?: {
    lat?: number | string | null
    lng?: number | string | null
  } | null
  website?: string | null
  phone?: string | null
  email?: string | null
  streetAddress?: string | null
  operationalStatus?: string | null
  featured?: boolean | null
  heroImage?: {
    url?: string | null
    alternativeText?: string | null
    formats?: { small?: { url?: string | null } | null } | null
  } | null
  accessibility?: { documentId: string }[] | null
  services?: { documentId: string }[] | null
  amenities?: { documentId: string }[] | null
}

export type RegionSibling = {
  name: string
  slug: string
  typeLabel?: string | null
  libraryCount: number
  center?: LatLng | null
}

export async function fetchContinent(slug: string, locale: Locale) {
  return withLocaleFallback(locale, (l) => fetchContinentIn(slug, l))
}

async function fetchContinentIn(slug: string, locale: Locale) {
  const dm = await draftMode()
  try {
    // Uses a custom public route (/continents/detail/:slug) that bypasses
    // Strapi role permissions — the standard /continents CRUD endpoint
    // requires explicit public permissions to be set in the admin panel.
    return (await PublicStrapiClient.fetchAPI(
      `/continents/detail/${encodeURIComponent(slug)}`,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
      }
    )) as APIResponse<PopulatedContinentData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching continent '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

export async function fetchAllContinents(locale: Locale) {
  try {
    const result = await PublicStrapiClient.fetchAPI("/continents/slugs", {
      locale,
      status: "published",
    })

    return result as { data: { slug: string; locale?: string | null }[] }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching all continents for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

export async function fetchAllCountries(locale: Locale) {
  try {
    const result = await PublicStrapiClient.fetchAPI("/countries/slugs", {
      locale,
      status: "published",
    })

    return result as {
      data: {
        slug: string
        locale?: string | null
        continent?: { slug: string } | null
      }[]
    }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching all countries for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

export type RegionSlugRow = {
  slug: string
  locale?: string | null
  country?: { slug: string } | null
  continent?: { slug: string } | null
}

/** The most rows one `/regions/slugs?withLibraries=1` request returns. */
const REGION_SLUGS_PAGE_SIZE = 1000

/** A hard stop on pages walked, so a misbehaving cursor can never loop forever. */
const REGION_SLUGS_MAX_PAGES = 1000

/**
 * Every Region with at least one published library, in this locale: used by
 * the Region page's `generateStaticParams` (so only non-empty Regions are
 * prerendered — the rest render on demand) and by the sitemap, which already
 * filters to indexable locations on top of this. Pages through
 * `/regions/slugs?withLibraries=1` by id keyset (`meta.next`), capped per
 * request, so no single read loads every Region.
 */
export async function fetchAllRegions(locale: Locale) {
  try {
    const rows: RegionSlugRow[] = []
    let after: number | null = 0

    for (
      let page = 0;
      after !== null && page < REGION_SLUGS_MAX_PAGES;
      page++
    ) {
      const result = (await PublicStrapiClient.fetchAPI("/regions/slugs", {
        locale,
        status: "published",
        withLibraries: "1",
        after: String(after),
        limit: String(REGION_SLUGS_PAGE_SIZE),
      })) as { data?: RegionSlugRow[]; meta?: { next?: number | null } }

      rows.push(...(result.data ?? []))
      after = typeof result.meta?.next === "number" ? result.meta.next : null
    }

    return { data: rows }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching all regions for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

export async function fetchCountry(slug: string, locale: Locale) {
  // Missing static assets can match the dynamic location route. Reject that
  // route's locale before it becomes a misleading Strapi populate failure.
  if (!routing.locales.includes(locale)) return

  return withLocaleFallback(locale, (l) => fetchCountryIn(slug, l))
}

async function fetchCountryIn(slug: string, locale: Locale) {
  const dm = await draftMode()
  try {
    return (await PublicStrapiClient.fetchAPI(
      `/countries/detail/${encodeURIComponent(slug)}`,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
      }
    )) as APIResponse<PopulatedCountryData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching country '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

export async function fetchRegion(slug: string, locale: Locale) {
  return withLocaleFallback(locale, (l) => fetchRegionIn(slug, l))
}

async function fetchRegionIn(slug: string, locale: Locale) {
  const dm = await draftMode()
  try {
    return (await PublicStrapiClient.fetchAPI(
      `/regions/detail/${encodeURIComponent(slug)}`,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
      }
    )) as APIResponse<PopulatedRegionData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching region '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

// ------ Places by documentId (moderation review links)

/** A place's name and where to open it; `href` null when it has no page. */
export type PlaceLink = { name: string | null; href: string | null }

const LIBRARY_UID = "api::library.library"
const SLUG_ONLY = { fields: ["slug"] }
const LIBRARY_POPULATE = {
  continent: SLUG_ONLY,
  country: SLUG_ONLY,
  region: SLUG_ONLY,
}

type PlaceRow = {
  name?: string | null
  slug?: string | null
  continent?: { slug?: string | null } | null
  country?: { slug?: string | null } | null
  region?: { slug?: string | null } | null
}

async function readPlace(
  documentId: string,
  status: "published" | "draft"
): Promise<PlaceRow | null> {
  const res = (await PublicStrapiClient.fetchMany(
    LIBRARY_UID,
    {
      filters: { documentId: { $eq: documentId } },
      fields: ["name", "slug"],
      populate: LIBRARY_POPULATE,
      status,
      pagination: { pageSize: 1 },
    } as never,
    // A record just created by an approval: never a cached miss.
    { next: { revalidate: 0 } }
  )) as { data?: PlaceRow[] }

  return res.data?.[0] ?? null
}

/**
 * A library by documentId: its name and public page. An unpublished
 * library links to the Index editor when it has a slug.
 */
export async function fetchPlaceLink(
  documentId: string
): Promise<PlaceLink | null> {
  try {
    const row = await readPlace(documentId, "published")
    if (!row) {
      const draft = await readPlace(documentId, "draft")
      if (!draft) return null

      return {
        name: draft.name ?? null,
        href: draft.slug
          ? `/contribute/index/${encodeURIComponent(draft.slug)}`
          : null,
      }
    }

    return { name: row.name ?? null, href: buildLibraryPath(row) }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching library '${documentId}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return null
  }
}

// ------ Blog fetching functions

export type MediaItem = {
  url: string
  alternativeText?: string | null
  width?: number | null
  height?: number | null
}

export type ContentRichText = {
  __component: "content.rich-text"
  id: number
  body?: unknown
}

export type ContentImageBlock = {
  __component: "content.image-block"
  id: number
  image?: MediaItem | null
  caption?: string | null
  alternativeText?: string | null
  fullWidth?: boolean | null
}

export type ContentCodeBlock = {
  __component: "content.code-block"
  id: number
  code: string
  language?: string | null
  filename?: string | null
}

export type ContentQuoteBlock = {
  __component: "content.quote-block"
  id: number
  quote: string
  attribution?: string | null
  source?: string | null
}

export type ContentCallout = {
  __component: "content.callout"
  id: number
  type: "info" | "warning" | "tip" | "note"
  title?: string | null
  body: string
}

export type ArticleBodyBlock =
  | ContentRichText
  | ContentImageBlock
  | ContentCodeBlock
  | ContentQuoteBlock
  | ContentCallout

export type CategorySummary = {
  documentId: string
  name: string
  slug: string
}

export type BlogSection = {
  documentId: string
  name: string
  slug: string
  description?: string | null
  /** Iconify id chosen by editors, e.g. "mdi:bank-outline". */
  icon?: string | null
  /** purple | green | blue | rust | neutral */
  tint?: string | null
}

export type BlogArticleSummary = {
  sources?: ArticleSource[] | null
  publicationOrigin?: "index" | "community" | null
  entriesAdded?: number | null
  documentId: string
  title?: string | null
  slug?: string | null
  summary?: string | null
  category?: CategorySummary | null
  section?: BlogSection | null
  author?: string | null
  authorTitle?: string | null
  authorBio?: string | null
  authorAvatar?: MediaItem | null
  featured?: boolean | null
  publicationDate?: string | null
  publishedAt?: string | null
  updatedAt?: string | null
  heroImage?: MediaItem | null
}

export type BlogArticleDetail = BlogArticleSummary &
  ArticleContextData & {
    availableLocales?: string[]
    body?: ArticleBodyBlock[] | null
    /** The author's public profile, when the article is attributed to one. */
    authorProfile?: {
      username: string
      firstName?: string | null
      lastName?: string | null
      avatar?: AvatarMedia | null
    } | null
    relatedArticles?: BlogArticleSummary[] | null
    seo?: LibrarySeoData | null
  }

export type BlogLandingData = {
  heroEyebrow?: string | null
  heroTitle?: string | null
  heroText?: string | null
  featuredArticle?: BlogArticleSummary | null
  sections?: PageSection[] | null
  seo?: LibrarySeoData | null
}

export async function fetchBlogLanding(locale: Locale) {
  return withLocaleFallback(locale, fetchBlogLandingIn)
}

async function fetchBlogLandingIn(locale: Locale) {
  const dm = await draftMode()
  try {
    return (await PublicStrapiClient.fetchAPI("/blog-landing", {
      locale,
      status: dm.isEnabled ? "draft" : "published",
    })) as APIResponse<BlogLandingData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching blog landing for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

/** A Journal article in `locale`, or the default-locale version flagged `localeFallback`. */
export async function fetchBlogArticle(
  slug: string,
  locale: Locale,
  contentLanguage?: string | null
) {
  if (
    contentLanguage &&
    /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(contentLanguage)
  ) {
    const result = await fetchBlogArticleIn(slug, contentLanguage as Locale)

    return result ? { ...result, localeFallback: false } : undefined
  }

  return withLocaleFallback(locale, (l) => fetchBlogArticleIn(slug, l))
}

async function fetchBlogArticleIn(slug: string, locale: Locale) {
  const dm = await draftMode()
  try {
    return (await PublicStrapiClient.fetchAPI(
      `/blog-articles/detail/${encodeURIComponent(slug)}`,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
      }
    )) as APIResponse<BlogArticleDetail>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching blog article '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

export async function fetchRecentBlogArticles(locale: Locale) {
  const dm = await draftMode()
  try {
    return (await PublicStrapiClient.fetchAPI("/blog-articles", {
      locale,
      status: dm.isEnabled ? "draft" : "published",

      populate: {
        heroImage: true,
        section: { fields: ["name", "slug"] },
        category: { fields: ["name", "slug"] },
      } as any,

      fields: [
        "title",
        "slug",
        "summary",
        "author",
        "featured",
        "publicationDate",
        "publishedAt",
        "updatedAt",
      ] as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sort: ["publicationDate:desc", "id:desc"] as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      pagination: { pageSize: 24 } as any,
    })) as APIResponseCollection<BlogArticleSummary>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching recent blog articles for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

type NamedPlace = { name?: string | null } | null

/** A Journal list entry: the summary plus what its card derives from. */
export type JournalArticleItem = BlogArticleSummary & {
  /** Body blocks, fetched only to estimate the reading time. */
  body?: { __component: string }[] | null
  /** Linked libraries, for the "Radlett, England" place label. */
  libraries?:
    | {
        name?: string | null
        area?: NamedPlace
        region?: NamedPlace
        country?: NamedPlace
      }[]
    | null
}

type JournalPagination = {
  page: number
  pageSize: number
  pageCount: number
  total: number
}

/**
 * One page of Journal articles in `locale`, optionally in one section or
 * limited to given documents. `sort` is a Strapi sort list.
 */
export async function fetchJournalArticles({
  locale,
  section,
  documentIds,
  sort,
  page,
  pageSize,
}: {
  locale: Locale
  section?: string | null
  documentIds?: string[]
  sort: string[]
  page: number
  pageSize: number
}): Promise<{
  data: JournalArticleItem[]
  meta: { pagination: JournalPagination }
}> {
  const dm = await draftMode()
  const filters: Record<string, unknown> = {}
  if (section) filters.section = { slug: { $eq: section } }
  if (documentIds) filters.documentId = { $in: documentIds }
  try {
    return (await PublicStrapiClient.fetchAPI("/blog-articles", {
      locale,
      status: dm.isEnabled ? "draft" : "published",
      filters: filters as any,
      populate: {
        heroImage: true,
        section: { fields: ["name", "slug", "icon", "tint"] },
        body: true,
        libraries: {
          fields: ["name"],
          populate: {
            area: { fields: ["name"] },
            region: { fields: ["name"] },
            country: { fields: ["name"] },
          },
        },
      } as any,
      fields: [
        "title",
        "slug",
        "summary",
        "author",
        "featured",
        "publicationDate",
        "publishedAt",
        "updatedAt",
      ] as any,
      sort: sort as any,
      pagination: { page, pageSize } as any,
    })) as {
      data: JournalArticleItem[]
      meta: { pagination: JournalPagination }
    }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching Journal articles (section '${section ?? "all"}', locale '${locale}')`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return {
      data: [],
      meta: { pagination: { page, pageSize, pageCount: 0, total: 0 } },
    }
  }
}

/**
 * How many Journal articles `locale` has, in one section or overall. Any
 * Strapi locale, not only the ones the site routes.
 */
export async function countJournalArticles(
  locale: string,
  section?: string | null
): Promise<number> {
  const dm = await draftMode()
  try {
    const res = (await PublicStrapiClient.fetchAPI("/blog-articles", {
      locale: locale as Locale,
      status: dm.isEnabled ? "draft" : "published",
      ...(section
        ? { filters: { section: { slug: { $eq: section } } } as any }
        : {}),
      fields: ["slug"] as any,
      pagination: { page: 1, pageSize: 1 } as any,
    })) as { meta?: { pagination?: { total?: number } } }

    return res.meta?.pagination?.total ?? 0
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error counting Journal articles (section '${section ?? "all"}', locale '${locale}')`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return 0
  }
}

export async function fetchBlogSections(locale: Locale) {
  return withLocaleNavigation(locale, fetchBlogSectionsIn)
}

async function fetchBlogSectionsIn(locale: Locale) {
  try {
    return (await PublicStrapiClient.fetchAPI("/blog-sections", {
      locale,
      fields: ["name", "slug", "description", "icon", "tint"] as any,
      sort: ["name:asc"] as any,
      pagination: { pageSize: 50 } as any,
    })) as APIResponseCollection<BlogSection>
  } catch (e: unknown) {
    logNonBlockingError({
      message: "Error fetching blog sections",
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

export async function fetchAllBlogArticleSlugs(locale: Locale) {
  try {
    return (await PublicStrapiClient.fetchAPI("/blog-articles/slugs", {
      locale,
      status: "published",
    })) as {
      data: {
        slug: string
        locale?: string | null
        section?: { slug?: string | null } | null
      }[]
    }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching all blog article slugs for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

// ------ Wiki fetching functions

export type WikiCategorySummary = {
  documentId: string
  name?: string | null
  slug?: string | null
  description?: string | null
  icon?: IconHubValue | null
  order?: number | null
  tagLabel?: string | null
}

export type WikiSection = {
  documentId: string
  name: string
  label?: string | null
  slug: string
  description?: string | null
  order?: number | null
  /** Iconify id for the section's icon, e.g. "mdi:code-tags". */
  icon?: string | null
}

export type WikiArticleStatus =
  | "stable"
  | "beta"
  | "experimental"
  | "draft"
  | "deprecated"

export type WikiArticleSummary = {
  documentId: string
  title?: string | null
  slug?: string | null
  summary?: string | null
  author?: string | null
  featured?: boolean | null
  priority?: number | null
  publicationDate?: string | null
  publishedAt?: string | null
  updatedAt?: string | null
  heroImage?: MediaItem | null
  section?: WikiSection | null
  category?: CategorySummary | null
  articleStatus?: WikiArticleStatus | null
  /** Docs section keys from the editor, home first. */
  docsSections?: string[] | null
}

export type WikiContributor = {
  documentId: string
  username?: string | null
  avatar?: { url?: string | null } | null
}

export type WikiArticleDetail = WikiArticleSummary &
  ArticleContextData & {
    availableLocales?: string[]
    body?: ArticleBodyBlock[] | null
    contributors?: WikiContributor[] | null
    relatedArticles?: WikiArticleSummary[] | null
    seo?: LibrarySeoData | null
  }

export type WikiLandingData = {
  quickStartCards?: WikiArticleSummary[] | null
  heroEyebrow?: string | null
  heroTitle?: string | null
  heroText?: string | null
  version?: string | null
}

/** The CMS-selected entry articles, in the editor's display order. */
export async function fetchWikiLanding(locale: Locale) {
  return withLocaleFallback(locale, fetchWikiLandingIn)
}

async function fetchWikiLandingIn(locale: Locale) {
  try {
    return (await PublicStrapiClient.fetchAPI("/wiki-landing", {
      locale,
      status: (await isDraftRequest()) ? "draft" : "published",
    })) as APIResponse<WikiLandingData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching wiki landing for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

/**
 * The Knowledge taxonomy: every Wiki Section in display order (`order`,
 * then name). The Knowledge pages, the sitemap and the editor's section
 * picker all read it from here, so a section added in Strapi appears
 * everywhere at once.
 */
export async function fetchWikiSections(locale: Locale) {
  return withLocaleNavigation(locale, fetchWikiSectionsIn)
}

async function fetchWikiSectionsIn(locale: Locale) {
  try {
    return (await PublicStrapiClient.fetchAPI("/wiki-sections", {
      locale,
      fields: ["name", "label", "slug", "description", "order", "icon"] as any,
      sort: ["order:asc", "name:asc"] as any,
      pagination: { pageSize: 50 } as any,
    })) as APIResponseCollection<WikiSection>
  } catch (e: unknown) {
    logNonBlockingError({
      message: "Error fetching wiki sections",
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

/** A Knowledge article in `locale`, or the default-locale version flagged `localeFallback`. */
export async function fetchWikiArticle(
  slug: string,
  locale: Locale,
  contentLanguage?: string | null
) {
  if (
    contentLanguage &&
    /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(contentLanguage)
  ) {
    const result = await fetchWikiArticleIn(slug, contentLanguage as Locale)

    return result ? { ...result, localeFallback: false } : undefined
  }

  return withLocaleFallback(locale, (l) => fetchWikiArticleIn(slug, l))
}

async function fetchWikiArticleIn(slug: string, locale: Locale) {
  const dm = await draftMode()
  try {
    return (await PublicStrapiClient.fetchAPI(
      `/wiki-articles/detail/${encodeURIComponent(slug)}`,
      {
        locale,
        status: dm.isEnabled ? "draft" : "published",
      }
    )) as APIResponse<WikiArticleDetail>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching wiki article '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

export type DocsWikiArticle = WikiArticleSummary & {
  body?: unknown
  readingTimeMinutes?: number | null
}

/**
 * Every published wiki article with its body — the /knowledge front door
 * files these under their Wiki Sections and derives reading time from the body.
 */
export async function fetchDocsWikiArticles(locale: Locale) {
  // draftMode() throws outside a request scope (generateStaticParams) —
  // fall back to published, which is what static params want anyway.
  let isDraft = false
  try {
    isDraft = (await draftMode()).isEnabled
  } catch {
    isDraft = false
  }
  try {
    return (await PublicStrapiClient.fetchAll(
      "api::wiki-article.wiki-article",
      {
        locale,
        status: isDraft ? "draft" : "published",

        populate: {
          section: { fields: ["name", "slug"] },
          category: { fields: ["name", "slug"] },
        } as any,

        fields: [
          "title",
          "slug",
          "summary",
          "author",
          "publicationDate",
          "publishedAt",
          "updatedAt",
          "docsSections",
          "readingTimeMinutes",
          "priority",
        ] as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        sort: ["updatedAt:desc"] as any,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        pagination: { pageSize: 100 } as any,
      }
    )) as APIResponseCollection<DocsWikiArticle>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching docs wiki articles for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

// ------ Legal document fetching functions

export type LegalDocumentNavItem = {
  documentId: string
  title?: string | null
  navLabel?: string | null
  slug?: string | null
  order?: number | null
}

export type LegalSection = {
  id: number
  heading: string
  inShort?: string | null
  /** Strapi blocks JSON. */
  body?: unknown[] | null
}

export type LegalRevision = {
  id: number
  version: string
  /** Date-only ISO string, e.g. "2026-09-01". */
  date: string
  summary: string
  changesUrl?: string | null
}

export type LegalDocumentDetail = LegalDocumentNavItem & {
  heroTitle?: string | null
  lead?: string | null
  updatedAt?: string | null
  publishedAt?: string | null
  summaryPoints?: { id: number; text: string }[] | null
  sections?: LegalSection[] | null
  revisions?: LegalRevision[] | null
  seo?: LibrarySeoData | null
}

/** draftMode() throws outside a request scope (generateStaticParams). */
async function isDraftRequest() {
  try {
    return (await draftMode()).isEnabled
  } catch {
    return false
  }
}

/**
 * Every legal document's tab label and slug, in display order. Pass `status`
 * to skip the draft-mode check (the root layout's footer always wants
 * published documents).
 */
export async function fetchLegalDocuments(
  locale: Locale,
  status?: "draft" | "published"
) {
  const result = await withLocaleNavigation(locale, (l) =>
    fetchLegalDocumentsIn(l, status)
  )

  // The temporary entrance notice has its own link, never a main-site legal tab.
  return {
    ...result,
    data: result.data.filter((doc) => doc.slug !== BETA_LEGAL_SLUG),
  }
}

async function fetchLegalDocumentsIn(
  locale: Locale,
  status?: "draft" | "published"
) {
  try {
    return (await PublicStrapiClient.fetchAPI("/legal-documents/nav", {
      locale,
      status: status ?? ((await isDraftRequest()) ? "draft" : "published"),
    })) as APIResponseCollection<LegalDocumentNavItem>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching legal documents for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return { data: [] }
  }
}

export async function fetchLegalDocument(slug: string, locale: Locale) {
  return withLocaleFallback(locale, (l) => fetchLegalDocumentIn(slug, l))
}

async function fetchLegalDocumentIn(slug: string, locale: Locale) {
  try {
    return (await PublicStrapiClient.fetchAPI(
      `/legal-documents/detail/${encodeURIComponent(slug)}`,
      {
        locale,
        status: (await isDraftRequest()) ? "draft" : "published",
      }
    )) as APIResponse<LegalDocumentDetail>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching legal document '${slug}' for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

// ------ Footer fetching functions

export async function fetchFooter(locale: Locale) {
  return withLocaleFallback(locale, fetchFooterIn)
}

async function fetchFooterIn(locale: Locale) {
  try {
    return (await PublicStrapiClient.fetchOne("api::footer.footer", undefined, {
      locale,
    })) as APIResponse<PopulatedFooterData>
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching footer for locale '${locale}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

// ------ Change history (content-moderation plugin)

export type HistorySource =
  | "submission"
  | "admin"
  | "api_token"
  | "import"
  | "system"
export type HistoryActorKind = "contributor" | "admin" | "token" | "system"
export type HistoryAction =
  | "create"
  | "update"
  | "publish"
  | "unpublish"
  | "delete"

/** Who made a change. `username` only when their activity is public. */
export interface HistoryActor {
  kind: HistoryActorKind | (string & {})
  username: string | null
}

/** One field of a Change Batch. Values only for `library.history`. */
export interface LibraryHistoryField {
  field: string
  summary?: string
  previous?: unknown
  next?: unknown
}

/** One Change Batch: every field one write changed. */
export interface LibraryHistoryBatch {
  batchId: string
  changedAt: string
  action: HistoryAction | (string & {})
  source: HistorySource | (string & {})
  actor: HistoryActor
  fields: LibraryHistoryField[]
  submissionDocumentId: string | null
  references?: LibrarySourceRecord[]
}

export interface HistoryMeta {
  page: number
  pageSize: number
  total: number
}

export interface LibraryHistoryPage {
  origin?: { actor: HistoryActor; references: LibrarySourceRecord[] }
  data: LibraryHistoryBatch[]
  meta: HistoryMeta
}

export interface LibraryHistoryStats {
  /** Oldest first, one entry per month of the window. */
  months: {
    month: string
    batches: number
    fields: number
    contributors: number
  }[]
  byField: { field: string; count: number }[]
  byAction: { action: string; count: number }[]
  /** `YYYY-MM` months in which `lastVerifiedAt` changed. */
  verificationEvents: string[]
}

export type ArticleHistoryKind =
  | "created"
  | "edited"
  | "translated"
  | "published"
  | "unpublished"
  | "deleted"

/** One Article Change. No values, ever. */
export interface ArticleHistoryItem {
  changedAt: string
  kind: ArticleHistoryKind | (string & {})
  locale: string
  actor: HistoryActor
  editSummary: string | null
}

export interface ArticleHistoryPage {
  data: ArticleHistoryItem[]
  meta: HistoryMeta
}

export const HISTORY_PAGE_SIZE = 20

const historyBase = () =>
  `${process.env.STRAPI_URL ?? "http://127.0.0.1:1337"}/api/content-moderation`

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const str = (v: unknown): string | null => (typeof v === "string" ? v : null)
const num = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback

function toActor(v: unknown): HistoryActor {
  const a = isObject(v) ? v : {}

  return { kind: str(a.kind) ?? "system", username: str(a.username) }
}

function toMeta(v: unknown, fallbackPage: number, count: number): HistoryMeta {
  const m = isObject(v) ? v : {}

  return {
    page: num(m.page, fallbackPage),
    pageSize: num(m.pageSize, HISTORY_PAGE_SIZE),
    total: num(m.total, count),
  }
}

/**
 * A batch as the UI may show it. Values are kept only when they were asked
 * for: a public read never carries them, even if Strapi sent some.
 */
function toBatch(v: unknown, values: boolean): LibraryHistoryBatch | null {
  if (!isObject(v)) return null
  const batchId = str(v.batchId)
  const changedAt = str(v.changedAt)
  if (!batchId || !changedAt) return null
  const fields = (Array.isArray(v.fields) ? v.fields : []).flatMap((f) => {
    if (!isObject(f) || typeof f.field !== "string" || f.field === "*")
      return []
    const out: LibraryHistoryField = { field: f.field }
    if (typeof f.summary === "string") out.summary = f.summary
    if (values && "previous" in f) out.previous = f.previous
    if (values && "next" in f) out.next = f.next

    return [out]
  })

  return {
    batchId,
    changedAt,
    action: str(v.action) ?? "update",
    source: str(v.source) ?? "system",
    actor: toActor(v.actor),
    fields,
    submissionDocumentId: str(v.submissionDocumentId),
    references: submittedSourceRecords(v.references),
  }
}

function logHistoryError(message: string, e: unknown) {
  logNonBlockingError({
    message,
    error: {
      error: e instanceof Error ? e.message : String(e),
      stack: e instanceof Error ? e.stack : undefined,
    },
  })
}

/**
 * One page of a library's Change Batches, newest first, or null when
 * Strapi can't answer. `values` asks for previous → next and is honoured
 * only with a `user`, whose bridge headers carry the service secret; the
 * caller decides it from the session's `library.history` entitlement.
 * Without values only service authentication is sent, without user proof;
 * contributor names still depend on current profile privacy, so neither read
 * is persisted in the shared data cache.
 */
export async function fetchLibraryHistory(
  documentId: string,
  {
    page = 1,
    values,
    user,
  }: {
    page?: number
    values: boolean
    user?: { id: string; email: string; name?: string | null } | null
  }
): Promise<LibraryHistoryPage | null> {
  const withValues = values && !!user
  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(HISTORY_PAGE_SIZE),
  })
  if (withValues) qs.set("values", "1")
  try {
    const res = await fetch(
      `${historyBase()}/libraries/${encodeURIComponent(documentId)}/history?${qs}`,
      withValues
        ? { headers: bridgeUserHeaders(user), cache: "no-store" }
        : { headers: strapiServiceHeaders(), cache: "no-store" }
    )
    if (!res.ok) return null
    const json = (await res.json()) as {
      data?: unknown
      meta?: unknown
      origin?: unknown
    }
    const data = (Array.isArray(json.data) ? json.data : []).flatMap((b) => {
      const batch = toBatch(b, withValues)

      return batch ? [batch] : []
    })

    const origin =
      isObject(json.origin) &&
      isObject(json.origin.actor) &&
      json.origin.actor.kind === "contributor"
        ? {
            actor: toActor(json.origin.actor),
            references: submittedSourceRecords(json.origin.references),
          }
        : undefined

    return {
      data,
      meta: toMeta(json.meta, page, data.length),
      ...(origin ? { origin } : {}),
    }
  } catch (e: unknown) {
    logHistoryError(`Error fetching history for library '${documentId}'`, e)

    return null
  }
}

/**
 * A library's change counts for the last 24 months, or null when Strapi
 * can't answer. Accepts the stats bare or wrapped in `{ data }`.
 */
export async function fetchLibraryHistoryStats(
  documentId: string
): Promise<LibraryHistoryStats | null> {
  try {
    const res = await fetch(
      `${historyBase()}/libraries/${encodeURIComponent(documentId)}/history/stats?months=24`,
      { headers: strapiServiceHeaders(), next: { revalidate: 300 } }
    )
    if (!res.ok) return null
    const json = (await res.json()) as unknown
    const raw =
      isObject(json) && isObject(json.data)
        ? json.data
        : isObject(json)
          ? json
          : {}
    if (!Array.isArray(raw.months)) return null

    return {
      months: raw.months.flatMap((m) =>
        isObject(m) && typeof m.month === "string"
          ? [
              {
                month: m.month,
                batches: num(m.batches),
                fields: num(m.fields),
                contributors: num(m.contributors),
              },
            ]
          : []
      ),
      byField: (Array.isArray(raw.byField) ? raw.byField : []).flatMap((f) =>
        isObject(f) && typeof f.field === "string"
          ? [{ field: f.field, count: num(f.count) }]
          : []
      ),
      byAction: (Array.isArray(raw.byAction) ? raw.byAction : []).flatMap(
        (a) =>
          isObject(a) && typeof a.action === "string"
            ? [{ action: a.action, count: num(a.count) }]
            : []
      ),
      verificationEvents: (Array.isArray(raw.verificationEvents)
        ? raw.verificationEvents
        : []
      ).filter((m): m is string => typeof m === "string"),
    }
  } catch (e: unknown) {
    logHistoryError(
      `Error fetching history stats for library '${documentId}'`,
      e
    )

    return null
  }
}

/**
 * The latest Article Changes of a Knowledge (`wiki`) or Journal (`blog`)
 * article, or null when Strapi can't answer.
 */
export async function fetchArticleHistory(
  kind: "wiki" | "blog",
  documentId: string
): Promise<ArticleHistoryPage | null> {
  try {
    const res = await fetch(
      `${historyBase()}/articles/${kind}/${encodeURIComponent(documentId)}/history?page=1&pageSize=${HISTORY_PAGE_SIZE}`,
      { headers: strapiServiceHeaders(), cache: "no-store" }
    )
    if (!res.ok) return null
    const json = (await res.json()) as { data?: unknown; meta?: unknown }
    const data = (Array.isArray(json.data) ? json.data : []).flatMap((r) => {
      if (!isObject(r)) return []
      const changedAt = str(r.changedAt)
      if (!changedAt) return []

      return [
        {
          changedAt,
          kind: str(r.kind) ?? "edited",
          locale: routeLocale(str(r.locale) || routing.defaultLocale),
          actor: toActor(r.actor),
          editSummary: str(r.editSummary),
        },
      ]
    })

    return { data, meta: toMeta(json.meta, 1, data.length) }
  } catch (e: unknown) {
    logHistoryError(`Error fetching history for ${kind} '${documentId}'`, e)

    return null
  }
}

/**
 * How many people follow a library, from the public, anonymous count
 * route. Null when the count can't be read, so the page can leave it out.
 */
export async function fetchLibraryFollowerCount(
  documentId: string | null | undefined
): Promise<number | null> {
  if (!documentId) return null
  const strapiUrl = process.env.STRAPI_URL ?? "http://127.0.0.1:1337"
  try {
    const res = await fetch(
      `${strapiUrl}/api/libraries/${encodeURIComponent(documentId)}/followers`,
      { headers: strapiServiceHeaders(), next: { revalidate: 300 } }
    )
    if (!res.ok) return null
    const json = (await res.json()) as { data?: { followers?: unknown } }
    const n = json.data?.followers

    return typeof n === "number" && Number.isFinite(n) ? n : null
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching follower count for library '${documentId}'`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return null
  }
}

// ── Homepage: community proof + contribution opportunities ────────────────────

export type HomepageStats = {
  libraries: number
  countries: number
  contributors: number
  contributionsThisMonth: number
}

/** Live community counts from the custom `/homepage/stats` route. */
export async function fetchHomepageStats(): Promise<HomepageStats | null> {
  const strapiUrl = process.env.STRAPI_URL ?? "http://127.0.0.1:1337"
  try {
    const res = await fetch(`${strapiUrl}/api/homepage/stats`, {
      headers: strapiServiceHeaders(),
      next: { revalidate: 300 },
    })
    if (!res.ok) return null
    const json = (await res.json()) as { data?: HomepageStats }

    return json.data ?? null
  } catch (e: unknown) {
    logNonBlockingError({
      message: "Error fetching homepage stats",
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return null
  }
}

export type IncompleteLibrary = {
  documentId: string
  slug: string
  name: string
  place: string
  libraryType?: string | null
  percent: number
  /** `computeCompleteness` section keys that aren't filled yet. */
  missing: string[]
}

type IncompleteLibraryEntry = {
  documentId: string
  slug?: string | null
  name?: string | null
  city?: string | null
  region?: { name?: string | null } | null
  country?: { name?: string | null } | null
} & Parameters<typeof computeCompleteness>[0]

/** The library fields `computeCompleteness` and the task card read. */
const INCOMPLETE_LIBRARY_FIELDS = [
  "slug",
  "name",
  "city",
  "completeness",
  "openingTimes",
  "mobileTimetable",
  "absentFacilities",
  "streetAddress",
  "location",
  "description",
  "summary",
  "foundedYear",
  "openedYear",
  "website",
  "phone",
  "email",
]

/**
 * Published libraries with gaps, least complete first — the raw material for
 * "help complete the map" tasks on the homepage and the contribute hub.
 * Strapi keeps a `completeness` integer on each library, so the least
 * complete hundred come back in one page instead of a name-sorted sample.
 */
export async function fetchIncompleteLibraries(): Promise<IncompleteLibrary[]> {
  const strapiUrl = process.env.STRAPI_URL ?? "http://127.0.0.1:1337"
  const apiToken = process.env.STRAPI_REST_READONLY_API_KEY
  try {
    const params = new URLSearchParams({
      status: "published",
      "pagination[pageSize]": "100",
      "sort[0]": "completeness:asc",
      "sort[1]": "name:asc",
      ...Object.fromEntries(
        INCOMPLETE_LIBRARY_FIELDS.map((field, i) => [`fields[${i}]`, field])
      ),
      "populate[libraryType][fields][0]": "name",
      "populate[homeLibrary][fields][0]": "name",
      "populate[heroImage][fields][0]": "url",
      "populate[accessibility][fields][0]": "name",
      "populate[services][fields][0]": "name",
      "populate[amenities][fields][0]": "name",
      "populate[collectionStats]": "true",
      "populate[country][fields][0]": "name",
      "populate[region][fields][0]": "name",
    })
    const res = await fetch(`${strapiUrl}/api/libraries?${params}`, {
      next: { revalidate: 300, tags: ["strapi", "library"] },
      headers: apiToken ? { Authorization: `Bearer ${apiToken}` } : {},
    })
    if (!res.ok) return []
    const json = (await res.json()) as { data?: IncompleteLibraryEntry[] }

    return (json.data ?? [])
      .filter((entry) => entry.slug && entry.name)
      .map((entry) => {
        const { filled, total, sections } = computeCompleteness(entry)

        return {
          documentId: entry.documentId,
          slug: entry.slug!,
          name: entry.name!,
          libraryType: libraryTypeName(entry.libraryType),
          place: [entry.city, entry.region?.name, entry.country?.name]
            .filter(Boolean)
            .join(", "),
          percent: Math.round((filled / total) * 100),
          missing: sections.filter((s) => !s.filled).map((s) => s.key),
        }
      })
      .filter((record) => record.missing.length > 0)
      .sort((a, b) => a.percent - b.percent)
  } catch (e: unknown) {
    logNonBlockingError({
      message: "Error fetching incomplete libraries",
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return []
  }
}

// ── Index editor ───────────────────────────────────────────────────────────

export type LibraryForEditing = Record<string, unknown> & {
  documentId: string
  slug?: string | null
  name?: string | null
  entityRef?: string | null
  continent?: { documentId: string; name?: string | null } | null
  country?: { documentId: string; name?: string | null } | null
  region?: { documentId: string; name?: string | null } | null
  area?: { documentId: string; name?: string | null } | null
  services?: { documentId: string }[] | null
  amenities?: { documentId: string }[] | null
  accessibility?: { documentId: string }[] | null
  socialLinks?:
    | { platform: string; url: string; label?: string | null }[]
    | null
  heroImage?: MediaItem | null
}

/**
 * A published library with everything the Index editor prefills: the atlas
 * hierarchy, facility relations, social links, hours and the hero image.
 * A missing translation falls back to the default locale (`localeFallback`).
 */
export async function fetchLibraryForEditing(slug: string, locale: Locale) {
  return withLocaleFallback(locale, (l) => fetchLibraryForEditingIn(slug, l))
}

async function fetchLibraryForEditingIn(slug: string, locale: Locale) {
  try {
    // The detail shape carries `socialLinks` and the long text the editor
    // prefills; the list route does not.
    // Editing and pre-submit comparisons require the current published values,
    // even when ordinary public pages use their tagged five-minute cache.
    return await fetchLibraryBySlug<LibraryForEditing>(
      slug,
      {
        locale,
        status: "published",
      },
      { next: { revalidate: 0 } }
    )
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching library '${slug}' for editing`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })
  }
}

// ── Knowledge editor ───────────────────────────────────────────────────────

export type ArticleForEditing = {
  sources?: ArticleSource[] | null
  availableLocales?: string[]
  publicationDate?: string | null
  publishedAt?: string | null
  documentId: string
  slug: string
  locale?: string | null
  title?: string | null
  summary?: string | null
  body?: unknown
  docsSections?: unknown
  section?: { slug?: string | null } | null
  topics?:
    | { documentId: string; name?: string | null; slug?: string | null }[]
    | null
  libraries?:
    | { documentId: string; name?: string | null; slug?: string | null }[]
    | null
  continents?:
    | { documentId: string; name?: string | null; slug?: string | null }[]
    | null
  countries?:
    | { documentId: string; name?: string | null; slug?: string | null }[]
    | null
  regions?:
    | { documentId: string; name?: string | null; slug?: string | null }[]
    | null
  areas?:
    | { documentId: string; name?: string | null; slug?: string | null }[]
    | null
  eventMentions?:
    | {
        id?: number
        citationId?: string
        eventDocumentId?: string | null
        title?: string | null
        startTime?: string | null
        endTime?: string | null
        timezone?: string | null
        url?: string | null
        library?: {
          documentId: string
          name?: string | null
          slug?: string | null
        } | null
        event?: { documentId: string; title?: string | null } | null
      }[]
    | null
  localizations?: { locale?: string | null }[] | null
  contributors?: { username?: string | null }[] | null
  updatedAt?: string | null
}

/**
 * One Knowledge or Journal article with everything the editor prefills:
 * body, taxonomy, tags and which languages it already exists in.
 */
export async function fetchArticleForEditing(
  kind: "knowledge" | "journal",
  slug: string,
  locale: Locale
) {
  const path = kind === "knowledge" ? "/wiki-articles" : "/blog-articles"
  try {
    const res = (await PublicStrapiClient.fetchAPI(path, {
      locale,
      status: "published",
      filters: { slug: { $eq: slug } } as any,
      populate: {
        body: { populate: "*" },
        section: { fields: ["name", "slug"] },
        topics: { fields: ["name", "slug"] },
        libraries: { fields: ["name", "slug"] },
        continents: { fields: ["name", "slug"] },
        countries: { fields: ["name", "slug"] },
        regions: { fields: ["name", "slug"] },
        areas: { fields: ["name", "slug"] },
        ...(kind === "journal"
          ? {
              sources: true,
              eventMentions: {
                populate: {
                  library: { fields: ["name", "slug"] },
                  event: { fields: ["title"] },
                },
              },
            }
          : {}),
        localizations: { fields: ["locale"] },
        contributors: { fields: ["username"] },
      } as any,
      pagination: { pageSize: 1 } as any,
    })) as APIResponseCollection<ArticleForEditing>

    const article = res.data?.[0]
    if (!article) return null
    const variants = (await PublicStrapiClient.fetchAPI(
      `${path}/published-locales/${encodeURIComponent(article.documentId)}`
    )) as { data?: string[] }

    return {
      ...article,
      availableLocales: (variants.data ?? []).map(routeLocale),
    }
  } catch (e: unknown) {
    logNonBlockingError({
      message: `Error fetching ${kind} article '${slug}' for editing`,
      error: {
        error: e instanceof Error ? e.message : String(e),
        stack: e instanceof Error ? e.stack : undefined,
      },
    })

    return null
  }
}
