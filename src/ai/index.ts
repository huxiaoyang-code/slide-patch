import type { CreateAI } from '../contracts'
import { createCompletion } from './completion'
import { generate } from './generate'
import { rewrite } from './rewrite'

export const createAI: CreateAI = (complete, onUsage) => {
  const ask = createCompletion(complete, onUsage)
  return {
    generate: (request, controls) => generate(ask, request, controls),
    rewrite: request => rewrite(ask, request),
  }
}
