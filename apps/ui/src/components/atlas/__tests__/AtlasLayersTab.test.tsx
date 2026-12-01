// @vitest-environment happy-dom
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"

import {
  LAYERS,
  LAYER_GROUPS,
  toggleLayer,
  type LayerId,
  type AccessibilityView,
} from "@/components/atlas/atlas.logic"
import { AccessibilityControls } from "@/components/atlas/AtlasAccessibility"
import { AtlasAccessibilityAnalysis } from "@/components/atlas/AtlasAccessibilityAnalysis"
import { AtlasLayersTab } from "@/components/atlas/AtlasLayersTab"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@/test/render"

// Icon loading schedules network callbacks beyond the lifetime of the test DOM.
vi.mock("@iconify/react", () => ({ Icon: () => null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
const sidebar = {
  tier: "public" as const,
  active: ["pins"] as LayerId[],
  onAccessibilityAnalysis: vi.fn(),
  onToggle: vi.fn(),
  onClear: vi.fn(),
  heatOpacity: 0.7,
  onHeatOpacity: vi.fn(),
  onSignIn: vi.fn(),
  onSeePlans: vi.fn(),
}
it("organises every layer by purpose and keeps unbuilt layers disabled on every plan", () => {
  const { rerender } = render(<AtlasLayersTab {...sidebar} />)
  expect(
    within(screen.getByRole("region", { name: "Locations" })).getByRole(
      "switch",
      { name: "Library locations" }
    )
  ).toBeTruthy()
  expect(
    within(
      screen.getByRole("region", { name: "Patterns and distribution" })
    ).getByRole("switch", { name: "Library density" })
  ).toBeTruthy()
  expect(
    within(
      screen.getByRole("region", { name: "Library characteristics" })
    ).getByRole("button", { name: "Open accessibility analysis" })
  ).toBeTruthy()
  expect(
    within(
      screen.getByRole("region", { name: "Access and coverage" })
    ).getByRole("switch", { name: "Library access (sign in to use)" })
  ).toBeTruthy()
  expect(
    screen.getByRole("region", { name: "Reference geography" })
  ).toBeTruthy()
  for (const tier of ["public", "free", "explorer", "reach"] as const) {
    rerender(<AtlasLayersTab {...sidebar} tier={tier} />)
    for (const def of LAYERS.filter((layer) => !layer.ready)) {
      const group = LAYER_GROUPS.find((item) => item.id === def.group)!
      const toggle = within(
        screen.getByRole("region", { name: group.name })
      ).getByRole("switch", {
        name: def.name,
      }) as HTMLButtonElement
      expect(toggle.disabled).toBe(true)
      expect(toggle.getAttribute("aria-checked")).toBe("false")
      fireEvent.click(toggle)
    }
  }
  expect(sidebar.onToggle).not.toHaveBeenCalled()
  expect(sidebar.onSignIn).not.toHaveBeenCalled()
  expect(sidebar.onSeePlans).not.toHaveBeenCalled()
})
it("shows Coming soon without account badges or suggesting access can unlock it", () => {
  render(<AtlasLayersTab {...sidebar} tier="explorer" />)
  expect(screen.queryByText(/Planned layers/)).toBeNull()
  for (const def of LAYERS.filter((layer) => !layer.ready)) {
    const item = screen
      .getByRole("switch", { name: def.name })
      .closest("[data-layer]")! as HTMLElement
    expect(within(item).getByText("Coming soon")).toBeTruthy()
    expect(within(item).queryByText("Account")).toBeNull()
    expect(within(item).queryByText("Free account")).toBeNull()
  }
  expect(screen.getByText(/Library facts are free for everyone/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "How access works" }))
  expect(sidebar.onSeePlans).toHaveBeenCalledOnce()
})
it("keeps location pins on and locks both controls while a marker layer needs them", () => {
  function Harness() {
    const [active, setActive] = useState<LayerId[]>([])

    return (
      <AtlasLayersTab
        {...sidebar}
        tier="free"
        active={active}
        onToggle={(id) =>
          setActive((current) => toggleLayer(current, id).layers)
        }
        onClear={() => setActive([])}
      />
    )
  }
  render(<Harness />)
  const pins = () =>
    screen.getByRole("switch", {
      name: "Library locations",
    }) as HTMLButtonElement
  expect(pins().disabled).toBe(false)
  expect(pins().getAttribute("aria-checked")).toBe("false")
  fireEvent.click(screen.getByRole("switch", { name: "Accessibility" }))
  expect(pins().getAttribute("aria-checked")).toBe("true")
  expect(pins().disabled).toBe(true)
  expect(screen.getByText("Needed by Accessibility")).toBeTruthy()
  expect(pins().getAttribute("aria-describedby")).toBe("atlas-pins-required")
  expect(screen.queryByRole("region", { name: "Active layers" })).toBeNull()
  fireEvent.click(pins())
  expect(pins().getAttribute("aria-checked")).toBe("true")

  fireEvent.click(screen.getByRole("switch", { name: "Record completeness" }))
  expect(pins().disabled).toBe(true)
  expect(screen.getByText("Needed by Record completeness")).toBeTruthy()
  expect(
    screen
      .getByRole("switch", { name: "Accessibility" })
      .getAttribute("aria-checked")
  ).toBe("false")
  fireEvent.click(screen.getByRole("switch", { name: "Record completeness" }))
  expect(pins().disabled).toBe(false)
  expect(pins().getAttribute("aria-checked")).toBe("true")
  expect(pins().hasAttribute("aria-describedby")).toBe(false)
  fireEvent.click(pins())
  expect(pins().getAttribute("aria-checked")).toBe("false")

  fireEvent.click(screen.getByRole("switch", { name: "Opening hours" }))
  expect(pins().disabled).toBe(true)
  expect(pins().getAttribute("aria-checked")).toBe("true")
  fireEvent.click(screen.getByRole("button", { name: "Turn all off" }))
  expect(screen.getByText("None on")).toBeTruthy()
  expect(pins().disabled).toBe(false)
  expect(pins().getAttribute("aria-checked")).toBe("false")
})
it("opens the analysis panel for signed-out readers without an inline dropdown or sign-in redirect", () => {
  render(<AtlasLayersTab {...sidebar} />)
  fireEvent.click(
    screen.getByRole("button", { name: "Open accessibility analysis" })
  )
  fireEvent.click(screen.getByRole("switch", { name: /Accessibility/ }))
  expect(sidebar.onAccessibilityAnalysis).toHaveBeenCalledTimes(2)
  expect(sidebar.onSignIn).not.toHaveBeenCalled()
  expect(screen.queryByRole("checkbox")).toBeNull()
})
it("opens an active layer from its label while keeping its explanation and switch independent", () => {
  const onInspect = vi.fn()
  render(
    <AtlasLayersTab
      {...sidebar}
      tier="explorer"
      active={["pins", "population"]}
      onInspect={onInspect}
      summaries={{ population: "United Kingdom · GHS-POP 2020 · R2023A" }}
    />
  )
  const open = screen.getByRole("button", { name: "Open Population density" })
  expect(within(open).getByText("Population density")).toBeTruthy()
  expect(within(open).getByText(/United Kingdom · GHS-POP/)).toBeTruthy()
  expect(screen.queryByText("Open ›")).toBeNull()
  fireEvent.click(open)
  expect(onInspect).toHaveBeenCalledWith("population")
  expect(sidebar.onToggle).not.toHaveBeenCalled()
  fireEvent.click(
    screen.getByRole("button", { name: "About Population density" })
  )
  expect(screen.getByText(/Compare official population averages/)).toBeTruthy()
  expect(onInspect).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole("switch", { name: "Population density" }))
  expect(sidebar.onToggle).toHaveBeenCalledWith("population")
})
it("lets signed-out visitors browse and search the analysis, while applying features still needs sign-in", () => {
  const onSelected = vi.fn(),
    onEnable = vi.fn(),
    onSignIn = vi.fn()
  render(
    <AtlasAccessibilityAnalysis
      tier="public"
      enabled={false}
      libraries={[]}
      selected={[]}
      view="matches"
      coverage={null}
      scope="Records in view"
      serverOptions={[
        { name: "Hearing loop", count: 7 },
        { name: "Quiet room", count: 2 },
      ]}
      onSelected={onSelected}
      onView={() => {}}
      onEnable={onEnable}
      onSignIn={onSignIn}
      collapsed={false}
      onClose={() => {}}
      onCollapse={() => {}}
    />
  )
  expect(screen.getByRole("heading", { name: "Accessibility" })).toBeTruthy()
  const catalogue = screen.getByText(/All 2 features/).closest("details")!
  expect(catalogue.open).toBe(false)
  fireEvent.click(screen.getByText(/All 2 features/))
  expect(catalogue.open).toBe(true)
  expect(screen.getAllByText("7").length).toBeGreaterThan(0)
  expect(screen.queryByText("Loading library records…")).toBeNull()
  fireEvent.change(screen.getByRole("searchbox", { name: "Find a feature" }), {
    target: { value: "quiet" },
  })
  expect(screen.queryByRole("checkbox", { name: /Hearing loop/ })).toBeNull()
  fireEvent.click(screen.getByRole("checkbox", { name: /Quiet room/ }))
  expect(onSignIn).toHaveBeenCalledOnce()
  expect(onSelected).not.toHaveBeenCalled()
  expect(onEnable).not.toHaveBeenCalled()
})
it("counts pins and mobile routes separately and keeps route controls independent", async () => {
  function Harness() {
    const [active, setActive] = useState<LayerId[]>(["pins", "mobile"])
    const [lines, setLines] = useState(true)
    const [opacity, setOpacity] = useState(1)

    return (
      <AtlasLayersTab
        tier="free"
        active={active}
        onAccessibilityAnalysis={() => {}}
        onToggle={(id) =>
          setActive((current) =>
            current.includes(id)
              ? current.filter((layer) => layer !== id)
              : [...current, id]
          )
        }
        onClear={() => setActive([])}
        heatOpacity={0.7}
        onHeatOpacity={() => {}}
        onSignIn={() => {}}
        onSeePlans={() => {}}
        mobileRouteLines={lines}
        onMobileRouteLines={setLines}
        mobileOpacity={opacity}
        onMobileOpacity={setOpacity}
      />
    )
  }
  render(<Harness />)
  expect(screen.getByText("2 on")).toBeTruthy()
  expect(
    screen.queryByRole("checkbox", { name: "Show route lines" })
  ).toBeNull()
  fireEvent.click(
    within(screen.getByRole("region", { name: "Locations" })).getByRole(
      "button",
      { name: "Configure Mobile library routes" }
    )
  )
  fireEvent.click(screen.getByRole("checkbox", { name: "Show route lines" }))
  expect(
    (
      screen.getByRole("checkbox", {
        name: "Show route lines",
      }) as HTMLInputElement
    ).checked
  ).toBe(false)
  expect(
    screen
      .getByRole("switch", { name: "Mobile library routes" })
      .getAttribute("aria-checked")
  ).toBe("true")
  fireEvent.change(
    screen.getByRole("slider", { name: "Mobile layer opacity" }),
    { target: { value: "35" } }
  )
  expect(screen.getByText(/35%/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Turn all off" }))
  expect(screen.getByText("None on")).toBeTruthy()
  expect(
    screen.queryByRole("slider", { name: "Mobile layer opacity" })
  ).toBeNull()
  expect(
    screen
      .getByRole("switch", { name: "Library locations" })
      .getAttribute("aria-checked")
  ).toBe("false")
})
it("does not present an empty or loading population as 100% missing data", () => {
  const { rerender } = render(
    <AccessibilityControls
      view="gaps"
      onChange={() => {}}
      coverage={null}
      scope="Records in view"
    />
  )
  expect(screen.getByText("Loading library records…")).toBeTruthy()
  rerender(
    <AccessibilityControls
      view="gaps"
      onChange={() => {}}
      coverage={{ total: 0, matches: 0, unconfirmed: 0, partial: 0 }}
      scope="Records in view"
    />
  )
  expect(screen.getByText("No library records in this map area.")).toBeTruthy()
  expect(screen.queryByRole("status")).toBeNull()
})
it("lets readers independently select hearing support and quiet spaces from the CMS catalogue", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        data: [
          { name: "Hearing loop" },
          { name: "Quiet room" },
          { name: "Step-free access" },
        ],
      })
    )
  )
  function Harness() {
    const [active, setActive] = useState<LayerId[]>([]),
      [selected, setSelected] = useState<string[]>([]),
      [view, setView] = useState<AccessibilityView>("matches")

    return (
      <AtlasAccessibilityAnalysis
        tier="free"
        enabled={active.includes("access")}
        libraries={[]}
        selected={selected}
        view={view}
        onView={setView}
        coverage={{ total: 4, matches: 1, partial: 1, unconfirmed: 3 }}
        scope="Records in view"
        onSelected={setSelected}
        onEnable={() => setActive(["access"])}
        onSignIn={() => {}}
        collapsed={false}
        onCollapse={() => {}}
        onClose={() => {}}
      />
    )
  }
  render(<Harness />)
  await waitFor(() => expect(screen.getByText(/All 3 features/)).toBeTruthy())
  fireEvent.click(screen.getByText(/All 3 features/))
  fireEvent.click(screen.getByRole("checkbox", { name: /Hearing loop/ }))
  fireEvent.click(screen.getByRole("checkbox", { name: /Quiet room/ }))
  const hearing = () =>
    screen.getByRole("checkbox", { name: /Hearing loop/ }) as HTMLInputElement
  const quiet = () =>
    screen.getByRole("checkbox", { name: /Quiet room/ }) as HTMLInputElement
  expect(hearing().checked).toBe(true)
  expect(quiet().checked).toBe(true)
  expect(
    (
      screen.getByRole("checkbox", {
        name: /Step-free access/,
      }) as HTMLInputElement
    ).checked
  ).toBe(false)
  expect(screen.getByText("25%")).toBeTruthy()
  expect(
    screen.getByRole("region", { name: "Accessibility coverage" }).textContent
  ).toContain("of 4 libraries")
  fireEvent.click(screen.getByRole("button", { name: "Both" }))
  expect(
    screen.getByRole("button", { name: "Both" }).getAttribute("aria-pressed")
  ).toBe("true")
  fireEvent.click(screen.getByRole("button", { name: "Not yet" }))
  expect(
    screen.getByRole("button", { name: "Not yet" }).getAttribute("aria-pressed")
  ).toBe("true")
  expect(hearing().checked).toBe(true)
  expect(quiet().checked).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Recorded" }))
  fireEvent.click(screen.getByRole("button", { name: "Clear chosen features" }))
  expect(hearing().checked).toBe(false)
  expect(quiet().checked).toBe(false)
})
it("uses one active state for quick disable, catalogue switches and exclusive visualisations", () => {
  function Harness() {
    const [active, setActive] = useState<LayerId[]>(["pins", "density"])

    return (
      <AtlasLayersTab
        {...sidebar}
        tier="free"
        active={active}
        onToggle={(id) =>
          setActive((current) => toggleLayer(current, id).layers)
        }
      />
    )
  }
  render(<Harness />)
  fireEvent.click(screen.getByRole("switch", { name: "Events density" }))
  expect(
    screen.queryByRole("button", { name: "Disable Library density" })
  ).toBeNull()
  expect(
    screen
      .getByRole("switch", { name: "Events density" })
      .getAttribute("aria-checked")
  ).toBe("true")
  expect(
    screen
      .getByRole("switch", { name: "Library density" })
      .getAttribute("aria-checked")
  ).toBe("false")
  fireEvent.click(screen.getByRole("switch", { name: "Events density" }))
  expect(
    screen
      .getByRole("switch", { name: "Events density" })
      .getAttribute("aria-checked")
  ).toBe("false")
  expect(
    screen
      .getByRole("switch", { name: "Library locations" })
      .getAttribute("aria-checked")
  ).toBe("true")
})

