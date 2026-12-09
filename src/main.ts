import { existsSync } from "fs"
import { parseTxt } from './parseTxt'
import { WATCH } from './flags'
import { publish, disconnect, subscribe, connected, clearRetain, client } from './mqtt'
import { Action, AUTOMATION_DIR, Condition, Source, type Automation } from './core'
import { entities, parseHomeAssistant, type HAAutomation } from './parseHA'
import { allSuccessful, error, fileError, fileSuccess, log } from './logger'
import { listenHomeAssistant, listenTxt } from './listener'

const activeAutomations: Map<string, Map<string, string>> = new Map()

await connected

client.on('error', (err) => {
  error('MQTT Broker encountered an error:', err)
  process.exit(1)
})
if (WATCH)
  client.on('disconnect', () => {
    error('MQTT Broker disconnected!')
    process.exit(1)
  })

// returns true, if a device reload is needed
function cleanDevice(target: string, queue?: Map<string, string>): boolean {
  let needDeviceReload = false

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

  return needDeviceReload
}

function publishAutomation({ target, sources, conditions, actions }: Automation) {
  const queue: Map<string, string> = new Map()

  for (const entry of sources)
    queue.set(`${target}/automations/add/source/${entry.id}`, JSON.stringify(entry))
  for (const entry of conditions)
    queue.set(`${target}/automations/add/condition/${entry.id}`, JSON.stringify(entry))
  for (const entry of actions)
    queue.set(`${target}/automations/add/action/${entry.id}`, JSON.stringify(entry))

  const needDeviceReload = cleanDevice(target, queue)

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

const knownTargets = new Set<string>()

const promises = []

promises.push(subscribe('home/+/automations/add/#', (msg, topic) => {
  const target = topic.slice(0, topic.indexOf('/', 5))
  knownTargets.add(target)
  let cur = activeAutomations.get(target)
  if (!cur) {
    cur = new Map()
    activeAutomations.set(target, cur)
  }
  cur.set(topic, msg)
  if (!WATCH)
    return 500
}, WATCH ? undefined : 5000))

promises.push(subscribe('home/+/availability', (msg, topic) => {
  const target = topic.slice(0, topic.indexOf('/', 5))
  knownTargets.add(target)
  if (!WATCH)
    return 500
}, WATCH ? undefined : 5000))

if (!WATCH) {
  await Promise.all(promises)
  log('Discovered valid Targets:\n\t' + knownTargets.values().toArray().join('\n\t'))
}

function targetFromTopic(topic: string): string | null {
  let target = ''
  if (topic.startsWith('homeassistant/')) {
    if (topic.endsWith('/state'))
      target = entities.values().find(x => x.stateTopic === topic)?.targetTopic ?? ''
    else if (topic.endsWith('/command'))
      target = entities.values().find(x => x.commandTopic === topic)?.targetTopic ?? ''
    else
      target = 'home/' + (topic.split('/')[2] ?? '')
  }
  else if (topic.startsWith('home/')) {
    const si = topic.indexOf('/', 5)
    if (si === -1)
      target = topic
    else
      target = topic.slice(0, si)
  }

  if (target && knownTargets.has(target))
    return target
  else
    return null
}

function collectUsed(condition: Condition | Source, conditions: Set<Condition>, sources: Set<Source>) {
  if (condition instanceof Source) {
    sources.add(condition)
    return
  }

  conditions.add(condition)
  collectUsed(condition.a, conditions, sources)
  if (typeof condition.b !== 'number')
    collectUsed(condition.b, conditions, sources)
}

function publishParsed() {
  const automations = new Map<string, { sources: Set<Source>, conditions: Set<Condition>, actions: Action[] }>()

  for (const act of Action.all) {
    const sources = new Set<Source>()
    const conditions = new Set<Condition>()

    sources.add(act.trigger)
    collectUsed(act.condition, conditions, sources)

    let target = targetFromTopic(act.topic)

    if (target === null) {
      for (const { topic } of sources) {
        target = targetFromTopic(topic)
        if (target)
          break
      }
      if (target === null)
        fileError(`Action [${act.topic}] = ${act.data}`, 'Could not find a suitable target to assign the automation to!')
    }

    let atms = automations.get(target)
    if (!atms) {
      atms = {
        sources: sources,
        conditions: conditions,
        actions: [act],
      }
      automations.set(target, atms)
    } else {
      for (const src of sources.values())
        atms.sources.add(src)
      for (const src of conditions.values())
        atms.conditions.add(src)
      atms.actions.push(act)
    }
  }

  for (const t of activeAutomations.keys()) {
    if (!automations.has(t)) {
      log(`Cleaned off device automations from "${t}"`)
      cleanDevice(t)
    }
  }

  for (const [target, atm] of automations.entries()) {
    publishAutomation({
      target,
      sources: atm.sources.values().map(x => x.toJSON()).toArray(),
      conditions: atm.conditions.values().map(x => x.toJSON()).toArray(),
      actions: atm.actions.map(x => x.toJSON()),
    })
  }
}

let allGoodTimeout: NodeJS.Timeout | null = null

async function listener(data: string | HAAutomation, name: string) {
  if (allGoodTimeout !== null) {
    clearTimeout(allGoodTimeout)
    allGoodTimeout = null
  }
  try {
    if (typeof data === 'string')
      await parseTxt(data)
    else
      await parseHomeAssistant(data)

    fileSuccess(name)

    allGoodTimeout = setTimeout(() => {
      allGoodTimeout = null
      publishParsed()

      Source.all.length = 0
      Condition.all.length = 0
      Action.all.length = 0
      allSuccessful()

      if (!WATCH)
        Bun.sleep(100).then(() => disconnect())
    }, 3000)
  } catch (err) {
    fileError(name, (err as any)?.toString() ?? JSON.stringify(err ?? null))
  }
}

if (existsSync(AUTOMATION_DIR))
  await listenTxt(listener)
await listenHomeAssistant(listener)

if (!WATCH)
  await new Promise<void>((resolve) => client.on('close', resolve))
