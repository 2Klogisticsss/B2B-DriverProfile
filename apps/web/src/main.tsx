import { StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { initTheme } from './lib/theme'
import { releaseSplash } from './lib/splash'
import './index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      // กลับเข้าแอป/แท็บ → ดึงใหม่เฉพาะข้อมูลที่เก่ากว่า staleTime — สำรองให้ช่อง realtime (App.tsx)
      // ที่มือถืออาจตัดตอนพักแอปไว้นาน ๆ
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
})

initTheme()

// ซ่อนหน้าโหลดเมื่อ render แรกไม่มีใครถือไว้ — กันกรณีแอปพังแล้วหน้าโหลดบังหน้า error
function SplashGate({ children }: { children: ReactNode }) {
  useEffect(releaseSplash, [])
  return children
}

// เก็บไฟล์แอปไว้ในเครื่อง (public/sw.js) — เปิดครั้งต่อไปเร็วแบบแอปมือถือ เฉพาะเว็บจริง
// (dev/โหมดทดลองไม่ลง ไม่งั้นแคชไฟล์ระหว่างแก้โค้ดจนงง)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'))
}

const root = document.getElementById('root')
if (!root) throw new Error('ไม่พบ element #root')

createRoot(root).render(
  <StrictMode>
    <SplashGate>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </ErrorBoundary>
    </SplashGate>
  </StrictMode>,
)
