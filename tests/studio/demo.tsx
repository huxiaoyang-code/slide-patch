import { createRoot } from 'react-dom/client'
import { Studio } from '../../src/studio'
import { withModels } from './modelFixtures'
import { createFixtures } from './fixtures'

const fixture = createFixtures()
if (!new URLSearchParams(location.search).has('legacy')) fixture.ports.ai = withModels(fixture.ports.ai)
Object.assign(window, { fixture })
createRoot(document.getElementById('root')!).render(<Studio {...fixture.ports} />)
