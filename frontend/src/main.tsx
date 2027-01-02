import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import './index.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router'
import { Failure, Loading } from './components/ui'
import { AuthProvider } from './hooks/useAuth'
import { AppLayout } from './layouts/AppLayout'
import { NotFound } from './pages/NotFound'
import { SignIn } from './pages/SignIn'
import { ApiError } from './services/api'

const CommandCentre = lazy(() => import('./pages/CommandCentre'))
const Telemetry = lazy(() => import('./pages/Telemetry'))
const Incidents = lazy(() => import('./pages/Incidents'))
const IncidentPage = lazy(() => import('./pages/IncidentPage'))
const Investigator = lazy(() => import('./pages/Investigator'))
const Infrastructure = lazy(() => import('./pages/Infrastructure'))
const History = lazy(() => import('./pages/History'))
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

/** Old addresses keep working, with their time range and filters. */
function Moved({ to }: { to: string }) {
  const { search } = useLocation()
  return <Navigate to={to + search} replace />
}

const router = createBrowserRouter([
  { path: '/login', element: <SignIn mode="login" /> },
  { path: '/register', element: <SignIn mode="register" /> },
  {
    path: '/',
    element: <AppLayout />,
    errorElement: <Failure error={new Error('This page could not be shown. Reload to try again.')} retry={() => location.reload()} />,
    children: [
      { index: true, element: <CommandCentre /> },
      { path: 'telemetry', element: <Telemetry /> },
      { path: 'incidents', element: <Incidents /> },
      { path: 'incidents/:id', element: <IncidentPage /> },
      { path: 'investigator', element: <Investigator /> },
      { path: 'infrastructure', element: <Infrastructure /> },
      { path: 'history', element: <History /> },
      { path: 'performance', element: <Performance /> },
      { path: 'settings', element: <Settings /> },
      { path: 'logs', element: <Moved to="/telemetry" /> },
      { path: 'services', element: <Moved to="/infrastructure" /> },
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
