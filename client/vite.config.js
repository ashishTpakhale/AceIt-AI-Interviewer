import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const config = { plugins: [react(), tailwindcss()] };
  if (command !== 'build') return config;

  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const projectId = env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || 'aceit-2d401';
  const publicSettings = {
    VITE_FIREBASE_APIKEY: env.VITE_FIREBASE_APIKEY,
  };
  const missing = Object.entries(publicSettings)
    .filter(([, value]) => !value?.trim() || /^your_.*_here$/.test(value))
    .map(([key]) => key);
  if (missing.length) throw new Error(`Missing client build configuration: ${missing.join(', ')}.`);
  if (process.env.FIREBASE_PROJECT_ID && projectId !== process.env.FIREBASE_PROJECT_ID) {
    throw new Error('The browser and server Firebase project IDs must match.');
  }

  return {
    ...config,
    define: {
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(''),
      'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify(projectId),
    },
  };
})
