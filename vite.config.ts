import { defineConfig } from 'vite';
// Chemins relatifs : le site fonctionne aussi dans un sous-dossier (GitHub Pages).
export default defineConfig({ base: './', build: { target: 'es2022', chunkSizeWarningLimit: 900 } });
