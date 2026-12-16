import { BrowserWindow, dialog, type IpcMainInvokeEvent, type MessageBoxOptions } from 'electron'

/**
 * The two trust questions, asked by main so that no script in the window can answer them: turning on
 * unreviewed main code, and adding a custom source. Each is modal on the window that asked.
 */

function ask(event: IpcMainInvokeEvent, options: MessageBoxOptions) {
  const owner = BrowserWindow.fromWebContents(event.sender)
  return owner ? dialog.showMessageBox(owner, options) : dialog.showMessageBox(options)
}

const TRUST_DETAIL = 'Unreviewed main code can read your files and your API key, and do anything your account can. Changes apply at the next start.'

/**
 * Whether the player turned on unreviewed main code. **Turn on** counts only with the box ticked;
 * pressed without it, the question is asked again with a line saying so.
 */
export async function askAllowUnreviewedMain(event: IpcMainInvokeEvent): Promise<boolean> {
  let detail = TRUST_DETAIL
  for (;;) {
    const answer = await ask(event, {
      type: 'warning',
      title: 'Allow unreviewed main code?',
      message: 'Allow unreviewed main code?',
      detail,
      checkboxLabel: 'I understand what unreviewed main code can do',
      checkboxChecked: false,
      buttons: ['Turn on', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    if (answer.response !== 0) return false
    if (answer.checkboxChecked) return true
    detail = `${TRUST_DETAIL}\n\nTick the box to turn it on.`
  }
}

/** Whether the player agreed to add a custom source, named by its address. */
export async function askAddSource(event: IpcMainInvokeEvent, address: string): Promise<boolean> {
  const answer = await ask(event, {
    type: 'warning',
    title: 'Add this source?',
    message: 'Add this source?',
    detail: `${address}\n\nMods from this source are not reviewed by Venus Extracurriculars. Install only from people you trust.`,
    buttons: ['Add', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true
  })
  return answer.response === 0
}
