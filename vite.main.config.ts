import { defineConfig } from 'vite';
import { testBuildConfig } from './vite.test-build';

// https://vitejs.dev/config
export default defineConfig(() => testBuildConfig());
