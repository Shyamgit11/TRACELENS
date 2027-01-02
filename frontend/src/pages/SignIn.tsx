import { useMutation } from '@tanstack/react-query'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { Mark } from '../components/Logo'
import { Button, Field, FormError, Input } from '../components/ui'
import { useAuth } from '../hooks/useAuth'

export function SignIn({ mode }: { mode: 'login' | 'register' }) {
  const { me, enter } = useAuth()
  const state = useLocation().state as { from?: string; unreachable?: string | null } | null
  const register = mode === 'register'
  const submit = useMutation({ mutationFn: (body: object) => enter(`/auth/${mode}`, body) })
  if (me) return <Navigate to={state?.from ?? '/'} replace />

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    submit.mutate(Object.fromEntries(new FormData(event.currentTarget)))
  }
  return (
    <main className="grid min-h-dvh place-items-center bg-[radial-gradient(60%_60%_at_50%_40%,#0d1828,#07090d)] p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <Mark size={28} />
          <h1 className="text-xl font-medium">{register ? 'Create your account' : 'Sign in to TraceLens'}</h1>
        </div>
        <form onSubmit={onSubmit} className="space-y-4 border border-line bg-side p-5">
          {register && (
            <Field label="Name">
              <Input name="name" required maxLength={100} autoComplete="name" />
            </Field>
          )}
          <Field label="Email">
            <Input name="email" type="email" required autoComplete="email" />
          </Field>
          <Field label="Password" hint={register ? 'At least 10 characters' : undefined}>
            <Input name="password" type="password" required minLength={register ? 10 : 1} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} />
          </Field>
          {register && (
            <Field label="Project name" hint="A project holds the services you monitor together">
              <Input name="project_name" required maxLength={100} defaultValue="My project" />
            </Field>
          )}
          <FormError error={submit.error ?? (state?.unreachable ? new Error(state.unreachable) : null)} />
          <Button type="submit" tone="primary" className="w-full" disabled={submit.isPending}>
            {register ? 'Create account' : 'Sign in'}
          </Button>
        </form>
        <p className="mt-4 text-center text-[13px] text-soft">
          {register ? 'Already registered? ' : 'New here? '}
          <Link to={register ? '/login' : '/register'} state={state} onClick={() => submit.reset()} className="text-accent hover:underline">
            {register ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
      </div>
    </main>
  )
}
