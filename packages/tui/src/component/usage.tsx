import type { ModelInfo, SessionMessageAssistant } from "@opencode/client"
import { GoRefusal } from "@opencode/schema/go-refusal"
import { TextAttributes } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { useData } from "../context/data"
import { useI18n } from "../context/i18n"
import type { Key, Locale, Translator } from "../i18n"
import { Keymap } from "../context/keymap"
import { useLocal } from "../context/local"
import { useLocation } from "../context/location"
import { useTheme } from "../context/theme"
import { SplitBorder } from "../ui/border"
import { Link } from "../ui/link"
import { DIALOG_LIST_INSET, DialogHeader, DialogLayout, useDialog } from "../ui/dialog"
import { DialogSelect } from "../ui/dialog-select"
import { useToast } from "../ui/toast"
import {
  formatDollars,
  formatDay,
  formatReset,
  goActionLabel,
  goWindowName,
  limitScope,
  modelUsage,
  goLimitLink,
  goLimitName,
  refusalReset,
  retryReset,
  servedByConsole,
  usageLevel,
  type ModelUsage,
} from "../util/usage-limits"

/**
 * The OpenCode Console limits on this location's models. Limits load once; `refresh` reloads them, since spend moves
 * with every request, and keeps showing the ones already loaded meanwhile.
 */
export function useUsageLimits() {
  const data = useData()
  const location = useLocation()
  const ref = () => location.ref ?? data.location.default()
  const providers = createMemo(() => new Map((data.location.provider.list(ref()) ?? []).map((item) => [item.id, item])))
  const info = () => data.location.usage.limits(ref())
  const usage = (model: ModelInfo) => {
    const value = info()
    return value ? modelUsage(value, model, providers().get(model.providerID)) : undefined
  }
  return {
    /** Undefined until loaded, and null when the location isn't signed in to OpenCode Console. */
    info,
    load: (refresh = false) => {
      if (refresh) data.location.usage.invalidate(ref())
      void data.location.usage.sync(ref()).catch(() => undefined)
    },
    models: () => data.location.model.list(ref()) ?? [],
    usage,
    /** The workspace's Go allowance, shown at the top of `/usage`. */
    go: () => info()?.go,
    served: (providerID: string) => servedByConsole(providers().get(providerID)),
    /** Whether OpenCode Console serves the provider, Go included. */
    fromConsole: (providerID: string) => providers().get(providerID)?.integrationID === "opencode",
    /** A paid model OpenCode Console serves without any limit on it. */
    unlimited: (model: ModelInfo) =>
      Boolean(info()) &&
      servedByConsole(providers().get(model.providerID)) &&
      !model.cost.every((cost) => cost.input === 0) &&
      usage(model) === undefined,
  }
}

/** How a model's limits read where they are short on space: nothing while there's plenty left. */
export function limitLabel(usage: ModelUsage | undefined, model: ModelInfo, t: Translator<Key>) {
  if (!usage) return undefined
  const level = usageLevel(usage, model)
  if (level === "plenty") return undefined
  if (level === "reached") return { text: t("main.usage.reached"), danger: true }
  return { text: t("main.usage.left", { amount: formatDollars(usage.left) }), danger: level === "out" }
}

