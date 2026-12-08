import { createSignal } from "solid-js"
import { openPath } from "@opencode/util/open"
import { useRenderer } from "@opentui/solid"
import { useClipboard } from "../context/clipboard"
import { useDialog, type DialogContext } from "./dialog"
import { DialogSelect } from "./dialog-select"
import { useToast } from "./toast"
import { useI18n } from "../context/i18n"

export function useWorkingDirectoryActions(input: { directory: () => string | undefined; onMove?: () => void }) {
  const { t } = useI18n()
  return usePathActions({
    title: () => t("main.directory"),
    path: input.directory,
    folder: input.directory,
    onMove: input.onMove,
  })
}

/**
 * A click target that opens a menu to copy `path`, open `folder` in the system file manager when this machine has it,
 * and move the session when `onMove` is given.
 */
export function usePathActions(input: {
  title: () => string
  path: () => string | undefined
  folder?: () => string | undefined
  onMove?: () => void
}) {
  const { t } = useI18n()
  const clipboard = useClipboard()
  const dialog = useDialog()
  const renderer = useRenderer()
  const toast = useToast()
  const [hovered, setHovered] = createSignal(false)

  const copied = () => toast.show({ message: t("main.path.copied"), variant: "info" })

  function openMenu() {
    if (renderer.getSelection()?.getSelectedText()) return
    const path = input.path()
    if (!path) return
    const folder = input.folder?.()
    dialog.replace(() => (
      <DialogSelect
        title={input.title()}
        renderFilter={false}
        options={[
          {
            title: t("main.path.copy"),
            value: "location.copy",
            description: path,
            onSelect: (dialog) => {
              void clipboard.write(path).then(() => {
                dialog.clear()
                copied()
              }, toast.error)
            },
          },
          ...(folder
            ? [
                {
                  title: t("main.folder.open"),
                  value: "location.open",
                  description: t("main.folder.system"),
                  onSelect: (dialog: DialogContext) => {
                    dialog.clear()
                    void openPath(folder).catch(toast.error)
                  },
                },
              ]
            : []),
          ...(input.onMove
            ? [
                {
                  title: t("main.workspaces"),
                  value: "session.move",
                  description: t("main.directory.another"),
                  onSelect: () => void input.onMove?.(),
                },
              ]
            : []),
        ]}
      />
    ))
  }

  return {
    hovered,
    onMouseOver: () => setHovered(true),
    onMouseOut: () => setHovered(false),
    onMouseUp: openMenu,
    /** Copies the path, as the menu's first entry does. */
    copy: () => {
      const path = input.path()
      if (path) void clipboard.write(path).then(copied, toast.error)
    },
  }
}
