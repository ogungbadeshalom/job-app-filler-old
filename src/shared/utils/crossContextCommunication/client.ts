import { ResponseBody } from "../types"
import { v4 as uuid4 } from 'uuid'
/** Util func. */
const sendEvent = (eventName: string, detail: any) => {
    const event = new CustomEvent(eventName, { detail })
    document.dispatchEvent(event)
  }
export class Client {
    url: string
  
    constructor(url: string) {
      this.url = url
    }
  
  
    public send<ResponseData = any>(
          methodName: string,
          data?: any,
          timeout: number = 5000
        ): Promise<ResponseBody<ResponseData>> {
          const requestId = uuid4()
          return new Promise<ResponseBody<ResponseData>>((resolve, reject) => {
            let settled = false
            let timer: ReturnType<typeof setTimeout>
            // setup ResponseEvent listener and
            function eventHandler(event: CustomEvent) {
              if (settled) return
              settled = true
              clearTimeout(timer)
              document.removeEventListener(requestId, eventHandler)
              // @ts-ignore
              if (methodName === 'aiAutofill') console.log('[jaf] client got response for aiAutofill')
              resolve(event.detail)
            }
            document.addEventListener(requestId, eventHandler)

            // send RequestEvent
            this.sendRequest(requestId, methodName, data)
            // @ts-ignore
            if (methodName === 'aiAutofill') console.log('[jaf] client sent aiAutofill request')

            // timeout — must be cleared on settle: a dangling 120s timer per
            // aiAutofill call used to linger and fire reject() on an
            // already-resolved promise on every page.
            timer = setTimeout(() => {
              if (settled) return
              settled = true
              document.removeEventListener(requestId, eventHandler)
              reject(new Error(`Timeout: ${timeout} ms`))
            }, timeout)
          })
        }
  
    private sendRequest(requestId: string, methodName: string, data?: any) {
      sendEvent(this.url, { requestId, methodName, data })
    }
  }
  