import { existsSync } from "fs"
import { parseTxt } from './parseTxt'
import { WATCH } from './flags'
import { publish, disconnect, subscribe, connected, clearRetain, client } from './mqtt'
import { Action, AUTOMATION_DIR, Condition, Source, type Automation } from './core'
import { parseHomeAssistant, type HAAutomation } from './parseHA'
import { allSuccessful, error, fileError, fileSuccess, log } from './logger'
import { listenHomeAssistant, listenTxt } from './listener'

const activeAutomations: Map<string, Map<string, string>> = new Map()

await connected

client.on('error', (err) => {
  error('MQTT Broker encountered an error:', err)
  process.exit(1)
})
client.on('disconnect', () => {
  error('MQTT Broker disconnected!')
  process.exit(1)
})

// returns true, if a device reload is needed
async function cleanDevice(target: string, queue?: Map<string, string>): Promise<boolean> {
  let needDeviceReload = false

  if (WATCH) {
    const cur = activeAutomations.get(target)
    if (!cur)
      return false

    for (const [topic, msg] of cur.entries()) {
      const next = queue?.get(topic)
      if (next === msg) {
        queue?.delete(topic)
      }
      else if (!next) {
        needDeviceReload = true
        clearRetain(topic)
      }
      else {
        needDeviceReload = true
      }
    }
  }
  else {
    await subscribe(`${target}/automations/add/#`, (data, topic) => {
      const next = queue?.get(topic)
      if (next === data.toString()) {
        queue?.delete(topic)
      }
      else if (!next) {
        needDeviceReload = true
        clearRetain(topic)
      }
      else {
        needDeviceReload = true
      }

      return 500
    }, 5000)
  }

  return needDeviceReload
}

async function publishAutomation({ target, sources, conditions, actions }: Automation) {
  const queue: Map<string, string> = new Map()

  for (const entry of sources)
    queue.set(`${target}/automations/add/source/${entry.id}`, JSON.stringify(entry))
  for (const entry of conditions)
    queue.set(`${target}/automations/add/condition/${entry.id}`, JSON.stringify(entry))
  for (const entry of actions)
    queue.set(`${target}/automations/add/action/${entry.id}`, JSON.stringify(entry))

  const needDeviceReload = await cleanDevice(target, queue)

  if (queue.size === 0 && !needDeviceReload) {
    log(`Device "${target}" already fully up-to-date on automations`)
    return
  }

  if (queue.size) {
    for (const [topic, msg] of queue.entries()) {
      publish(topic, msg, true)
    }
  }

  if (needDeviceReload) {
    publish(`${target}/automations/reload`)
  }
}

// TODO: need to fix bug, when multiple automations have the same target device, src/cond/act "unique" ids will collide!

if (WATCH)
  subscribe('home/+/automations/add/#', (msg, topic) => {
    const target = topic.slice(0, topic.indexOf('/', 5))
    let cur = activeAutomations.get(target)
    if (!cur) {
      cur = new Map()
      activeAutomations.set(target, cur)
    }
    cur.set(topic, msg)
  })

// if (ok) {
//   if (changed)
//     allSuccessful()
//
//   let removed = false
//
//   for (const file of last.keys()) {
//     if (!files.includes(file)) {
//       removed = true
//       last.delete(file)
//     }
//   }
//
//   if (removed || changed) {
//     for (const t of activeAutomations.keys()) {
//       if (!targets.has(t)) {
//         log(`Removed automations from device "${t}"`)
//         cleanDevice(t)
//       }
//     }
//   }
// }

let allGoodTimeout: NodeJS.Timeout | null = null

async function listener(data: string | HAAutomation, name: string) {
  if (allGoodTimeout !== null) {
    clearTimeout(allGoodTimeout)
    allGoodTimeout = null
  }
  try {
    const atm = (typeof data === 'string') ? await parseTxt(data) : await parseHomeAssistant(data)

    await publishAutomation(atm)

    fileSuccess(name, [atm])

    allGoodTimeout = setTimeout(() => {
      allGoodTimeout = null
      allSuccessful()

      Source.all.length = 0
      Condition.all.length = 0
      Action.all.length = 0
    }, 3000)
  } catch (err) {
    fileError(name, (err as any)?.toString() ?? JSON.stringify(err ?? null))
  }
}

if (existsSync(AUTOMATION_DIR))
  await listenTxt(listener)
await listenHomeAssistant(listener)

if (!WATCH) {
  allSuccessful()
  await Bun.sleep(100)
  disconnect()
}
