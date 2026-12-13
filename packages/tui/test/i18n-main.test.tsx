/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { ConfigProvider, resolve, type Info, type Interface } from "../src/config"
import { I18nProvider, useI18n } from "../src/context/i18n"
import { settings, settingID, settingTitle, settingCategory } from "../src/component/dialog-config"
import { translate, type Translator, type Key } from "../src/i18n"
import { commandDescription } from "../src/i18n/command"
import en from "../src/i18n/main/en"
import zh from "../src/i18n/main/zh"
import { permissionAlwaysLines, permissionOptionLabel, permissionPresentation } from "../src/util/permission"
import { switchLabel } from "../src/util/model"
import { epilogue } from "../src/util/presentation"
import { formValidateValue } from "../src/util/form"
import { sortModelOptions } from "../src/component/model-options"

test("main catalog has exact key and placeholder parity", () => {
  expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
  const placeholders = (text: string) => [...text.matchAll(/{{\s*(\w+)\s*}}/g)].map((match) => match[1]).sort()
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    expect(key.startsWith("main.")).toBe(true)
    expect(placeholders(zh[key])).toEqual(placeholders(en[key]))
  }
})

test("main settings labels react to config locale without changing stable setting identities", async () => {
  let current: Info = { locale: "zh", mouse: false }
  const service: Interface = {
    get: async () => current,
    update: async (update) => {
      const draft = { ...current }
      update(draft)
      current = draft
      return current
    },
  }
  let context: ReturnType<typeof useI18n> | undefined
  const setting = settings.find((setting) => settingID(setting) === "theme.name")!
  const scroll = settings.find((setting) => settingID(setting) === "session.submit_scroll")!
  const language = settings.find((setting) => settingID(setting) === "locale")!
  const tabs = settings.find((setting) => settingID(setting) === "tabs.mode")!
  const verbosity = settings.find((setting) => settingID(setting) === "session.verbosity")!
  function Consumer() {
    context = useI18n()
    return (
      <box>
        <text>
          {settingCategory(setting, context.t)} / {settingTitle(setting, context.t)}
          {" · "}
          {settingCategory(tabs, context.t)} / {settingTitle(tabs, context.t)}
          {" · "}
          {settingCategory(verbosity, context.t)} / {settingTitle(verbosity, context.t)}
        </text>
        <text>
          {settingTitle(scroll, context.t)} · {context.t(scroll.description)}
        </text>
      </box>
    )
  }
  const app = await testRender(
    () => (
      <ConfigProvider config={resolve(current, { terminalSuspend: true })} service={service}>
        <I18nProvider>
          <Consumer />
        </I18nProvider>
      </ConfigProvider>
    ),
    { width: 80, height: 10 },
  )
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("外观 / 主题")
    expect(app.captureCharFrame()).toContain("标签页 / 模式")
    expect(app.captureCharFrame()).toContain("会话 / 详细程度")
    expect(app.captureCharFrame()).toContain("发送时滚动 · 发送提示词时是否跳至最新消息")
    if (!context) throw new Error("Missing locale fixture")
    await context.setLocale("en")
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("Appearance / Theme")
    expect(app.captureCharFrame()).toContain("Tabs / Mode")
    expect(app.captureCharFrame()).toContain("Session / Verbosity")
    expect(app.captureCharFrame()).toContain("Scroll on send · Whether sending a prompt jumps to the latest message")
    expect(current).toEqual({ locale: "en", mouse: false })
    expect(settingID(setting)).toBe("theme.name")
    expect(language.values).toEqual(["zh", "en"])
    expect(tabs.values).toEqual(["off", "on", "auto"])
    expect(verbosity.values).toEqual(["low", "medium", "high"])
    expect(verbosity.default).toBe("low")
  } finally {
    app.renderer.destroy()
  }
})

test("slash descriptions translate exact stock pairs in Chinese and keep English and custom values literal", () => {
  const stock = [
    [
      "automation",
      "create an automation, or list, update, pause, resume and delete this project's automations",
      "管理当前项目的自动化任务",
    ],
    [
      "goal",
      "keep working until an objective is met [pause|resume|clear]",
      "持续执行直至达成目标 [pause|resume|clear]",
    ],
    ["init", "guided AGENTS.md setup", "引导配置 AGENTS.md"],
    [
      "review",
      "review changes [commit|branch|pr], defaults to uncommitted",
      "审查代码变更 [commit|branch|pr]，默认审查未提交的更改",
    ],
  ] as const
  const chinese: Translator<Key> = (key, params) => translate("zh", key, params)
  const english: Translator<Key> = (key, params) => translate("en", key, params)
  for (const [name, description, expected] of stock) {
    expect(commandDescription({ name, description }, chinese)).toBe(expected)
    expect(commandDescription({ name, description }, english)).toBe(description)
  }
  expect(commandDescription({ name: "review", description: "Project {{name}} review" }, chinese)).toBe(
    "Project {{name}} review",
  )
  expect(commandDescription({ name: "mcp:init", description: stock[2][1] }, chinese)).toBe(stock[2][1])
  expect(commandDescription({ name: "custom" }, chinese)).toBeUndefined()
})

test("main helper chrome localizes while dynamic values remain literal", () => {
  const t: Translator<Key> = (key, params) => translate("zh", key, params)
  const raw = "C:\\raw\\$&{{name}}$t(main.close)"
  expect(permissionPresentation({ action: "read", resources: [raw] }, t).title).toBe(`读取 ${raw}`)
  expect(permissionAlwaysLines({ action: raw, save: ["*"] }, t)[0]).toContain(raw)
  expect(permissionOptionLabel("once", t)).toBe("允许一次")
  expect(switchLabel({ providerID: "provider", id: raw }, t)).toBe(`已切换模型为 provider/${raw}`)
  expect(epilogue({ session: { title: raw, sessionID: "ses_literal" } }, t)).toContain("opencode -s ses_literal")
  expect(epilogue({ session: { title: raw, sessionID: "ses_literal" } }, t)).toContain(raw)
  expect(formValidateValue({ key: "raw", type: "string", required: true }, "", t)).toBe("需要回答")
})

test("model free priority is not based on a translated display label", () => {
  const options = [
    { title: "Paid", releaseDate: 9, free: false, footer: "Free" },
    { title: "Free model", releaseDate: 1, free: true, footer: "免费" },
  ]
  expect(sortModelOptions(options, false)[0].title).toBe("Free model")
})
