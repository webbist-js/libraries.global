import { beforeEach, expect, it, vi } from "vitest"

const { fetchAPI } = vi.hoisted(() => ({ fetchAPI: vi.fn() }))
vi.mock("@/lib/strapi-api", () => ({ PublicStrapiClient: { fetchAPI } }))
vi.mock("@/lib/logging", () => ({ logNonBlockingError: vi.fn() }))
vi.mock("next/headers", () => ({
  draftMode: async () => ({ isEnabled: false }),
}))
vi.mock("@/lib/navigation", () => ({
  routing: { defaultLocale: "en", locales: ["en", "ja", "zh-TW"] },
}))
const { fetchLibrary } = await import("../server")
beforeEach(() => fetchAPI.mockReset())

it("keeps a Japanese library translation on the same document and route", async () => {
  const library = {
    documentId: "same-library",
    slug: "library",
    name: "図書館",
  }
  fetchAPI.mockResolvedValueOnce({ data: [library] })
  expect(await fetchLibrary("library", "ja")).toEqual({
    data: library,
    meta: {},
    localeFallback: false,
  })
  expect(fetchAPI).toHaveBeenCalledTimes(1)
  expect(fetchAPI).toHaveBeenCalledWith(
    "/libraries/by-slug/library",
    { locale: "ja", status: "published" },
    undefined
  )
})

it("keeps a Taiwan source-language library on the same document and route", async () => {
  const library = {
    documentId: "same-library",
    slug: "library",
    name: "臺北市立圖書館",
  }
  fetchAPI.mockResolvedValueOnce({ data: [library] })
  expect(await fetchLibrary("library", "zh-TW")).toEqual({
    data: library,
    meta: {},
    localeFallback: false,
  })
  expect(fetchAPI).toHaveBeenCalledWith(
    "/libraries/by-slug/library",
    { locale: "zh-TW", status: "published" },
    undefined
  )
})

it.each(["empty", "disabled"])(
  "falls back to English while Japanese content is %s",
  async (state) => {
    if (state === "disabled")
      fetchAPI.mockRejectedValueOnce(
        new Error(JSON.stringify({ status: 400, message: "Invalid locale" }))
      )
    else fetchAPI.mockResolvedValueOnce({ data: [] })
    const library = {
      documentId: "same-library",
      slug: "library",
      name: "Library",
    }
    fetchAPI.mockResolvedValueOnce({ data: [library] })
    expect(await fetchLibrary("library", "ja")).toEqual({
      data: library,
      meta: {},
      localeFallback: true,
    })
    expect(fetchAPI.mock.calls.map(([, params]) => params.locale)).toEqual([
      "ja",
      "en",
    ])
  }
)

it.each(["empty", "disabled"])(
  "falls back to English while Taiwan content is %s",
  async (state) => {
    if (state === "disabled")
      fetchAPI.mockRejectedValueOnce(
        new Error(
          JSON.stringify({ status: 400, message: "invalid_library_query" })
        )
      )
    else fetchAPI.mockResolvedValueOnce({ data: [] })
    const library = {
      documentId: "same-library",
      slug: "library",
      name: "Taipei Public Library",
    }
    fetchAPI.mockResolvedValueOnce({ data: [library] })
    expect(await fetchLibrary("library", "zh-TW")).toEqual({
      data: library,
      meta: {},
      localeFallback: true,
    })
    expect(fetchAPI.mock.calls.map(([, params]) => params.locale)).toEqual([
      "zh-TW",
      "en",
    ])
  }
)

it("keeps a successful empty lookup as a confirmed miss", async () => {
  fetchAPI.mockResolvedValueOnce({ data: [] })

  expect(await fetchLibrary("missing-library", "en")).toEqual({
    data: null,
    meta: {},
    localeFallback: false,
  })
})

it("rejects malformed slugs without contacting the CMS", async () => {
  expect((await fetchLibrary("invalid slug", "en"))?.data).toBeNull()
  expect(fetchAPI).not.toHaveBeenCalled()
})

it.each(["en", "ja", "zh-TW"] as const)(
  "propagates a CMS outage during the %s lookup",
  async (locale) => {
    const error = new Error(JSON.stringify({ status: 503 }))
    fetchAPI.mockRejectedValueOnce(error)

    await expect(fetchLibrary("library", locale)).rejects.toBe(error)
    expect(fetchAPI).toHaveBeenCalledTimes(1)
  }
)

it("propagates a failure during a missing translation's English fallback", async () => {
  const error = new Error("fetch failed")
  fetchAPI.mockResolvedValueOnce({ data: [] }).mockRejectedValueOnce(error)

  await expect(fetchLibrary("library", "ja")).rejects.toBe(error)
})

it("treats a malformed successful CMS response as an error", async () => {
  fetchAPI.mockResolvedValueOnce({})

  await expect(fetchLibrary("library", "en")).rejects.toThrow(
    "Invalid response from library lookup"
  )
})
