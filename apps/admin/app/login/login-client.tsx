'use client';

import { startAuthentication } from '@simplewebauthn/browser';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, TextField } from '@orvynd/ui';

import { adminApi, errorMessage } from '../api-client';

type Step = 'identity' | 'mfa';
type Factor = 'totp' | 'recovery';

interface LoginOptions {
  readonly ceremonyId: string;
  readonly options: Parameters<typeof startAuthentication>[0]['optionsJSON'];
}

export function LoginClient() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('identity');
  const [factor, setFactor] = useState<Factor>('totp');
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await adminApi<LoginOptions>('/auth/login/options', {
        method: 'POST',
        body: { username },
      });
      const response = await startAuthentication({
        optionsJSON: result.options,
      });
      await adminApi('/auth/login/verify', {
        method: 'POST',
        body: { ceremonyId: result.ceremonyId, response },
      });
      setStep('mfa');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function verifyFactor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await adminApi(factor === 'totp' ? '/auth/mfa/totp' : '/auth/mfa/recovery', {
        method: 'POST',
        body: { code },
      });
      router.replace('/');
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="orvynd-admin-auth-card">
      <div className="orvynd-admin-auth-card__heading">
        <p className="orvynd-admin-eyebrow">Private control plane</p>
        <h1>Sign in to Orvynd Admin</h1>
        <p>Use the registered owner passkey first, then the authenticator or a one-time recovery code.</p>
      </div>

      {error ? (
        <p className="orvynd-admin-alert" role="alert">
          {error}
        </p>
      ) : null}

      {step === 'identity' ? (
        <form
          className="orvynd-admin-form"
          method="post"
          onSubmit={(event) => {
            void begin(event);
          }}
        >
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Waiting for passkey…' : 'Continue with passkey'}
          </Button>
          <p className="orvynd-admin-auth-card__note">
            No public registration exists. Initial setup requires the one-time private setup token.
          </p>
        </form>
      ) : null}

      {step === 'mfa' ? (
        <form
          className="orvynd-admin-form"
          method="post"
          onSubmit={(event) => {
            void verifyFactor(event);
          }}
        >
          <fieldset className="orvynd-admin-fieldset">
            <legend>Second factor</legend>
            <label className="orvynd-admin-check">
              <input
                type="radio"
                name="factor"
                checked={factor === 'totp'}
                onChange={() => {
                  setFactor('totp');
                  setCode('');
                }}
              />
              <span>Authenticator code</span>
            </label>
            <label className="orvynd-admin-check">
              <input
                type="radio"
                name="factor"
                checked={factor === 'recovery'}
                onChange={() => {
                  setFactor('recovery');
                  setCode('');
                }}
              />
              <span>One-time recovery code</span>
            </label>
          </fieldset>
          <TextField
            label={factor === 'totp' ? 'Authenticator code' : 'Recovery code'}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputMode={factor === 'totp' ? 'numeric' : 'text'}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            minLength={factor === 'totp' ? 6 : 16}
            maxLength={factor === 'totp' ? 6 : 64}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Verifying…' : 'Complete sign in'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setStep('identity');
              setFactor('totp');
              setCode('');
              setError('');
            }}
          >
            Use a different account
          </Button>
        </form>
      ) : null}
    </div>
  );
}
