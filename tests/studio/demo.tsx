import { createRoot } from 'react-dom/client'
import { Studio } from '../../src/studio'
import { createFixtures } from './fixtures'

const fixture = createFixtures()
Object.assign(window, { fixture })
createRoot(document.getElementById('root')!).render(<Studio {...fixture.ports} />)
