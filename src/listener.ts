import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { AUTOMATION_DIR } from "./core";
import { error, info, log } from "./logger";
import type { HAAutomation } from "./parseHA";
import { WATCH } from './flags';

type HAState = {
  entity_id: string
  attributes: {
    id?: string
    friendly_name?: string
  }
}

export async function listenHomeAssistant(listener: (yaml: HAAutomation, name: string) => Promise<void>): Promise<void> {
  if (!import.meta.env.HA_URL)
    throw new Error('Missing required HA_URL environment variable!')
  if (!import.meta.env.HA_TOKEN)
    throw new Error('Missing required HA_TOKEN environment variable!')

  const URL = import.meta.env.HA_URL
  const TOKEN = import.meta.env.HA_TOKEN

  const headers = { Authorization: `Bearer ${TOKEN}` }

  async function loadAutomations(): Promise<void> {
    const states = await (await fetch(`${URL}/api/states`, { headers })).json() as HAState[]

    const ids = states.filter(s => s.entity_id.startsWith("automation.") && s.attributes.id)

    const atms = await Promise.all(ids.map(
      async ({ attributes: { id } }) =>
        (await fetch(`${URL}/api/config/automation/config/${encodeURIComponent(id!)}`, { headers })).json() as Promise<HAAutomation>
    ))

    for (const atm of atms)
      await listener(atm, atm.alias ?? atm.id ?? atm.description ?? 'Unknown Automation')
  }

  if (!WATCH)
    return loadAutomations()

  const ws = new WebSocket(URL.replace(/^http/, 'ws') + '/api/websocket')

  if (WATCH)
    ws.onclose = ({ reason }) => {
      error('Home Assistant websocket connection closed!', reason)
      process.exit(1)
    }

  ws.onerror = (err) => {
    error('Home Assistant websocket error:', err)
    process.exit(1)
  }

  let subId = 1
  ws.onmessage = async (e) => {
    const msg = JSON.parse(e.data.toString())
    if (msg.type === 'auth_required') {
      ws.send(JSON.stringify({ type: 'auth', access_token: TOKEN }))
    } else if (msg.type === 'auth_ok') {
      ws.send(JSON.stringify({ id: subId++, type: 'subscribe_events', event_type: 'automation_reloaded' }))
      return loadAutomations()
    } else if (msg.type === 'event' && msg.event?.event_type === 'automation_reloaded') {
      return loadAutomations()
    }
  }
}

export async function listenTxt(listener: (txt: string, file: string) => Promise<void>): Promise<void> {
  const last: Map<string, number> = new Map()
  async function readAll() {
    const files = readdirSync(AUTOMATION_DIR)
    for (const file of files) {
      const filePath = AUTOMATION_DIR + '/' + file
      const ms = statSync(filePath).mtimeMs
      if (last.get(file) === ms) {
        info(`File unchanged "${file}" (skip)`)
        continue
      }

      last.set(file, ms)
      if (existsSync(filePath)) {
        await listener(readFileSync(filePath).toString(), file)
      }
    }
  }

  if (WATCH)
    setInterval(() => readAll(), 15000)

  return readAll()
}
