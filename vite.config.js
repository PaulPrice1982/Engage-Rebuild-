import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { fileURLToPath, URL } from 'node:url';
import { deploymentJson } from './scripts/build-info.mjs';
export default defineConfig({plugins:[react(),deploymentJson()],resolve:{alias:{'@':fileURLToPath(new URL('./src',import.meta.url))}},server:{proxy:{'/api':'http://127.0.0.1:3001'}}});
