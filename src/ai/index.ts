import type { CreateAI } from '../contracts'
import { createCompletion } from './completion'
import { generate } from './generate'
import { rewrite } from './rewrite'

export const createAI: CreateAI = (complete, onUsage) => {
  const ask = createCompletion(complete, onUsage)
  return {
    models: complete.models,
    turn: (system, observation, controls) => ask(system, observation, 8192, undefined, { ...controls, agent: true }),
    generate: (request, controls) => generate(ask, request, controls),
    rewrite: (request, controls) => rewrite(ask, request, controls),
  }
}