/** `/usage`: the models the workspace limits, with what each has left. */
export function DialogUsage() {
  const { t, locale } = useI18n()
  const limits = useUsageLimits()
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  onMount(() => limits.load(true))
  const key = (model: ModelInfo) => `${model.providerID}/${model.id}`
  const rows = createMemo(() =>
    limits
      .models()
      .flatMap((model) => {
        const usage = limits.usage(model)
        return usage ? [{ model, usage, level: usageLevel(usage, model) }] : []
      })
      .toSorted((a, b) => a.model.name.localeCompare(b.model.name)),
  )
  // The Go allowance comes first, above the Console limits.
  const go = createMemo(() => {
    const value = limits.go()
    if (!value) return []
    return GO_WINDOWS.map((window) => ({
      title: t(`main.usage.go.${window}`),
      value: `go:${window}`,
      meter: value[window],
    }))
  })
  // Spend shared between models would look counted twice on every row, so only the selected one shows it.
  const [active, setActive] = createSignal<string>()
  const selected = () => active() ?? go()[0]?.value ?? (rows()[0] ? key(rows()[0].model) : undefined)
  const resets = () => Math.min(...rows().map((row) => row.usage.resetsAt))

  return (
    <Switch>
      <Match when={limits.info()}>
        {(info) => (
          <DialogSelect
            title={t("main.usage.title")}
            description={[
              info().workspace.name ? t("main.usage.workspace", { name: info().workspace.name! }) : undefined,
              rows().length > 0
                ? t(go().length > 0 ? "main.usage.consoleReset" : "main.usage.reset", {
                    when: formatReset(resets(), locale()),
                  })
                : undefined,
            ]
              .filter(Boolean)
              .join(" · ")}
            placeholder={t("main.usage.searchModels")}
            options={[
              ...go().map((row) => ({
                title: row.title,
                value: row.value,
                category: "OpenCode Go",
                description: t("main.usage.resetLower", { when: formatReset(row.meter.resetsAt, locale()) }),
                footer: t("main.usage.percentUsed", { percent: Math.round(row.meter.percent) }),
                footerColor: row.meter.limited ? theme.text.feedback.error.base : undefined,
              })),
              ...rows().map((row) => ({
                title: row.model.name,
                value: key(row.model),
                category: go().length > 0 ? t("main.usage.consoleLimits") : undefined,
                footer:
                  selected() === key(row.model)
                    ? t("main.usage.left", { amount: formatDollars(row.usage.left) })
                    : undefined,
                footerColor:
                  row.level === "out" || row.level === "reached" ? theme.text.feedback.error.base : undefined,
                onSelect: () => dialog.replace(() => <DialogUsageModel model={row.model} />),
              })),
            ]}
            onMove={(option) => setActive(option.value)}
            emptyView={
              <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
                <text fg={theme.text.muted} wrapMode="word">
                  {t("main.usage.empty")}
                </text>
              </box>
            }
          />
        )}
      </Match>
      <Match when={limits.info() === null}>
        <DialogLayout header={<DialogHeader title={t("main.usage.title")} />}>
          <text fg={theme.text.muted} wrapMode="word">
            {t("main.usage.signIn")}
          </text>
        </DialogLayout>
      </Match>
      <Match when={true}>
        <DialogLayout header={<DialogHeader title={t("main.usage.title")} />}>
          <text fg={theme.text.muted}>{t("main.usage.loading")}</text>
        </DialogLayout>
      </Match>
    </Switch>
  )
}

/** Every limit on one model, the one setting what's left marked. */
export function DialogUsageModel(props: { model: ModelInfo }) {
  const { t, locale } = useI18n()
  const limits = useUsageLimits()
  const theme = useTheme().surface("dialog")
  const usage = () => limits.usage(props.model)
  const short = () => {
    const value = usage()
    if (!value) return false
    const level = usageLevel(value, props.model)
    return level === "out" || level === "reached"
  }
  const workspace = () => limits.info()?.workspace.name

  return (
    <DialogLayout
      header={
        <DialogHeader
          titleView={
            <text fg={theme.text.base}>
              <span style={{ fg: theme.text.muted }}>{t("main.usage.title")} › </span>
              {props.model.name}
            </text>
          }
        />
      }
    >
      <Show
        when={usage()}
        fallback={<text fg={theme.text.muted}>{t("main.usage.noModelLimits", { model: props.model.name })}</text>}
      >
        {(value) => (
          <box gap={1}>
            <box>
              <text fg={short() ? theme.text.feedback.error.base : theme.text.base} attributes={TextAttributes.BOLD}>
                {t("main.usage.remaining", { amount: formatDollars(value().left) })}
              </text>
              <text fg={theme.text.muted}>
                {t("main.usage.reset", { when: formatReset(value().resetsAt, locale()) })}
              </text>
            </box>
            <box>
              <text fg={theme.text.muted}>{t("main.usage.limits")}</text>
              <For each={value().limits}>
                {(item, index) => (
                  <box>
                    <text fg={theme.text.base}>
                      <span
                        style={{
                          fg:
                            index() > 0
                              ? theme.text.muted
                              : value().reached
                                ? theme.text.feedback.error.base
                                : theme.text.feedback.warning.base,
                        }}
                      >
                        {index() === 0 ? "•" : "-"}{" "}
                      </span>
                      {t("main.usage.spend", {
                        spent: formatDollars(item.spent),
                        limit: formatDollars(item.budget.limit),
                      })}
                    </text>
                    <box paddingLeft={2}>
                      <text fg={theme.text.muted} wrapMode="word">
                        {limitScope(item.budget, workspace(), locale())}
                      </text>
                    </box>
                  </box>
                )}
              </For>
            </box>
          </box>
        )}
      </Show>
    </DialogLayout>
  )
}

