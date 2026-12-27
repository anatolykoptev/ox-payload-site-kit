/**
 * Notices what changed in a source that tells nobody (another service's database has no publish hook here): read a digest per key, compare
 * with what was seen last, hand the changed keys on, which usually means retiring their tags. What was seen moves on only after the hand-over
 * succeeded, so a failed read or a failed hand-over is found again at the next turn.
 */
export type Digests = ReadonlyMap<string, string>

/** New, changed and gone keys. */
const changedKeys = (before: Digests, after: Digests): string[] =>
  [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key))

/** `health` is told the outcome of every turn. */
export type Watched = {
  handOver: (keys: string[]) => Promise<void>
  health?: (healthy: boolean) => void
  name: string
  read: () => Promise<Digests>
}

export function changeWatch({ name, read, handOver, health }: Watched): {
  start: (waitMs: number, everyMs: number) => Promise<void>
  turn: () => Promise<void>
} {
  let seen: Digests | null = null
  /** The start gave up waiting for the baseline: what was drawn meanwhile may be out of date. */
  let late = false
  let down = false
  let running: null | Promise<void> = null

  const once = async () => {
    try {
      const next = await read()
      // With a late baseline every key counts as changed, once; with one on time nothing does. A key gone before a late baseline is not
      // named, which does no harm while what is drawn without a healthy watch is short-lived (`health`).
      const changed = seen ? changedKeys(seen, next) : late ? [...next.keys()] : []
      if (changed.length || (!seen && late)) {
        await handOver(changed)
        console.log(`${name}: changed=${changed.length}`)
      }
      seen = next
      health?.(true)
      if (down) console.warn(`${name}: recovered`)
      down = false
    } catch (error) {
      health?.(false)
      const reason = (error as { code?: string })?.code || (error instanceof Error ? error.message.slice(0, 60) : 'error')
      if (!down) console.error(`${name}: failing reason=${reason}; changes are picked up when it recovers`)
      down = true
    }
  }
  /** One turn at a time: a slow read is not overtaken by the next. */
  const turn = (): Promise<void> => {
    running ??= once().finally(() => {
      running = null
    })
    return running
  }

  return {
    /** Takes the baseline, waiting no longer than `waitMs` for it, then reads every `everyMs`. */
    async start(waitMs, everyMs) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const patience = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs)
      })
      await Promise.race([turn(), patience])
      clearTimeout(timer)
      late = !seen
      setInterval(() => {
        // A read that hangs answers neither way, and what depends on the watch would live long without one.
        if (running) health?.(false)
        void turn()
      }, everyMs).unref()
    },
    turn,
  }
}
