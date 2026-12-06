import type { Automation } from "./core"
import { DEBUG } from "./flags"
import { client, LWT_TOPIC, publish } from "./mqtt"

function pubConf() {
  const base = {
    has_entity_name: true,
    retain: true,
    device: {
      manufacturer: 'Luka Milenkovic',
      model: 'Bun',
      name: 'Automation Server',
      sw_version: '0.1.0',
      identifiers: 'automation-server'
    },
    availability_topic: LWT_TOPIC,
    command_topic: '~/command',
    state_topic: '~/state',
  }

  publish('homeassistant/binary_sensor/automation_server_mesh_automation_flag/config', JSON.stringify({
    ...base,
    '~': 'homeassistant/binary_sensor/automation_server_mesh_automation_flag',
    name: 'Mesh Automation Flag',
    unique_id: 'automation_server_mesh_automation_flag',
  }), true)

  publish('homeassistant/binary_sensor/automation_server_mesh_automation_flag/state', 'OFF', true)

  publish('homeassistant/binary_sensor/automation_server_status/config', JSON.stringify({
    ...base,
    '~': 'homeassistant/binary_sensor/automation_server_status',
    name: 'Status',
    unique_id: 'automation_server_status',
  }), true)

  publish('homeassistant/sensor/automation_server_message/config', JSON.stringify({
    ...base,
    '~': 'homeassistant/sensor/automation_server_message',
    name: 'Message',
    unique_id: 'automation_server_message',
  }), true)
}

client.on('connect', () => {
  pubConf()
})

export function fileError(file: string, err: string): never {
  publish('homeassistant/binary_sensor/automation_server_status/state', 'OFF', true)
  publish('homeassistant/sensor/automation_server_message/state', `[ERROR] Failed to parse automation file "${file}": ${err}`, true)
  error(`Failed to parse automation file "${file}":\n\t${err.replaceAll('\n', '\n\t')}`)
  throw new Error(err)
}

export function allSuccessful() {
  publish('homeassistant/sensor/automation_server_message/state', 'OK', true)
  publish('homeassistant/binary_sensor/automation_server_status/state', 'ON', true)
  log('Successfully loaded all automation files!')
}

export function fileSuccess(file: string, automations: Automation[]) {
  const msg = `Loaded "${file}" (${automations.length}A/${automations.reduce((s, x) => s + x.sources.length, 0)}s/${automations.reduce((s, x) => s + x.conditions.length, 0)}c/${automations.reduce((s, x) => s + x.actions.length, 0)}a)`
  publish('homeassistant/binary_sensor/automation_server_status/state', 'OFF', true)
  publish('homeassistant/sensor/automation_server_message/state', msg, true)
  log(msg)
}

export function log(...args: any) {
  console.log('[log]', ...args)
}

export function info(...args: any) {
  if (DEBUG)
    console.info('[info]', ...args)
}

export function error(...args: any) {
  console.error('[error]', ...args)
}