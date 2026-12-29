import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
export default defineConfig({
 plugins:[react()],base:'./',
 build:{outDir:'dist-audit-temp',emptyOutDir:true,assetsInlineLimit:1000000,rollupOptions:{input:fileURLToPath(new URL('./audit.html',import.meta.url)),output:{inlineDynamicImports:true}}}
});
