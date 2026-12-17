import { formToken } from '../core/secrets.ts';
import { html, type Html } from './html.ts';

const PERSONAS = ['owner', 'manager', 'lawyer', 'paralegal', 'intake', 'finance', 'client', 'platform'];
/** An entry preference is never a grant of access or permission to impersonate someone. */
export function safePersona(value?: string | null): string | undefined { return value && PERSONAS.includes(value) ? value : undefined; }
const intent = (persona?: string) => safePersona(persona) ? html`<input type="hidden" name="persona" value="${persona}">` : '';
export const continuationField = (value?: string) => value && /^[A-Za-z0-9_-]{24}$/.test(value) ? html`<input type="hidden" name="continue" value="${value}">` : '';
export function authQuery(persona?: string, continuation?: string): string {
  const q = new URLSearchParams();
  if (safePersona(persona)) q.set('persona', persona!);
  if (continuation && /^[A-Za-z0-9_-]{24}$/.test(continuation)) q.set('continue', continuation);
  return q.size ? '?' + q.toString() : '';
}
export const cancelSignIn = (continuation?: string) => continuation ? html`<form method="post" action="/app/auth/cancel"><input type="hidden" name="ft" value="${formToken()}">${continuationField(continuation)}<button class="btn ghost">Cancel sign-in</button></form>` : '';
const shell = (title: string, body: Html) => html`<section class="signin pub"><div class="hero">
  <a class="brand" href="/"><img src="/assets/fido-mark.png" alt="" width="44" height="44">Fido</a>
  <h1>${title}</h1>${body}</div></section>`;

/** A complete form for insertion into Fido's existing sign-in page. */
export function supabaseSignInFields(o: { persona?: string; continuation?: string } = {}): Html {
  return html`<form method="post" action="/app/auth/supabase/sign-in" class="stack">
    <input type="hidden" name="ft" value="${formToken()}">${intent(o.persona)}${continuationField(o.continuation)}
    <label>Email <input name="email" type="email" required maxlength="254" autocomplete="username" placeholder="you@firm.example"></label>
    <label>Password <input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
    <button class="btn">Sign in to your account</button></form>
    <p><a href="/app/auth/supabase/sign-up${authQuery(o.persona, o.continuation)}">First time here? Set up your invited account</a></p>
    <p class="note">Use your verified email. Staff accounts continue through multi-factor authentication.</p>
    ${o.continuation ? html`<p role="status">Continue to Fido: after verification, we will check access to the page you requested.</p>` : ''}${cancelSignIn(o.continuation)}`;
}

export function supabaseSignInPage(o: { persona?: string; continuation?: string; error?: string } = {}): Html {
  return shell('Sign in to Fido', html`${o.error ? html`<p class="err" role="alert" tabindex="-1" autofocus>${o.error}</p>` : ''}
    ${supabaseSignInFields(o)}<p><a href="/app/sign-in${authQuery(o.persona, o.continuation)}">Back to sign in</a></p>`);
}

export function supabaseSignUpPage(o: { persona?: string; continuation?: string; error?: string } = {}): Html {
  return shell('Set up your Fido account', html`<p>Use the email address approved for your Fido invitation. Confirm your email before entering your workspace.</p>
    ${o.error ? html`<p class="err" role="alert" tabindex="-1" autofocus>${o.error}</p>` : ''}
    <form method="post" action="/app/auth/supabase/sign-up" class="stack">
      <input type="hidden" name="ft" value="${formToken()}">${intent(o.persona)}${continuationField(o.continuation)}
      <label>Email <input name="email" type="email" required maxlength="254" autocomplete="username" placeholder="you@firm.example"></label>
      <label>Create a password <input name="password" type="password" required minlength="8" maxlength="1024" autocomplete="new-password"></label>
      <p class="note">Use at least 8 characters. Your account provider may require a stronger password.</p>
      <button class="btn">Create account and confirm email</button></form>
    <p>Already confirmed your account? <a href="/app/sign-in${authQuery(o.persona, o.continuation)}">Sign in</a></p>${cancelSignIn(o.continuation)}`);
}

export function supabaseConfirmationPage(persona?: string, continuation?: string): Html {
  return shell('Check your email', html`<p>If this email has an approved Fido invitation and can create an account, a confirmation link is on its way.</p>
    <p>Open the link in this browser. If you already have an account, sign in with your existing password.</p>
    <p><a class="btn" href="/app/sign-in${authQuery(persona, continuation)}">Return to sign in</a></p>${cancelSignIn(continuation)}`);
}

export function supabaseCallbackError(message: string, continuation?: string): Html {
  return shell('Confirmation not completed', html`<p class="err" role="alert" tabindex="-1" autofocus>${message}</p><p><a href="/app/sign-in${authQuery(undefined, continuation)}">Return to sign in</a></p>`);
}
