type Flight = { next?: Promise<unknown>; running: Promise<unknown> }

/**
 * One read at a time for the same arguments. A caller that finds one running does not join it (it may have read the rows before the
 * change this caller is here for): it waits for the next one, shared by everybody who came meanwhile. So each caller gets rows read
 * after it asked, and a hundred pages rebuilt at once after a publish cost two reads of the catalogue, not a hundred.
 */
export function sharedRead<A extends unknown[], R>(read: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const flights = new Map<string, Flight>()
  const start = (key: string, args: A): Promise<R> => {
    const running = read(...args)
    const flight: Flight = { running }
    flights.set(key, flight)
    const done = () => {
      if (flights.get(key) === flight && !flight.next) flights.delete(key)
    }
    running.then(done, done)
    return running
  }
  return (...args) => {
    const key = JSON.stringify(args)
    const flight = flights.get(key)
    if (!flight) return start(key, args)
    const again = () => start(key, args)
    flight.next ??= flight.running.then(again, again)
    return flight.next as Promise<R>
  }
}
