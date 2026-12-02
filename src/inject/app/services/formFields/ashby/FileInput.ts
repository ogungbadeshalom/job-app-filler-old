import { getElement } from '@src/shared/utils/getElements'
import { AshbyBaseInput } from './AshbyBaseInput'

/**
 * File upload fields. Saves the file to local storage when the user uploads it,
 * and re-attaches it on later applications (same pattern as greenhouse File).
 */
export class FileInput extends AshbyBaseInput<any> {
  static XPATH = [
    `.//div[contains(@class, 'ashby-application-form-field-entry')]`,
    `[.//input[@type='file']]`,
  ].join('')
  fieldType = 'FileInput'

  inputElement(): HTMLInputElement {
    return this.element.querySelector(
      `input[type='file']`
    ) as HTMLInputElement
  }

  attachReactApp(): void {
    // no per-field widget for file inputs — the ATS file picker is used directly.
  }

  listenForChanges(): void {
    this.inputElement()?.addEventListener('change', () => {
      this.triggerReactUpdate()
    })
  }

  currentValue() {
    return this.inputElement()?.files?.[0]?.name || ''
  }

  async fill(): Promise<void> {
    // Files are saved manually via the ATS picker. Nothing to auto-fill from AI.
    return
  }

  /** Attach the stored resume file to this upload field (used by Apply All). */
  async attachFile(file: File): Promise<boolean> {
    const input = this.inputElement()
    if (!input) return false
    const dt = new DataTransfer()
    dt.items.add(file)
    input.files = dt.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }

  get name(): string {
    return this.fieldName
  }
}

export { getElement }