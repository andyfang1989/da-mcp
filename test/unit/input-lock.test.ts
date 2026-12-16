import { describe, it, expect } from 'vitest'
import { withInputLock } from '../../src/input/lock.js'
import { INPUT_TOOLS } from '../../src/server.js'
import { ALL_TOOLS } from '../../src/tools/index.js'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

describe('withInputLock', () => {
  it('runs two actions started together one after the other', async () => {
    const log: string[] = []
    const action = (name: string, ms: number) => async () => {
      log.push(`${name} start`)
      await sleep(ms)
      log.push(`${name} end`)
      return name
    }
    const results = await Promise.all([
      withInputLock(action('hold shift', 30)),
      withInputLock(action('click', 1)),
    ])
    expect(results).toEqual(['hold shift', 'click'])
    expect(log).toEqual(['hold shift start', 'hold shift end', 'click start', 'click end'])
  })

  it('covers every tool that names an input action', () => {
    for (const name of INPUT_TOOLS) {
      expect(ALL_TOOLS.some((tool) => tool.name === name)).toBe(true)
    }
  })
})
