import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  // 离线展示构建使用相对路径，便于直接从本地文件打开；正常构建保持根路径。
  base: process.env.VITE_SHOWCASE === 'true' ? './' : '/',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['.trycloudflare.com', 'terminal.local'],
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
