export const WATCH = Bun.argv.includes('--watch')
export const DRYRUN = Bun.argv.includes('--dry')
export const DEBUG = Bun.argv.includes('--debug')