it("provides expandable help for the available Reach layer", () => {
  render(<AtlasLayersTab {...sidebar} tier="explorer" />)
  const about = screen.getByRole("button", { name: "About Travel-time reach" })
  expect(about.getAttribute("aria-expanded")).toBe("false")
  fireEvent.click(about)
  expect(about.getAttribute("aria-expanded")).toBe("true")
  expect(
    screen.getByText(/A service uses its mapped reporting area automatically/)
  ).toBeTruthy()
})
it("explains how a contribution unlocks Reach in a dialog, with API Access as the other route", async () => {
  render(<AtlasLayersTab {...sidebar} tier="explorer" />)
  const locked = screen.getByRole("switch", {
    name: "Travel-time reach (locked)",
  })
  locked.focus()
  fireEvent.click(locked)
  const dialog = screen.getByRole("dialog", {
    name: "Unlock travel-time Reach",
  })
  expect(
    within(dialog).getByText(
      /first accepted contribution unlocks two new Reach calculations a week/
    )
  ).toBeTruthy()
  expect(
    within(dialog)
      .getByRole("link", { name: "Make your first contribution" })
      .getAttribute("href")
  ).toMatch(/\/contribute$/)
  expect(
    within(dialog)
      .getByRole("link", { name: "See API Access" })
      .getAttribute("href")
  ).toMatch(/\/developers$/)
  expect(within(dialog).queryByText(/Pro|Team|plan/)).toBeNull()
  expect(within(dialog).queryByText(/free account/)).toBeNull()
  expect(screen.queryByRole("status")).toBeNull()
  expect(sidebar.onToggle).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole("button", { name: "Not now" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(locked))
})
it("asks signed-out visitors to sign in before contributing for Reach", () => {
  render(<AtlasLayersTab {...sidebar} tier="public" />)
  fireEvent.click(
    screen.getByRole("switch", { name: "Travel-time reach (locked)" })
  )
  const dialog = screen.getByRole("dialog", {
    name: "Unlock travel-time Reach",
  })
  fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }))
  expect(sidebar.onSignIn).toHaveBeenCalledOnce()
})
