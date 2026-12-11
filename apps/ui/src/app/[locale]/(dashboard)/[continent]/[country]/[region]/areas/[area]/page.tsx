import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { setRequestLocale } from "next-intl/server"

import { MainContent } from "@/components/ds/MainContent"
import { Container } from "@/components/elementary/Container"
import { JsonLd } from "@/components/seo/JsonLd"
import { meiliClient, withSearchLocale } from "@/lib/meilisearch"
import {
  ERIE_COUNTY_AREA_SLUG,
  ERIE_COUNTY_DIRECTORY_LOCALE,
  ERIE_COUNTY_DIRECTORY_PATH,
  ERIE_COUNTY_REGION_PATH,
  ERIE_COUNTY_REGION_SLUG,
} from "@/lib/seo/erie-county"
import { buildBreadcrumbSchema } from "@/lib/seo/json-ld"
import { absoluteUrl, buildMetadata } from "@/lib/seo/metadata"

export const dynamic = "force-static"
export const revalidate = 300

const title = "Libraries in Erie County, New York"
const description =
  "Browse Libraries Global’s Erie County directory by town, with links to individual library records in Buffalo and across the county."

type DirectoryPageProps = {
  params: Promise<{
    locale: string
    continent: string
    country: string
    region: string
    area: string
  }>
}

type DirectoryLibrary = { slug: string; name: string; city?: string | null }

function directoryLocale({
  locale,
  continent,
  country,
  region,
  area,
}: Awaited<DirectoryPageProps["params"]>): typeof ERIE_COUNTY_DIRECTORY_LOCALE {
  if (
    locale !== ERIE_COUNTY_DIRECTORY_LOCALE ||
    `/${continent}/${country}/${region}/areas/${area}` !==
      ERIE_COUNTY_DIRECTORY_PATH
  )
    notFound()

  return ERIE_COUNTY_DIRECTORY_LOCALE
}

export function generateStaticParams() {
  return []
}

export async function generateMetadata({
  params,
}: DirectoryPageProps): Promise<Metadata> {
  const locale = directoryLocale(await params)

  return buildMetadata({
    title,
    description,
    path: ERIE_COUNTY_DIRECTORY_PATH,
    locale,
    alternateLocales: [locale],
  })
}

export default async function ErieCountyDirectory({
  params,
}: DirectoryPageProps) {
  const locale = directoryLocale(await params)
  setRequestLocale(locale)

  // The CMS core list route does not accept area filters. Use the same
  // published-library index as the finder, without its status or type filters.
  const index = meiliClient.index("library")
  const options = {
    filter: withSearchLocale(
      [
        'continent_slug = "north-america"',
        'country_slug = "united-states"',
        `region_slug = "${ERIE_COUNTY_REGION_SLUG}"`,
        `area_slug = "${ERIE_COUNTY_AREA_SLUG}"`,
      ],
      locale
    ),
    hitsPerPage: 100,
    attributesToRetrieve: ["slug", "name", "city"],
    sort: ["name:asc", "id:asc"],
  }
  const searchPage = (page: number) =>
    index.search<DirectoryLibrary, typeof options & { page: number }>("", {
      ...options,
      page,
    })
  const first = await searchPage(1)
  const libraries = [...first.hits]
  for (let page = 2; page <= first.totalPages; page++) {
    const result = await searchPage(page)
    libraries.push(...result.hits)
  }

  const towns = new Map<string, { slug: string; name: string }[]>()
  for (const { slug, name, city } of libraries) {
    if (!slug || !name) continue
    const town = city?.trim() || "Town not recorded"
    const entries = towns.get(town) ?? []
    entries.push({ slug, name })
    towns.set(town, entries)
  }
  const sortedTowns = [...towns].sort(([left], [right]) =>
    left.localeCompare(right, locale)
  )

  return (
    <MainContent>
      <JsonLd
        data={buildBreadcrumbSchema([
          { name: "Home", url: absoluteUrl("", locale) },
          {
            name: "New York",
            url: absoluteUrl(ERIE_COUNTY_REGION_PATH, locale),
          },
          {
            name: "Erie County",
            url: absoluteUrl(ERIE_COUNTY_DIRECTORY_PATH, locale),
          },
        ])}
      />
      <Container className="py-10 sm:py-14">
        <nav aria-label="Breadcrumb" className="mb-6 text-sm">
          <ol className="flex flex-wrap items-center gap-2">
            <li>
              <Link className="underline" href="/">
                Home
              </Link>
            </li>
            <li>
              <span aria-hidden="true" className="me-2">
                /
              </span>
              <Link className="underline" href={ERIE_COUNTY_REGION_PATH}>
                New York
              </Link>
            </li>
            <li aria-current="page">
              <span aria-hidden="true" className="me-2">
                /
              </span>
              Erie County
            </li>
          </ol>
        </nav>
        <h1 className="type-h1">{title}</h1>
        <p className="mt-3 max-w-prose">
          Browse the library records in our index by town. Each record shows the
          visit information we have documented.
        </p>
        {sortedTowns.length > 0 ? (
          <div className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {sortedTowns.map(([town, townLibraries]) => (
              <section key={town}>
                <h2 className="type-h3 mb-3">{town}</h2>
                <ul className="space-y-2">
                  {townLibraries.map(({ slug, name }) => (
                    <li key={slug}>
                      <Link
                        className="underline underline-offset-4"
                        href={`${ERIE_COUNTY_REGION_PATH}/${slug}`}
                        prefetch={false}
                      >
                        {name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="mt-8">No library records are listed for Erie County.</p>
        )}
      </Container>
    </MainContent>
  )
}
