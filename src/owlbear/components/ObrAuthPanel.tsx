import { useState } from 'react';
import { supabase } from '../../supabase';

export default function ObrAuthPanel() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (signInError) {
      setError(signInError.message);
    }
    setLoading(false);
  }

  return (
    <div className="p-4 flex flex-col gap-4">
      <div className="text-center pt-2">
        <h1 className="font-spectral uppercase tracking-[0.28em] text-xl text-stone-100">
          Reverie
        </h1>
        <p className="text-[10px] font-bold uppercase tracking-[0.35em] text-zinc-400 mt-1">
          Owlbear VTT Bridge
        </p>
      </div>

      <div className="sheet-panel p-4 flex flex-col gap-3">
        <p className="text-xs leading-relaxed text-zinc-300">
          Sign in with your Reverie Companion account to link tokens, display live vitals bars, and sync with your party.
        </p>

        {error && (
          <div className="sheet-panel-red text-xs p-2.5" role="alert" style={{ color: 'var(--rev-accent-text)' }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSignIn} className="flex flex-col gap-2.5">
          <label className="flex flex-col text-xs font-bold text-zinc-300 gap-1">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="soul@dunyor.com"
              className="rev-input px-2.5 py-2 text-xs font-normal"
            />
          </label>

          <label className="flex flex-col text-xs font-bold text-zinc-300 gap-1">
            Password
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="rev-input px-2.5 py-2 text-xs font-normal"
            />
          </label>

          <button
            type="submit"
            disabled={loading}
            className="rev-btn-primary py-2 text-xs font-bold mt-1 disabled:opacity-50"
          >
            {loading ? 'Signing In...' : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
