import type { CreateAI } from '../contracts'
import { createCompletion } from './completion'
import { generate } from './generate'
import { rewrite } from './rewrite'

export const createAI: CreateAI = (complete, onUsage) => {
  const ask = createCompletion(complete, onUsage)
  return {
    generate: request => generate(ask, request),
    rewrite: request => rewrite(ask, request),
  }
}
