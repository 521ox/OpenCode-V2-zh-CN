import en, { type Key } from "./en"
import type { Translator } from "./translator"

// The command list does not identify built-ins. Match both fields so project overrides keep their own wording.
const stock = [
  ["automation", "main.slash.automation"],
  ["goal", "main.slash.goal"],
  ["init", "main.slash.init"],
  ["review", "main.slash.review"],
] as const satisfies readonly (readonly [string, Key])[]

export function commandDescription(command: { name: string; description?: string }, t: Translator<Key>) {
  const match = stock.find(([name, key]) => name === command.name && en[key] === command.description)
  return match ? t(match[1]) : command.description
}
