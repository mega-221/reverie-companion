import { useState } from 'react';
import { supabase } from './supabase';

type AuthMode = 'signin' | 'signup' | 'forgot';

function PasswordToggleButton({
  visible,
  onToggle,
}: {
  visible: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={visible ? 'Hide password' : 'Show password'}
      title={visible ? 'Hide password' : 'Show password'}
      className="absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-1 text-xs font-bold rounded hover:bg-white/10 transition-colors"
      style={{ color: 'var(--rev-text-muted)' }}
    >
      {visible ? 'Hide' : 'Show'}
    </button>
  );
}

export default function AuthForm({
  compact = false,
  subtitle = 'Companion',
}: {
  compact?: boolean;
  subtitle?: string;
} = {}) {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [mode, setMode] = useState<AuthMode>('signin');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function switchMode(next: AuthMode) {
    setMode(next);
    setError(null);
    setMessage(null);
    setConfirmPassword('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    const normalizedEmail = email.trim();

    if (mode === 'forgot') {
      if (!normalizedEmail) {
        setError('Please enter your email address.');
        setLoading(false);
        return;
      }

      const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: window.location.origin,
      });

      if (resetError) {
        setError(resetError.message);
      } else {
        setMessage('Password reset email sent. Check your inbox for the recovery link.');
      }
      setLoading(false);
      return;
    }

    if (mode === 'signup') {
      if (!username.trim()) {
        setError('Username is required for sign up.');
        setLoading(false);
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        setLoading(false);
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        setLoading(false);
        return;
      }

      const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: { username: username.trim() },
        },
      });

      if (signUpError) {
        setError(signUpError.message);
      } else {
        if (signUpData.user) {
          await supabase.from('profiles').upsert({
            id: signUpData.user.id,
            username: username.trim(),
            email: normalizedEmail.toLowerCase(),
          });
        }
        setMessage('Account created! Check your email if confirmation is required, or sign in now.');
      }
    } else {
      const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (signInError) {
        setError(signInError.message);
      } else if (signInData.user) {
        const metaName = signInData.user.user_metadata?.username || normalizedEmail.split('@')[0];
        await supabase.from('profiles').upsert(
          {
            id: signInData.user.id,
            username: metaName,
            email: normalizedEmail.toLowerCase(),
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      }
    }

    setLoading(false);
  }

  return (
    <div
      className={
        compact
          ? 'p-4 flex flex-col gap-4 font-sans'
          : 'min-h-screen rev-canvas flex flex-col items-center justify-center p-4 font-sans'
      }
    >
      <div className={compact ? 'w-full' : 'w-full max-w-md animate-in fade-in zoom-in-95 duration-300'}>
        {/* Header */}
        <div className={compact ? 'text-center pt-1 mb-4' : 'text-center mb-10'}>
          <h1
            className={
              compact
                ? 'text-xl font-spectral uppercase tracking-[0.28em]'
                : 'text-4xl sm:text-5xl font-spectral uppercase mb-3 tracking-[0.35em]'
            }
            style={{ color: 'var(--rev-text-bright)' }}
          >
            Reverie
          </h1>
          <p
            className={
              compact
                ? 'text-[10px] font-bold uppercase tracking-[0.35em] mt-1'
                : 'text-xs font-bold uppercase tracking-[0.4em]'
            }
            style={{ color: 'var(--rev-text-faint)' }}
          >
            {subtitle}
          </p>
        </div>

        {/* Form Panel */}
        <div className="sheet-panel shadow-sm overflow-hidden">
          <div className={compact ? 'p-4 flex flex-col gap-3' : 'p-8 flex flex-col gap-5'}>
            <h2
              className={
                compact
                  ? 'text-base font-bold border-b rev-divider pb-2'
                  : 'text-xl font-bold border-b rev-divider pb-3 mb-2'
              }
              style={{ color: 'var(--rev-text)' }}
            >
              {mode === 'signup'
                ? 'Create an Account'
                : mode === 'forgot'
                ? 'Reset Password'
                : 'Sign In'}
            </h2>

            {error && (
              <div className="sheet-panel-red text-sm p-3" role="alert" style={{ color: 'var(--rev-accent-text)' }}>
                {error}
              </div>
            )}

            {message && (
              <div className="bg-green-950/40 border border-green-900 text-green-300 text-sm p-3 rounded-lg" role="status">
                {message}
              </div>
            )}

            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {mode === 'signup' && (
                <label className="flex flex-col text-sm font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                  Username
                  <input
                    type="text"
                    required
                    className="rev-input p-3 mt-1 font-normal shadow-inner"
                    placeholder="e.g. Alistair"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
              )}

              <label className="flex flex-col text-sm font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                Email
                <input
                  type="email"
                  required
                  className="rev-input p-3 mt-1 font-normal shadow-inner"
                  placeholder="soul@dunyor.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              {mode !== 'forgot' && (
                <label className="flex flex-col text-sm font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                  <div className="flex items-center justify-between">
                    <span>Password</span>
                    {mode === 'signin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-semibold hover:underline"
                        style={{ color: 'var(--rev-accent-text)' }}
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative mt-1">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      className="rev-input w-full p-3 pr-14 font-normal shadow-inner"
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <PasswordToggleButton
                      visible={showPassword}
                      onToggle={() => setShowPassword((prev) => !prev)}
                    />
                  </div>
                </label>
              )}

              {mode === 'signup' && (
                <label className="flex flex-col text-sm font-bold" style={{ color: 'var(--rev-text-muted)' }}>
                  Confirm Password
                  <div className="relative mt-1">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      className="rev-input w-full p-3 pr-14 font-normal shadow-inner"
                      placeholder="••••••••"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                  </div>
                </label>
              )}

              <button
                type="submit"
                disabled={loading}
                className="mt-4 rev-btn-primary font-bold py-3 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading
                  ? 'Processing...'
                  : mode === 'signup'
                  ? 'Sign Up'
                  : mode === 'forgot'
                  ? 'Send Reset Link'
                  : 'Sign In'}
              </button>
            </form>

            <div className="flex flex-col items-center gap-2 mt-4">
              {mode === 'forgot' ? (
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  className="text-sm font-bold transition-colors"
                  style={{ color: 'var(--rev-text-faint)' }}
                >
                  ← Back to Sign In
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode(mode === 'signup' ? 'signin' : 'signup')}
                  className="text-sm font-bold transition-colors"
                  style={{ color: 'var(--rev-text-faint)' }}
                >
                  {mode === 'signup'
                    ? 'Already have an account? Sign In'
                    : "Don't have an account? Sign Up"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}