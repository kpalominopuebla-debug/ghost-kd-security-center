export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  devtools: { enabled: true },
  modules: ['nuxt-quasar-ui'],
  runtimeConfig: {
    apiOrigin: 'http://127.0.0.1:3001'
  }
})
