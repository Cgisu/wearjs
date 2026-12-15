import { PhoneLink, type PhoneMessage } from '@wearjs/plugin-phone-link/phone'

/** What the phone app does with the watch: the calls a phone app makes, checked by `tsc`. */
export async function start(show: (text: string) => void): Promise<void> {
  await PhoneLink.addListener('message', (message: PhoneMessage) => {
    show(`watch: ${JSON.stringify(message)}`)
  })
  await PhoneLink.addListener('context', context => show(`context: ${JSON.stringify(context)}`))
  const reachability = await PhoneLink.addListener('reachabilityChange', ({ reachable }) =>
    show(reachable ? 'watch reachable' : 'watch not reachable'),
  )
  const { reachable } = await PhoneLink.isReachable()
  if (reachable) await PhoneLink.send({ message: { kind: 'ping', from: 'phone' } })
  await PhoneLink.transfer({ message: { kind: 'queued', at: Date.now() } })
  await PhoneLink.updateContext({ context: { phoneTime: Math.floor(Date.now() / 1000) } })
  reachability.remove()
}
