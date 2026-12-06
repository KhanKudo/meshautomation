import { parseTxt } from './parseTxt'
import { existsSync, readdirSync, statSync } from 'fs'
import { WATCH } from './flags'
import { publish, disconnect, subscribe, connected, clearRetain } from './mqtt'
import type { Automation } from './core'
import { parseHomeAssistant } from './parseHA'
import { allSuccessful, fileError, fileSuccess, info, log } from './logger'

const AUTOMATION_DIR = './automations'

const activeAutomations: Map<string, Map<string, string>> = new Map()

await connected

async function parseFile(filePath: string): Promise<Automation[]> {
  try {
    log(`[ Parsing "${filePath}" ]`)
    let res;
    if (filePath.endsWith('.txt'))
      res = await parseTxt(AUTOMATION_DIR + '/' + filePath).then(a => [a])
    else if (filePath.endsWith('.yaml'))
      res = await parseHomeAssistant(AUTOMATION_DIR + '/' + filePath)
    else
      throw new Error(`Could not parse unsupported file type`)

    fileSuccess(filePath, res)
    return res
  } catch (err) {
    fileError(filePath, (err as any)?.toString() ?? JSON.stringify(err ?? null))
  }
}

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

async function configureAutomations(automations: Automation[]) {
  for (const { target, sources, conditions, actions } of automations) {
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
      continue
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
}

// TODO: need to fix bug, when multiple automations have the same target device, src/cond/act "unique" ids will collide!

if (WATCH) {
  subscribe('home/+/automations/add/#', (msg, topic) => {
    const target = topic.slice(0, topic.indexOf('/', 5))
    let cur = activeAutomations.get(target)
    if (!cur) {
      cur = new Map()
      activeAutomations.set(target, cur)
    }
    cur.set(topic, msg)
  })
  const last: Map<string, number> = new Map()
  setInterval(async () => {
    let ok = true
    let changed = false
    const targets: Set<string> = new Set()
    const files = readdirSync(AUTOMATION_DIR)
    for (const file of files) {
      const filePath = AUTOMATION_DIR + '/' + file
      const ms = statSync(filePath).mtimeMs
      if (last.get(file) === ms) {
        info(`File unchanged "${file}" (skip)`)
        continue
      }

      last.set(file, ms)
      changed = true
      if (existsSync(filePath)) {
        const atms = await parseFile(file)
        for (const { target } of atms)
          targets.add(target)
        await configureAutomations(atms).catch(() => { ok = false })
      }
    }

    if (ok) {
      if (changed)
        allSuccessful()

      let removed = false

      for (const file of last.keys()) {
        if (!files.includes(file)) {
          removed = true
          last.delete(file)
        }
      }

      if (removed || changed) {
        for (const t of activeAutomations.keys()) {
          if (!targets.has(t)) {
            log(`Removed automations from device "${t}"`)
            cleanDevice(t)
          }
        }
      }
    }
  }, 15000)
}
else {
  for (const file of readdirSync(AUTOMATION_DIR)) {
    await configureAutomations(await parseFile(file))
  }

  allSuccessful()

  await Bun.sleep(100)

  disconnect()
}
