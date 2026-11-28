import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/runninghub': {
        target: 'https://www.runninghub.cn',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/runninghub/, ''),
      },
      '/api/newapi': {
        target: 'http://38.145.218.40:12001',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/newapi/, ''),
      },
      '/api/volink': {
        target: 'https://api.volink.org',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/volink/, ''),
      },
      '/api/ark': {
        target: 'https://ark.cn-beijing.volces.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/ark/, ''),
      },
    },
  },
})
