/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import type { Context } from "@opencode/plugin/tui/context"
import { ConfigProvider } from "../../src/config"
import { I18nProvider } from "../../src/context/i18n"
import { SidebarContext } from "../../src/feature-plugins/sidebar/context"
import { TestI18n } from "../fixture/i18n"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"

function context(options?: { cost?: number; tokens?: number }) {
  const color = RGBA.fromInts(200, 200, 200)
  return {
    theme: { text: { base: color, muted: color } },
    data: {
      session: {
        get: () => ({ location: { directory: "/workspace" } }),
        cost: () => options?.cost ?? 0,
        message: {
          list: () =>
            options?.tokens
              ? [
                  {
                    id: "message",
                    type: "assistant",
                    model: { providerID: "provider", id: "model" },
                    tokens: {
                      input: options.tokens,
                      output: 0,
                      reasoning: 0,
                      cache: { read: 0, write: 0 },
                    },
                  },
                ]
              : [],
        },
      },
      location: {
        model: { list: () => [] },
      },
    },
  } as unknown as Context
}

test("sidebar omits context before usage is available", async () => {
  const app = await testRender(
    () => (
      <TestI18n>
        <SidebarContext context={context()} sessionID="session" />
      </TestI18n>
    ),
    {
      width: 42,
      height: 8,
    },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).not.toContain("Context")
    expect(app.captureCharFrame()).not.toContain("Not measured")
  } finally {
    app.renderer.destroy()
  }
})

test("sidebar shows available context usage", async () => {
  const app = await testRender(
    () => (
      <TestI18n>
        <SidebarContext context={context({ tokens: 1234 })} sessionID="session" />
      </TestI18n>
    ),
    {
      width: 42,
      height: 8,
    },
  )

  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Context")
    expect(app.captureCharFrame()).toContain("1,234 tokens")
  } finally {
    app.renderer.destroy()
  }
})

test.each(["en", "zh"] as const)("sidebar shows cache state and subagent spend in %s", async (locale) => {
  const color = RGBA.fromInts(200, 200, 200)
  const makeCtx = (opts: {
    input: number
    cacheRead: number
    cacheWrite?: number
    cost: number
    subagentCost: number
    supportsCache?: boolean
  }) =>
    ({
      theme: { text: { base: color, muted: color } },
      data: {
        session: {
          get: () => ({ location: { directory: "/workspace" }, cost: opts.cost }),
          cost: () => opts.cost + opts.subagentCost,
          message: {
            list: () => [
              {
                id: "m1",
                type: "assistant",
                model: { providerID: "opencode", id: "deepseek-v4.1-flash" },
                tokens: {
                  input: opts.input,
                  output: 50,
                  reasoning: 0,
                  cache: { read: opts.cacheRead, write: opts.cacheWrite ?? 0 },
                },
              },
            ],
          },
        },
        location: {
          model: {
            list: () =>
              opts.supportsCache
                ? [{ providerID: "opencode", id: "deepseek-v4.1-flash", limit: { context: 128_000 }, cost: [{ input: 0.12, output: 0.48, cache: { read: 0.0024, write: 0 } }] }]
                : [],
          },
        },
      },
    }) as unknown as Context

  async function render(context: Context) {
    const app = await testRender(
      () => (
        <ConfigProvider config={createTuiResolvedConfig({ locale })}>
          <I18nProvider>
            <SidebarContext context={context} sessionID="session" />
          </I18nProvider>
        </ConfigProvider>
      ),
      { width: 42, height: 10 },
    )
    try {
      await app.renderOnce()
      return app.captureCharFrame()
    } finally {
      app.renderer.destroy()
    }
  }

  const usage = { input: 5000, cacheRead: 0, cost: 0.1, subagentCost: 0 }
  const noCache = await render(makeCtx(usage))
  const cold = await render(makeCtx({ ...usage, supportsCache: true }))
  const warm = await render(makeCtx({ input: 100, cacheRead: 99_900, cost: 0.12, subagentCost: 0.45 }))

  expect(noCache).toContain(locale === "en" ? "$0.10 spent" : "已花费 $0.10")
  expect(noCache).not.toMatch(/cold start|cached|冷启动|缓存/)
  expect(cold).toContain(locale === "en" ? "cold start · 0% cached" : "冷启动 · 缓存命中率 0%")
  expect(cold).not.toMatch(/subagents|子代理/)
  expect(warm).toContain(locale === "en" ? "99.9% cached" : "缓存命中率 99.9%")
  expect(warm).toContain(locale === "en" ? "$0.57 spent" : "已花费 $0.57")
  expect(warm).toContain(locale === "en" ? "$0.45 subagents" : "子代理 $0.45")
})