const GO_WINDOWS = ["rolling", "weekly", "monthly"] as const

// Each warning shows once per model while OpenCode runs, however many sessions use the model.
const warned = new Set<string>()

/** Reloads limits as the session's turns end, and warns once as the selected model runs low and once at its limit. */
export function useUsageAlerts(sessionID: () => string) {
  const { t, locale } = useI18n()
  const data = useData()
  const local = useLocal()
  const toast = useToast()
  const keymap = Keymap.use()
  const limits = useUsageLimits()
  onCleanup(
    data.on("session.execution.succeeded", (event) => {
      if (event.data.sessionID === sessionID() && limits.info()) limits.load(true)
    }),
  )
  createEffect(() => {
    const selected = local.model.current()
    const model = limits
      .models()
      .find((item) => item.providerID === selected?.providerID && item.id === selected?.modelID)
    const usage = model && limits.usage(model)
    if (!model || !usage) return
    const level = usageLevel(usage, model)
    if (level === "plenty") return
    const key = `${model.providerID}/${model.id}:${level === "reached" ? "reached" : "low"}`
    if (warned.has(key)) return
    warned.add(key)
    if (level === "reached") {
      toast.show({
        title: t("main.usage.modelReached", { model: model.name }),
        message: t("main.usage.reset", { when: formatReset(usage.resetsAt, locale()) }),
        variant: "error",
        action: { label: t("main.usage.switchModel"), run: () => keymap.dispatch("model.list") },
      })
      return
    }
    toast.show({
      title: t("main.usage.low", { model: model.name }),
      message: t("main.usage.lowDetails", {
        amount: formatDollars(usage.left),
        when: formatReset(usage.resetsAt, locale()),
      }),
      variant: "warning",
      action: { label: t("main.slash.usage"), run: () => keymap.dispatch("usage.show") },
    })
  })
}

/** Why a turn stopped at a usage limit or for lack of credits, and how to keep going; nothing for other errors. */
export function useLimitNotice(message: () => SessionMessageAssistant) {
  const { t, locale } = useI18n()
  const limits = useUsageLimits()
  const shortcut = Keymap.useShortcut("model.list")
  return createMemo(() => {
    const value = message()
    const error = value.error
    if (!error) return
    const reset = refusalReset(error) ?? retryReset(error, value.time.completed ?? value.time.created)
    const resets = reset === undefined ? "" : t("main.usage.resetSentence", { when: formatReset(reset, locale()) })
    const name =
      limits.models().find((item) => item.providerID === value.model.providerID && item.id === value.model.id)?.name ??
      value.model.id
    const go = goNotice(error, resets, limits.fromConsole(value.model.providerID), t, locale())
    if (go) return { ...go, key: shortcut() ?? "/models" }
    if (error.type === "provider.go-limit")
      return {
        title: t("main.usage.go.reached", { plan: "Go", window: windowPrefix(goLimitName(error), locale(), true) }),
        body: resets + t("main.usage.useFree"),
        key: shortcut() ?? "/models",
        link: { label: t("main.usage.go.useBalanceNow"), href: goLimitLink(error) },
      }
    if (error.type === "provider.model-budget-limit")
      return {
        title: t("main.usage.modelUsageReached", { model: name }),
        body: resets + t("main.usage.useModel"),
        key: shortcut() ?? "/models",
      }
    if (error.type === "provider.budget-limit")
      return {
        title: t("main.usage.usageReached"),
        body: resets + t("main.usage.paidPaused") + t("main.usage.useFree"),
        key: shortcut() ?? "/models",
      }
    if (error.status === 402 && limits.served(value.model.providerID))
      return {
        title: t("main.usage.outOfCredits", {
          workspace: limits.info()?.workspace.name ?? t("main.usage.yourWorkspace"),
        }),
        body: t("main.usage.paidPausedAdmin"),
      }
    return undefined
  })
}

/**
 * A Go refusal, usage limit or empty balance says what happened, when Go comes back, and links the steps OpenCode
 * Console offers in its metadata. Without an offered step it is left to the notice or error line shown before, except
 * that a limit or empty balance names who can take the step.
 */
