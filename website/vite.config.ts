import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative asset paths, so the site works at a domain root and under /tracelens/ on GitHub Pages.
export default defineConfig({ base: './', plugins: [react(), tailwindcss()] })
