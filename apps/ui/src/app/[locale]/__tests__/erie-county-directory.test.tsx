import { renderToStaticMarkup } from "react-dom/server"
import { beforeEach, expect, it, vi } from "vitest"

import ErieCountyDirectory, {
  generateMetadata,
} from "@/app/[locale]/(dashboard)/[continent]/[country]/[region]/areas/[area]/page"
import type * as MeilisearchModule from "@/lib/meilisearch"
import {
  ERIE_COUNTY_DIRECTORY_PATH,
  ERIE_COUNTY_REGION_PATH,
} from "@/lib/seo/erie-county"

const { search } = vi.hoisted(() => ({ search: vi.fn() }))
vi.mock("@/lib/meilisearch", async (importOriginal) => ({
  ...(await importOriginal<typeof MeilisearchModule>()),
  meiliClient: { index: () => ({ search }) },
}))
vi.mock("@/lib/navigation", () => ({ routing: { defaultLocale: "en" } }))
vi.mock("@/lib/general-helpers", () => ({ isProduction: () => true }))
vi.mock("next-intl/server", () => ({ setRequestLocale: vi.fn() }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound")
  },
}))

const erie = {
  locale: "en",
  continent: "north-america",
  country: "united-states",
  region: "new-york",
  area: "erie-county-ny",
}
const props = { params: Promise.resolve(erie) }

beforeEach(() => {
  search.mockReset()
})

it("links every published county record in the initial HTML", async () => {
  const data = Array.from({ length: 40 }, (_, i) => ({
    slug: `record-${i}`,
    name: `Library ${i}`,
    city: i < 24 ? "Buffalo" : "Amherst",
  }))
  search.mockResolvedValue({ hits: data, totalPages: 1 })
  const html = renderToStaticMarkup(await ErieCountyDirectory(props))

  expect(search).toHaveBeenCalledWith("", {
    filter:
      'continent_slug = "north-america" AND country_slug = "united-states" AND region_slug = "new-york" AND area_slug = "erie-county-ny" AND locale = "en"',
    hitsPerPage: 100,
    attributesToRetrieve: ["slug", "name", "city"],
    sort: ["name:asc", "id:asc"],
    page: 1,
  })
  expect(html).toContain(`href="${ERIE_COUNTY_REGION_PATH}"`)
  for (const { slug } of data) {
    expect(html).toContain(`href="${ERIE_COUNTY_REGION_PATH}/${slug}"`)
  }
  expect(html).toMatch(/<h2[^>]*>Amherst<\/h2>/)
})

it("indexes only the canonical English pilot route", async () => {
  expect(await generateMetadata(props)).toMatchObject({
    alternates: { canonical: ERIE_COUNTY_DIRECTORY_PATH },
    robots: { index: true, follow: true },
  })
  await expect(
    ErieCountyDirectory({
      params: Promise.resolve({ ...erie, region: "ohio" }),
    })
  ).rejects.toThrow("notFound")
  await expect(
    ErieCountyDirectory({ params: Promise.resolve({ ...erie, locale: "fr" }) })
  ).rejects.toThrow("notFound")
  expect(search).not.toHaveBeenCalled()
})

it("renders later search pages into the same directory", async () => {
  search
    .mockResolvedValueOnce({
      hits: [{ slug: "one", name: "First Library", city: "Buffalo" }],
      totalPages: 2,
    })
    .mockResolvedValueOnce({
      hits: [{ slug: "two", name: "Second Library", city: "Buffalo" }],
      totalPages: 2,
    })
  const html = renderToStaticMarkup(await ErieCountyDirectory(props))

  expect(search).toHaveBeenLastCalledWith(
    "",
    expect.objectContaining({ page: 2 })
  )
  expect(html).toContain(`href="${ERIE_COUNTY_REGION_PATH}/one"`)
  expect(html).toContain(`href="${ERIE_COUNTY_REGION_PATH}/two"`)
})

it("lets an upstream outage fail the render instead of returning an empty directory", async () => {
  search.mockRejectedValue(new Error("Library index unavailable"))
  await expect(ErieCountyDirectory(props)).rejects.toThrow(
    "Library index unavailable"
  )
})
