/**
 * A stable choice in 0..count-1. The same seed always gives the same choices, so a schedule can be
 * worked out again, and the choices are spread evenly over any count.
 */
export const pick = (seed: string, count: number): number => {
  let hash = 2_166_136_261

  for (const character of seed) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619)

  // Two rounds of mixing. Without them the low bits follow the end of the seed, and a count of
  // three almost never picks one of the three.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)

  return ((hash ^ (hash >>> 16)) >>> 0) % count
}

/** The items in an order set by the seed. */
export const shuffled = <A>(items: ReadonlyArray<A>, seed: string): ReadonlyArray<A> => {
  const remaining = [...items]
  const result: Array<A> = []

  while (remaining.length > 0) result.push(...remaining.splice(pick(`${seed}:${result.length}`, remaining.length), 1))

  return result
}
