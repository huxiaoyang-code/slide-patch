import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

export default defineConfig({
  base: './',
  plugins: [react(), {
    name: 'pdf-notices',
    apply: 'build',
    generateBundle() {
      const notices = ['LICENSE', 'cmaps/LICENSE'].map(name =>
        readFileSync(new URL('./node_modules/pdfjs-dist/' + name, import.meta.url), 'utf8'))
      this.emitFile({ type: 'asset', fileName: 'pdf-licenses.txt', source: notices.join('\n\n') })
    },
  }],
  build: { outDir: 'bundle', target: 'es2022' },
})
