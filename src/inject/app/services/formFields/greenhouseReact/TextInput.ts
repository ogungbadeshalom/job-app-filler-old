import { getElement } from "@src/shared/utils/getElements";
import { GreenhouseReactBaseInput } from "./GreenhouseReactBaseInput";
import { xpaths } from "./xpaths";
import { getReactProps } from "../utils";



export class TextInput extends GreenhouseReactBaseInput<any> {
  static XPATH = xpaths.TEXT_INPUT
  fieldType = 'TextInput'
  
  get labelElement(): HTMLElement {
    return getElement(this.element, `.//label`)
  }

  get inputElement(): HTMLInputElement {
    return getElement(this.element, './/input') as HTMLInputElement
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
        // React-controlled fill: native setter + bubbling input event. React
        // listens for 'input' at the root and reads event.target.value, so a
        // props.onChange({currentTarget}) call alone never commits the value
        // (target is undefined -> state unchanged -> re-render wipes it).
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value'
        )?.set
        setter?.call(this.inputElement, firstAnswer.answer)
        this.inputElement.dispatchEvent(
          new Event('input', { bubbles: true })
        )
      }
  }
}