import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useAuth } from '../contexts/AuthContext'
import { Eye, EyeOff } from 'lucide-react'
import toast from 'react-hot-toast'
import ToolForgeLogo from '../components/common/ToolForgeLogo'
import Button from '../components/ui/Button'

const schema = z
  .object({
    username: z
      .string()
      .min(3, 'Min 3 chars')
      .max(32)
      .regex(/^[a-z0-9_]+$/, 'Lowercase, numbers, underscores only'),
    full_name: z.string().min(1, 'Required').max(100),
    email: z.string().email('Enter a valid email'),
    password: z.string().min(8, 'Min 8 characters'),
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, {
    message: 'Passwords do not match',
    path: ['confirm'],
  })

export default function Register() {
  const { signUpWithEmail } = useAuth()
  const navigate = useNavigate()
  const [showPw, setShowPw] = useState(false)
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) })

  async function onSubmit(data) {
    try {
      await signUpWithEmail(data.email, data.password, data.username, data.full_name)
      toast.success('Account created! Check your email to confirm.')
      navigate('/login')
    } catch (err) {
      toast.error(err.message || 'Registration failed')
    }
  }

  return (
    <div className="min-h-[calc(100vh-64px)] flex items-center justify-center px-4 py-12 relative overflow-hidden">
      <div className="w-full max-w-md relative z-10">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center mb-4">
            <ToolForgeLogo size={42} />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Create your account</h1>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1 tracking-tight">
            Start building, executing, and publishing AI agents and tools
          </p>
        </div>

        <form
          onSubmit={handleSubmit(onSubmit)}
          className="rounded-2xl bg-[#111115]/90 border border-white/10 p-6 space-y-4 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.8)] backdrop-blur-xl"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="label">Username</label>
              <input
                {...register('username')}
                placeholder="john_doe"
                autoComplete="username"
                className="input"
              />
              {errors.username && (
                <p className="text-xs text-red-400 mt-1 font-normal tracking-tight">{errors.username.message}</p>
              )}
            </div>
            <div>
              <label className="label">Full Name</label>
              <input
                {...register('full_name')}
                placeholder="John Doe"
                autoComplete="name"
                className="input"
              />
              {errors.full_name && (
                <p className="text-xs text-red-400 mt-1 font-normal tracking-tight">{errors.full_name.message}</p>
              )}
            </div>
          </div>

          <div>
            <label className="label">Email address</label>
            <input
              {...register('email')}
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              className="input"
            />
            {errors.email && (
              <p className="text-xs text-red-400 mt-1 font-normal tracking-tight">{errors.email.message}</p>
            )}
          </div>

          <div>
            <label className="label">Password</label>
            <div className="relative">
              <input
                {...register('password')}
                type={showPw ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Min 8 characters"
                className="input pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer p-0.5"
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            {errors.password && (
              <p className="text-xs text-red-400 mt-1 font-normal tracking-tight">{errors.password.message}</p>
            )}
          </div>

          <div>
            <label className="label">Confirm Password</label>
            <input
              {...register('confirm')}
              type={showPw ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="Repeat your password"
              className="input"
            />
            {errors.confirm && (
              <p className="text-xs text-red-400 mt-1 font-normal tracking-tight">{errors.confirm.message}</p>
            )}
          </div>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full mt-2"
            isLoading={isSubmitting}
          >
            Create Account
          </Button>
        </form>

        <p className="text-center text-xs sm:text-sm text-zinc-500 mt-6 tracking-tight">
          Already have an account?{' '}
          <Link to="/login" className="text-[#F4F4F5] hover:underline font-medium transition-colors">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  )
}