function goNotice(
  error: NonNullable<SessionMessageAssistant["error"]>,
  resets: string,
  fromConsole: boolean,
  t: Translator<Key>,
  locale: Locale,
) {
  // Console's free limit says the workspace has Go while this client is still on a free model: the fix is to pick a
  // Go model, not a step in Console's metadata.
  if (error.type === "provider.go-active")
    return { title: t("main.usage.go.active"), body: t("main.usage.go.useModel") }
  // Any provider can answer 402 with a body, so only OpenCode Console's own gets Go's wording.
  const funding = error.status === 402 && fromConsole
  if (!funding && error.type !== "provider.go-limit" && error.type !== "provider.go-access") return
  const refusal = GoRefusal.decode(error.response?.body)
  if (!refusal) return
  const plan = GoRefusal.planName(refusal.product)
  const links = [refusal.action, refusal.secondary].flatMap((action) =>
    action
      ? [
          {
            label: t("main.usage.go.actionLink", { action: goActionLabel(action.kind, plan, locale) }),
            href: action.url,
          },
        ]
      : [],
  )
  // Console offers no step to a plain member or a service key, only who can take it, so the notice says the same.
  const admin = (key: Key) => (links.length > 0 ? "" : t(key))
  if (funding) {
    if (refusal.source === undefined || (links.length === 0 && refusal.workspace === undefined)) return
    const title = t(refusal.source === "go_balance" ? "main.usage.go.usedUp" : "main.usage.balanceEmpty")
    const empty = refusal.source === "go_balance" ? t("main.usage.balanceRanOut") : ""
    return {
      title,
      body: empty + admin("main.usage.balanceAdmin") + t("main.usage.useFree"),
      links,
    }
  }
  if (error.type === "provider.go-limit") {
    const title = t("main.usage.go.limitReached", { plan, window: windowPrefix(refusal.limitName, locale) })
    if (links.length === 0 && refusal.workspace === undefined) return
    return {
      title,
      body: resets + admin("main.usage.go.balanceAdmin") + t("main.usage.useFree"),
      links,
    }
  }
  if (links.length === 0) return
  const body = (text: string) => ({ body: text + t("main.usage.useFree"), links })
  if (refusal.reason === "ended")
    return { title: t("main.usage.go.ended", { plan }), ...body(t("main.usage.go.unchanged")) }
  if (refusal.reason === "paused")
    return refusal.resumesAt === undefined
      ? { title: t("main.usage.go.paused", { plan }), ...body(t("main.usage.go.resumes")) }
      : {
          title: t("main.usage.go.pausedUntil", { plan, day: formatDay(refusal.resumesAt, locale) }),
          ...body(t("main.usage.go.resumesThen")),
        }
  if (refusal.reason === "lapsed")
    return {
      title: t("main.usage.go.lapsed", { plan }),
      ...body(
        t(refusal.action?.kind === "pay" ? "main.usage.go.payToResume" : "main.usage.go.updateToResume", { plan }),
      ),
    }
  return undefined
}

function windowPrefix(name: string | undefined, locale: Locale, rawEnglish = false) {
  const label = rawEnglish && locale === "en" ? name : goWindowName(name, locale)
  return label ? `${label}${locale === "en" ? " " : ""}` : ""
}

export function UsageLimitNotice(props: {
  notice: {
    title: string
    body: string
    key?: string
    link?: { label: string; href: string }
    links?: ReadonlyArray<{ label: string; href: string }>
  }
}) {
  const { t } = useI18n()
  const theme = useTheme()
  return (
    <box
      marginLeft={2}
      border={["left"]}
      customBorderChars={SplitBorder.customBorderChars}
      borderColor={theme.border.base}
      paddingLeft={1}
      paddingTop={1}
      paddingBottom={1}
    >
      <text fg={theme.text.base}>{props.notice.title}</text>
      <text fg={theme.text.muted} wrapMode="word">
        {props.notice.body}
        <Show when={props.notice.key}>
          {(key) => (
            <>
              {" "}
              <span style={{ fg: theme.text.base }}>{key()}</span>
              {t("main.usage.continue")}
            </>
          )}
        </Show>
      </text>
      <Show when={props.notice.link}>
        {(link) => (
          <box paddingTop={1}>
            <text fg={theme.text.muted} wrapMode="word">
              {link().label}
            </text>
            <Link href={link().href} fg={theme.text.base} />
          </box>
        )}
      </Show>
      <Show when={props.notice.links?.length}>
        <box paddingTop={1}>
          <For each={props.notice.links}>
            {(link, index) => (
              <box paddingTop={index() > 0 ? 1 : 0}>
                <text fg={theme.text.muted} wrapMode="word">
                  {link.label}
                </text>
                <Link href={link.href} fg={theme.text.base} />
              </box>
            )}
          </For>
        </box>
      </Show>
    </box>
  )
}
