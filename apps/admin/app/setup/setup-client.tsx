'use client';

import { useRouter } from 'next/navigation';
import { startRegistration } from '@simplewebauthn/browser';
import { useState, type FormEvent } from 'react';
import { Button, TextField } from '@orvynd/ui';

import { adminApi, errorMessage } from '../api-client';

type Step = 'identity' | 'totp' | 'recovery' | 'passkey';

interface TotpOptions {
  readonly manualKey: string;
  readonly otpauthUri: string;
}

interface SetupStartResponse {
  readonly setupId: string;
}

interface RecoveryResponse {
  readonly recoveryCodes: readonly string[];
}

export function SetupClient() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('identity');
  const [setupId, setSetupId] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [totp, setTotp] = useState<TotpOptions | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await adminApi<SetupStartResponse>('/auth/setup/start', {
        method: 'POST',
        body: { setupToken, username, displayName },
      });
      const options = await adminApi<TotpOptions>('/auth/setup/totp/options', {
        method: 'POST',
        body: { setupId: result.setupId },
      });
      setSetupId(result.setupId);
      setTotp(options);
      setStep('totp');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function verifyTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await adminApi<RecoveryResponse>('/auth/setup/totp/verify', {
        method: 'POST',
        body: { setupId, code },
      });
      setRecoveryCodes(result.recoveryCodes);
      setCode('');
      setStep('recovery');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function enrollPasskey() {
    setBusy(true);
    setError('');
    try {
      const optionsJSON = await adminApi<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        '/auth/setup/passkey/options',
        { method: 'POST', body: { setupId } },
      );
      const response = await startRegistration({ optionsJSON });
      await adminApi('/auth/setup/passkey/verify', {
        method: 'POST',
        body: { setupId, response },
      });
      router.replace('/');
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  function downloadRecoveryCodes() {
    const blob = new Blob(
      [`Orvynd Admin recovery codes\nGenerated: ${new Date().toISOString()}\n\n${recoveryCodes.join('\n')}\n`],
      { type: 'text/plain;charset=utf-8' },
    );
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'orvynd-admin-recovery-codes.txt';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="orvynd-admin-auth-card">
      <div className="orvynd-admin-auth-card__heading">
        <p className="orvynd-admin-eyebrow">Private administrator enrollment</p>
        <h1>Create the private administrator</h1>
        <p>Use the initial owner setup token or a one-time administrator invitation with the exact invited identity.</p>
      </div>

      <ol className="orvynd-admin-steps" aria-label="Enrollment progress">
        <li aria-current={step === 'identity' ? 'step' : undefined}>Identity</li>
        <li aria-current={step === 'totp' ? 'step' : undefined}>Authenticator</li>
        <li aria-current={step === 'recovery' ? 'step' : undefined}>Recovery</li>
        <li aria-current={step === 'passkey' ? 'step' : undefined}>Passkey</li>
      </ol>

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
            label="Setup token"
            type="password"
            value={setupToken}
            onChange={(event) => setSetupToken(event.target.value)}
            autoComplete="off"
            required
            hint="Use the initial api-admin setup secret or the one-time invitation issued by an Owner."
          />
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            pattern="[a-z0-9][a-z0-9._\\-]{2,31}"
            minLength={3}
            maxLength={32}
            required
            hint="3–32 lowercase letters, numbers, dots, underscores, or hyphens."
          />
          <TextField
            label="Display name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            autoComplete="name"
            maxLength={80}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Starting enrollment…' : 'Continue'}
          </Button>
        </form>
      ) : null}

      {step === 'totp' && totp ? (
        <form
          className="orvynd-admin-form"
          method="post"
          onSubmit={(event) => {
            void verifyTotp(event);
          }}
        >
          <div className="orvynd-admin-secret">
            <p>Add this key to an authenticator application, then enter its current six-digit code.</p>
            <code>{totp.manualKey}</code>
            <a href={totp.otpauthUri}>Open in an authenticator application</a>
          </div>
          <TextField
            label="Authenticator code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            minLength={6}
            maxLength={6}
            required
          />
          <Button type="submit" disabled={busy}>
            {busy ? 'Verifying…' : 'Verify authenticator'}
          </Button>
        </form>
      ) : null}

      {step === 'recovery' ? (
        <div className="orvynd-admin-form">
          <div className="orvynd-admin-recovery">
            <h2>Store these recovery codes now</h2>
            <p>
              Each code works once. They are the only recovery path if the passkey and authenticator are unavailable.
            </p>
            <ol>
              {recoveryCodes.map((recovery) => (
                <li key={recovery}>
                  <code>{recovery}</code>
                </li>
              ))}
            </ol>
            <Button type="button" variant="secondary" onClick={downloadRecoveryCodes}>
              Download recovery codes
            </Button>
          </div>
          <label className="orvynd-admin-check">
            <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} />
            <span>I stored all ten recovery codes in a private offline location.</span>
          </label>
          <Button type="button" disabled={!saved || busy} onClick={() => setStep('passkey')}>
            Continue to passkey
          </Button>
        </div>
      ) : null}

      {step === 'passkey' ? (
        <div className="orvynd-admin-form">
          <div className="orvynd-admin-note">
            <h2>Register the administrator passkey</h2>
            <p>
              The browser will ask for a platform passkey or security key. Private keys never leave the authenticator.
            </p>
          </div>
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              void enrollPasskey();
            }}
          >
            {busy ? 'Waiting for authenticator…' : 'Create passkey and finish'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
