import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/inter/wght.css'
import '@fontsource/jetbrains-mono/400.css'
import './index.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { Failure, Loading } from './components/ui'
import { AuthProvider } from './hooks/useAuth'
import { AppLayout } from './layouts/AppLayout'
import { NotFound } from './pages/NotFound'
import { SignIn } from './pages/SignIn'
import { ApiError } from './services/api'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Logs = lazy(() => import('./pages/Logs'))
const Incidents = lazy(() => import('./pages/Incidents'))
const IncidentPage = lazy(() => import('./pages/IncidentPage'))
const Investigator = lazy(() => import('./pages/Investigator'))
const Services = lazy(() => import('./pages/Services'))
const Performance = lazy(() => import('./pages/Performance'))
const Settings = lazy(() => import('./pages/Settings'))

const client = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      // Trying again cannot fix a request the server refused.
      retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
    },
  },
})

const router = createBrowserRouter([
  { path: '/login', element: <SignIn mode="login" /> },
  { path: '/register', element: <SignIn mode="register" /> },
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <Failure error={new Error('This page could not be shown. Reload to try again.')} retry={() => location.reload()} />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'logs', element: <Logs /> },
      { path: 'incidents', element: <Incidents /> },
      { path: 'incidents/:id', element: <IncidentPage /> },
      { path: 'investigator', element: <Investigator /> },
      { path: 'services', element: <Services /> },
      { path: 'performance', element: <Performance /> },
      { path: 'settings', element: <Settings /> },
      { path: '*', element: <NotFound /> },
    ],
  },
])

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <AuthProvider>
        <Suspense fallback={<Loading />}>
          <RouterProvider router={router} />
        </Suspense>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
)
