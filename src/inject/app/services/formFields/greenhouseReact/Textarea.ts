import { getElement } from "@src/shared/utils/getElements";
import { getReactProps } from "../utils";
import { GreenhouseReactBaseInput } from "./GreenhouseReactBaseInput";
import { xpaths } from "./xpaths";



export class Textarea extends GreenhouseReactBaseInput<any> {
  static XPATH = xpaths.TEXTAREA
  fieldType = 'TextInput'
  
  get labelElement(): HTMLElement {
    return getElement(this.element, `.//label`)
  }

  get inputElement(): HTMLInputElement {
    return getElement(this.element, './/textarea') as HTMLInputElement
  }

  listenForChanges(): void {
    this.inputElement.addEventListener("input", () => {
      this.triggerReactUpdate()
    })
  }

  currentValue() {
    return this.inputElement.value
  }
  async fill(): Promise<void> {
    const answers = await this.answer()
    if (answers.length > 0) {
      const firstAnswer = answers[0]
      // React-controlled fill: native setter + bubbling input event (see
      // TextInput.fill — props.onChange({currentTarget}) never commits because
      // React reads event.target.value).
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        'value'
      )?.set
      setter?.call(this.inputElement, firstAnswer.answer)
      this.inputElement.dispatchEvent(
        new Event('input', { bubbles: true })
      )
    }

  }
}