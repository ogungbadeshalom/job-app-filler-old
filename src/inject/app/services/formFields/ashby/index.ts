import { TextInput } from './TextInput'
import { Textarea } from './Textarea'
import { Checkbox } from './Checkbox'
import { FileInput } from './FileInput'
import { getElements } from '@src/shared/utils/getElements'
import { bestOptionMatch } from '../utils'
import { ASHBY_ROOT } from './AshbyBaseInput'

/**
 * Ashby-specific: dropdown fields are custom React components (divs), not
 * <select>. They are handled here via click + option pick.
 */
export class Dropdown extends TextInput {
  static XPATH = [
    `.//div[contains(@class, 'ashby-application-form-field-entry')]`,
    `[.//div[contains(@class, 'dropdown') or contains(@class, 'select')]]`,
    `[not(.//input[@type='text' or @type='email' or @type='tel' or @type='file']) and not(.//textarea)]`,
  ].join('')
  fieldType = 'Dropdown'

  inputElement(): HTMLInputElement {
    const textInput = this.element.querySelector(`input[type='text']`)
    if (textInput) return textInput as HTMLInputElement
    // some dropdowns open a search input on click
    return null as any
  }

  async fill(): Promise<void> {
    const answers = await this.answer()
    if (!answers.length) return
    const target = String(answers[0].answer).trim()
    const control = this.element.querySelector(
      `[role='combobox'], [class*='select'], [class*='dropdown']`
    ) as HTMLElement
    if (!control) return
    control.click()
    await new Promise((r) => setTimeout(r, 400))
    // options usually render in a portal at body level. Match FUZZY, never
    // exact: the AI/stored answer may be 'United States' while the real option
    // reads 'United States of America' (or differs by whitespace/nbsp). This
    // mirrors the greenhouseReact fix (bestOptionMatch: exact → normalized →
    // acronym → jaccard/overlap/prefix).
    const all = getElements(document, `//div[contains(@class, 'option') or @role='option']`)
    const labels = all.map((o) => (o.textContent || '').trim())
    const matched = bestOptionMatch(target, labels)
    const option = matched
      ? all.find((o) => (o.textContent || '').trim() === matched)
      : null
    if (option) {
      option.click()
    } else {
      // close the dropdown to avoid leaving a zombie open
      document.body.click()
    }
  }
}

const inputs = [TextInput, Textarea, Checkbox, Dropdown, FileInput]

export const RegisterInputs = async (node: Node = document) => {
  /** prevent double-registering via the MutationObserver */
  if (
    getElements(node, `${ASHBY_ROOT}|.//*[@job-app-filler]`).length > 0 ||
    node === document
  ) {
    await Promise.all(inputs.map((i) => i.autoDiscover(node)))
  }
}
export { getElements }