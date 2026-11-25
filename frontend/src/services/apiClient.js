import axios from 'axios'
import { supabase } from './supabaseClient'

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:4000',
  timeout: 35000,
})

apiClient.interceptors.request.use(async (config) => {
  const { data: { session } } = await supabase.auth.getSession()
  if (session?.access_token) {
    config.headers.Authorization = `Bearer ${session.access_token}`
  }
  return config
})

apiClient.interceptors.response.use(
  (res) => res,
  (err) => {
    const data = err.response?.data
    const message = data?.error || err.message || 'An error occurred'
    const errorObj = new Error(message)
    errorObj.status = err.response?.status
    errorObj.response = err.response
    errorObj.requestId = data?.requestId || err.response?.headers?.['x-request-id'] || null
    errorObj.code = data?.code || null
    errorObj.details = data?.details || null
    return Promise.reject(errorObj)
  }
)

export default apiClient
