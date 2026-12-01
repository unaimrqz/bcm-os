import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Permite cargar .env / .env.local desde la raíz del monorepo sin duplicar archivos
  envDir: '..',
});
