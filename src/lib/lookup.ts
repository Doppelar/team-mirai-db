const cache = new WeakMap<object, Map<string, unknown>>()

/** ID から 1 回で引ける Map。同じ配列なら作り直さない。 */
export function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  let map = cache.get(items) as Map<string, T> | undefined
  if (!map) {
    map = new Map(items.map((item) => [item.id, item]))
    cache.set(items, map)
  }
  return map
}
