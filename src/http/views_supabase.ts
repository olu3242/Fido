import { formToken } from '../core/secrets.ts';
import { html, type Html } from './html.ts';

const PERSONAS = ['owner', 'manager', 'lawyer', 'paralegal', 'intake', 'finance', 'client', 'platform'];
/** An entry preference is never a grant of access or permission to impersonate someone. */
export function safePersona(value?: string | null): string | undefined { return value && PERSONAS.includes(value) ? value : undefined; }
const intent = (persona?: string) => safePersona(persona) ? html`<input type="hidden" name="persona" value="${persona}">` : '';
const intentQuery = (persona?: string) => safePersona(persona) ? '?persona=' + encodeURIComponent(persona!) : '';
const shell = (title: string, body: Html) => html`<section class="signin pub"><div class="hero">
  <a class="brand" href="/"><img src="/assets/fido-mark.png" alt="" width="44" height="44">Fido</a>
  <h1>${title}</h1>${body}</div></section>`;

/** A complete form for insertion into Fido's existing sign-in page. */
export function supabaseSignInFields(o: { persona?: string } = {}): Html {
  return html`<form method="post" action="/app/auth/supabase/sign-in" class="stack">
    <input type="hidden" name="ft" value="${formToken()}">${intent(o.persona)}
    <label>Email <input name="email" type="email" required maxlength="254" autocomplete="username" placeholder="you@firm.example"></label>
    <label>Password <input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
    <button class="btn">Sign in to your account</button></form>
    <p><a href="/app/auth/supabase/sign-up${intentQuery(o.persona)}">First time here? Set up your invited account</a></p>
    <p class="note">Use your verified email. Staff accounts continue through multi-factor authentication.</p>`;
}

export function supabaseSignInPage(o: { persona?: string; error?: string } = {}): Html {
  return shell('Sign in to Fido', html`${o.error ? html`<p class="err" role="alert">${o.error}</p>` : ''}
    ${supabaseSignInFields(o)}<p><a href="/app/sign-in${intentQuery(o.persona)}">Back to sign in</a></p>`);
}

export function supabaseSignUpPage(o: { persona?: string; error?: string } = {}): Html {
  return shell('Set up your Fido account', html`<p>Use the email address approved for your Fido invitation. Confirm your email before entering your workspace.</p>
    ${o.error ? html`<p class="err" role="alert">${o.error}</p>` : ''}
    <form method="post" action="/app/auth/supabase/sign-up" class="stack">
      <input type="hidden" name="ft" value="${formToken()}">${intent(o.persona)}
      <label>Email <input name="email" type="email" required maxlength="254" autocomplete="username" placeholder="you@firm.example"></label>
      <label>Create a password <input name="password" type="password" required minlength="8" maxlength="1024" autocomplete="new-password"></label>
      <p class="note">Use at least 8 characters. Your account provider may require a stronger password.</p>
      <button class="btn">Create account and confirm email</button></form>
    <p>Already confirmed your account? <a href="/app/sign-in${intentQuery(o.persona)}">Sign in</a></p>`);
}

export function supabaseConfirmationPage(persona?: string): Html {
  return shell('Check your email', html`<p>If this email has an approved Fido invitation and can create an account, a confirmation link is on its way.</p>
    <p>Open the link in this browser. If you already have an account, sign in with your existing password.</p>
    <p><a class="btn" href="/app/sign-in${intentQuery(persona)}">Return to sign in</a></p>`);
}

export function supabaseCallbackError(message: string): Html {
  return shell('Confirmation not completed', html`<p class="err" role="alert">${message}</p><p><a href="/app/sign-in">Return to sign in</a></p>`);
}
