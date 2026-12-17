// Pure transactional renderers. They do not deliver mail, mint tokens, approve a
// lead or establish calendar evidence. Origins come from server configuration.
import { isIP } from 'node:net';
import { esc } from '../http/html.ts';

export type EmailBrand = {
  publicOrigin?: string; adminOrigin?: string; privacyUrl?: string; legalUrl?: string;
  contactEmail?: string; replyTo?: string; simulated: boolean;
};
export type RenderedEmail = { subject: string; text: string; html: string; preheader: string };
export const EMAIL_COLORS = Object.freeze({ navy: '#13233F', indigo: '#3447AA', amber: '#E9AD49', paper: '#F8F6F1', muted: '#4A5670', border: '#D9D5C8' });
const C = EMAIL_COLORS, sans = "Inter, Arial, Helvetica, sans-serif", serif = "'DM Serif Text', Georgia, 'Times New Roman', serif";
const fail = () => new Error('Email rendering requires safe, configured links and valid message details.');
const clean = (value: string, max = 4000) => {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw fail();
  return value.replace(/\r\n?/g, '\n').trim();
};
const loopback = (host: string) => ['localhost', '127.0.0.1', '[::1]'].includes(host);
function parsedUrl(value: string, simulated: boolean): URL {
  if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u0020\u007f\\]/.test(value)) throw fail();
  let u: URL;
  try { u = new URL(value); } catch { throw fail(); }
  if (u.username || u.password || u.hostname.endsWith('.') || (u.protocol !== 'https:' && !(simulated && u.protocol === 'http:' && loopback(u.hostname)))) throw fail();
  return u;
}
function origin(value: string | undefined, simulated: boolean, customer: boolean): string | undefined {
  if (value === undefined) return undefined;
  const u = parsedUrl(value, simulated);
  if (u.pathname !== '/' || u.search || u.hash) throw fail();
  if (customer && (u.hostname === 'vercel.app' || u.hostname.endsWith('.vercel.app'))) throw fail();
  if (customer && !loopback(u.hostname) && (isIP(u.hostname.replace(/^\[|\]$/g, '')) || /\.(?:localhost|local|internal)$/.test(u.hostname))) throw fail();
  if (customer && loopback(u.hostname) && !simulated) throw fail();
  return u.origin;
}
function configuredEmail(value?: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 254 || !/^[^\s@<>"'\u0000-\u001f]+@[^\s@<>"'\u0000-\u001f]+\.[^\s@<>"'\u0000-\u001f]+$/.test(value)) throw fail();
  return value;
}
function scopedUrl(value: string | undefined, expected: string | undefined, simulated: boolean, kind: 'verify' | 'unsubscribe' | 'review' | 'footer'): string | undefined {
  if (value === undefined) return undefined;
  const u = parsedUrl(value, simulated);
  if (u.hash) throw fail();
  // No trusted customer origin means no links, even in a review fixture. A caller's
  // preview URL is never substituted or printed as a disabled-link explanation.
  if (!expected) return undefined;
  if (u.origin !== expected) throw fail();
  if (kind === 'verify' || kind === 'unsubscribe') {
    if (u.pathname !== '/early-access/' + (kind === 'verify' ? 'verify' : 'unsubscribe') ||
      [...u.searchParams.keys()].length !== 1 || u.searchParams.getAll('token').length !== 1 ||
      !/^[A-Za-z0-9_-]{20,60}$/.test(u.searchParams.get('token') ?? '')) throw fail();
  } else if (kind === 'review') {
    if (!/^\/app\/platform\/waitlist\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(u.pathname) || u.search) throw fail();
  } else if (u.search) throw fail();
  return u.toString();
}
type CheckedBrand = EmailBrand & { publicOrigin?: string; adminOrigin?: string };
function brandConfig(brand: EmailBrand): CheckedBrand {
  if (!brand || typeof brand.simulated !== 'boolean') throw fail();
  const publicOrigin = origin(brand.publicOrigin, brand.simulated, true), adminOrigin = origin(brand.adminOrigin, brand.simulated, false);
  if (!brand.simulated && !publicOrigin) throw fail();
  return { ...brand, publicOrigin, adminOrigin,
    privacyUrl: scopedUrl(brand.privacyUrl, publicOrigin, brand.simulated, 'footer'),
    legalUrl: scopedUrl(brand.legalUrl, publicOrigin, brand.simulated, 'footer'),
    contactEmail: configuredEmail(brand.contactEmail), replyTo: configuredEmail(brand.replyTo) };
}

const paragraph = (value: string) => `<p style="margin:0 0 18px;font:400 16px/1.65 ${sans};color:${C.navy};overflow-wrap:anywhere;word-break:break-word">${esc(value).replace(/\n/g, '<br>')}</p>`;
const details = (rows: [string, string][]) => `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;margin:8px 0 24px">${rows.map(([label, value]) => `<tr><th scope="row" align="left" valign="top" width="34%" style="width:34%;padding:12px 10px 12px 0;border-bottom:1px solid ${C.border};color:${C.muted};font:600 14px/1.55 ${sans}">${esc(label)}</th><td valign="top" style="padding:12px 0;border-bottom:1px solid ${C.border};color:${C.navy};font:400 14px/1.55 ${sans};overflow-wrap:anywhere;word-break:break-word">${esc(value).replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>`;
type Action = { label: string; url?: string; disabledReason?: string };
function actionHtml(action?: Action): string {
  if (!action) return '';
  if (!action.url) return `<p style="margin:20px 0 12px"><span aria-disabled="true" style="display:inline-block;padding:14px 20px;border:1px solid ${C.border};border-radius:10px;background:${C.paper};color:${C.muted};font:600 15px/1.4 ${sans}">${esc(action.label)} · unavailable</span></p>${paragraph(action.disabledReason ?? 'This review fixture has no configured destination.')}`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 18px;max-width:100%"><tr><td bgcolor="${C.amber}" style="background:${C.amber};border-radius:10px"><a href="${esc(action.url)}" style="display:inline-block;padding:14px 22px;border-radius:10px;background:${C.amber};color:${C.navy};font:600 16px/1.4 ${sans};text-decoration:none">${esc(action.label)}</a></td></tr></table><p style="margin:0 0 22px;color:${C.muted};font:400 12px/1.6 ${sans};overflow-wrap:anywhere;word-break:break-all">If the button does not work, copy this link:<br><a href="${esc(action.url)}" style="color:${C.indigo};text-decoration:underline;overflow-wrap:anywhere;word-break:break-all">${esc(action.url)}</a></p>`;
}
function render(brand: CheckedBrand, o: { subject: string; preheader: string; heading: string; body: string; text: string; action?: Action; unsubscribeUrl?: string }): RenderedEmail {
  const simulated = brand.simulated ? 'SIMULATED DELIVERY · Review fixture only. No email delivery or appointment is confirmed.' : '';
  const preheader = (brand.simulated ? 'SIMULATED DELIVERY · ' : '') + o.preheader;
  const links = [brand.privacyUrl ? { label: 'Privacy', url: brand.privacyUrl } : undefined, brand.legalUrl ? { label: 'Legal', url: brand.legalUrl } : undefined].filter((v): v is { label: string; url: string } => !!v);
  const home = brand.publicOrigin ? brand.publicOrigin + '/' : undefined;
  const mark = home ? `<img src="${esc(brand.publicOrigin + '/assets/fido-mark.png')}" width="30" height="30" alt="" style="display:block;width:30px;height:30px;border:0">` : '';
  const brandText = `<span style="font:600 26px/1.2 ${sans};color:${C.paper}">Fido</span>`;
  const header = `<table role="presentation" cellpadding="0" cellspacing="0"><tr>${mark ? `<td style="padding:0 10px 0 0">${home ? `<a href="${esc(home)}" aria-label="Fido home" style="text-decoration:none">${mark}</a>` : mark}</td>` : ''}<td>${home ? `<a href="${esc(home)}" style="text-decoration:none">${brandText}</a>` : brandText}</td></tr></table>`;
  const unsubscribe = o.unsubscribeUrl ? `<p style="margin:14px 0 0"><a href="${esc(o.unsubscribeUrl)}" style="color:${C.indigo};text-decoration:underline">Withdraw consent and stop contact</a></p>` : '';
  const footerText = ['Fido · Pilot stage', ...links.map(v => `${v.label}: ${v.url}`), ...(brand.contactEmail ? [`Contact: ${brand.contactEmail}`] : []), ...(o.unsubscribeUrl ? [`Withdraw contact consent: ${o.unsubscribeUrl}`] : [])].join('\n');
  const actionText = o.action ? o.action.url ? `${o.action.label}:\n${o.action.url}` : `${o.action.label} unavailable. ${o.action.disabledReason ?? 'No trusted destination is configured for this review fixture.'}` : '';
  const text = [simulated, o.heading, o.text, actionText, footerText].filter(Boolean).join('\n\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(o.subject)}</title><style>@media(max-width:620px){.fido-email-pad{padding:24px 20px!important}.fido-email-title{font-size:30px!important}}a:focus-visible{outline:3px solid ${C.amber};outline-offset:3px}</style></head><body style="margin:0;padding:0;background:${C.paper};color:${C.navy};font-family:${sans}"><div aria-hidden="true" style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${C.paper}">${esc(preheader)}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.paper}" style="width:100%;background:${C.paper};border-collapse:collapse"><tr><td align="center" style="padding:24px 12px"><!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0" style="width:600px"><tr><td width="600"><![endif]--><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF;border:1px solid ${C.border};border-radius:16px;border-spacing:0;overflow:hidden"><tr><td class="fido-email-pad" bgcolor="${C.navy}" style="padding:26px 32px;background:${C.navy};border-radius:15px 15px 0 0">${header}</td></tr><tr><td height="4" bgcolor="${C.amber}" style="height:4px;background:${C.amber};font-size:0;line-height:0">&nbsp;</td></tr>${simulated ? `<tr><td style="padding:14px 24px;border-bottom:1px solid ${C.border};background:${C.paper};color:${C.navy};font:600 12px/1.6 ${sans}">${esc(simulated)}</td></tr>` : ''}<tr><td class="fido-email-pad" style="padding:32px"><h1 class="fido-email-title" style="margin:0 0 20px;color:${C.navy};font:400 34px/1.2 ${serif};overflow-wrap:anywhere;word-break:break-word">${esc(o.heading)}</h1>${o.body}${actionHtml(o.action)}</td></tr><tr><td class="fido-email-pad" style="padding:24px 32px;background:${C.paper};border-top:1px solid ${C.border};border-radius:0 0 15px 15px;color:${C.muted};font:400 12px/1.7 ${sans}"><strong style="color:${C.navy};font-weight:600">Fido</strong> · Pilot stage${links.length ? `<p style="margin:10px 0 0">${links.map(v => `<a href="${esc(v.url)}" style="color:${C.indigo};text-decoration:underline">${v.label}</a>`).join(' · ')}</p>` : ''}${brand.contactEmail ? `<p style="margin:10px 0 0">Contact: <a href="mailto:${esc(brand.contactEmail)}" style="color:${C.indigo};text-decoration:underline">${esc(brand.contactEmail)}</a></p>` : ''}${unsubscribe}</td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
  return { subject: o.subject, preheader, text, html };
}

export type VerificationEmailInput = { name?: string; verifyUrl?: string; unsubscribeUrl?: string };
function verification(brand: EmailBrand, input: VerificationEmailInput, demo: boolean): RenderedEmail {
  const b = brandConfig(brand), name = input.name ? clean(input.name, 120) : '';
  const verifyUrl = scopedUrl(input.verifyUrl, b.publicOrigin, b.simulated, 'verify');
  const unsubscribeUrl = scopedUrl(input.unsubscribeUrl, b.publicOrigin, b.simulated, 'unsubscribe');
  if (!b.simulated && !verifyUrl) throw fail();
  const greeting = name ? `Hello ${name},` : 'Hello,';
  const description = demo ? 'We received your Fido demo request. Confirm your email so the team can review it.' : 'Confirm your email to join the Fido early-access list.';
  const expiry = 'This verification link expires in 24 hours and works once.';
  const status = demo ? 'The Fido team reviews demo requests. No meeting is scheduled yet.' : 'Your request remains subject to team review. Confirming your email does not activate a workspace.';
  const unexpected = 'If you did not request this, ignore this message. No action is required.';
  return render(b, { subject: demo ? 'Confirm your Fido demo request' : 'Confirm your Fido early-access request',
    preheader: 'Verify your email within 24 hours. ' + (demo ? 'Your demo is not booked yet.' : 'Your request is awaiting review.'),
    heading: demo ? 'Confirm your demo request' : 'Confirm your early-access request',
    body: [greeting, description, expiry, status, unexpected].map(paragraph).join(''),
    text: [greeting, description, expiry, status, unexpected].join('\n\n'), unsubscribeUrl,
    action: { label: 'Verify email address', url: verifyUrl, disabledReason: 'SIMULATED REVIEW FIXTURE: the verification button is disabled until a trusted public origin and secure verification link are configured.' } });
}
export const demoVerificationEmail = (brand: EmailBrand, input: VerificationEmailInput) => verification(brand, input, true);
export const earlyAccessVerificationEmail = (brand: EmailBrand, input: VerificationEmailInput) => verification(brand, input, false);

export type DemoReviewEmailInput = { contactName: string; contactEmail: string; firmSize: string; persona: string; bottleneck: string; status: string; reviewUrl?: string; nextAction?: string };
export function demoReviewEmail(brand: EmailBrand, input: DemoReviewEmailInput): RenderedEmail {
  const b = brandConfig(brand), reviewUrl = scopedUrl(input.reviewUrl, b.adminOrigin, b.simulated, 'review');
  if (!b.simulated && !reviewUrl) throw fail();
  const fields: [string, string][] = [['Contact name', clean(input.contactName, 120) || 'Not provided'], ['Contact email', clean(input.contactEmail, 254)],
    ['Firm size', clean(input.firmSize, 100)], ['Selected persona', clean(input.persona, 120)], ['Primary bottleneck', clean(input.bottleneck, 500)], ['Request status', clean(input.status, 100)]];
  const nextAction = clean(input.nextAction ?? 'Sign in as an authorized Platform Admin, check email verification and consent, then qualify the request before coordinating a time.', 1000);
  const notice = 'A new Fido demo request needs staff review. The review page requires Platform Admin access. No meeting has been scheduled.';
  return render(b, { subject: 'New Fido demo request — review required', preheader: 'An authorized Platform Admin needs to review a new demo request.', heading: 'A demo request needs review',
    body: paragraph(notice) + details(fields) + paragraph('Next action: ' + nextAction), text: [notice, ...fields.map(([k, v]) => `${k}: ${v}`), 'Next action: ' + nextAction].join('\n\n'),
    action: { label: 'Review demo request', url: reviewUrl, disabledReason: 'SIMULATED REVIEW FIXTURE: configure the trusted admin origin and protected review link to enable this button.' } });
}

export type ProposedDemoEmailInput = { startsAt: string | Date; timeZone: string; durationMin: number; channel: string; coordinationDetails?: string };
function appointment(input: Pick<ProposedDemoEmailInput, 'startsAt' | 'timeZone' | 'durationMin' | 'channel'>): [string, string][] {
  const when = input.startsAt instanceof Date ? new Date(input.startsAt.getTime()) : new Date(input.startsAt);
  if (!Number.isFinite(when.getTime()) || !Number.isInteger(input.durationMin) || input.durationMin < 15 || input.durationMin > 120) throw fail();
  const timeZone = clean(input.timeZone, 100), channel = clean(input.channel, 100);
  if (!timeZone || !channel) throw fail();
  try {
    return [['Date', new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'full' }).format(when)],
      ['Time', new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(when)],
      ['Timezone', timeZone], ['Duration', `${input.durationMin} minutes`], ['Format', channel]];
  } catch { throw fail(); }
}
export function proposedDemoEmail(brand: EmailBrand, input: ProposedDemoEmailInput): RenderedEmail {
  const b = brandConfig(brand), fields = appointment(input);
  const introduction = 'The Fido team proposes the following time for your demonstration.';
  const status = 'No calendar booking is confirmed.';
  const coordination = clean(input.coordinationDetails ?? 'Reply to coordinate the time and joining details with the team.', 2000);
  const privacy = 'Please do not send client or matter information before or during the demonstration.';
  return render(b, { subject: 'Proposed time for your Fido demonstration', preheader: status + ' Review the proposed time and coordinate with the team.', heading: 'A proposed time for your demo',
    body: paragraph(introduction) + details(fields) + paragraph(status) + paragraph(coordination) + paragraph(privacy),
    text: [introduction, ...fields.map(([k, v]) => `${k}: ${v}`), status, coordination, privacy].join('\n\n') });
}

/** Shape for synthetic template previews, not an authorization or delivery capability. */
export type VerifiedSchedulingEvent = ProposedDemoEmailInput & { verified: true; status: 'confirmed'; source: 'provider_webhook' | 'provider_api'; provider: string; eventId: string; verifiedAt: string; joiningDetails?: string; reschedulingInstructions?: string };
export function confirmedDemoEmail(brand: EmailBrand, input: { event: VerifiedSchedulingEvent }): RenderedEmail {
  // No certified calendar adapter exists. A caller-supplied boolean or provider name
  // cannot establish live confirmation, so the renderer remains mock-only.
  if (!brand.simulated) throw new Error('Live appointment confirmation is unavailable until independent scheduling-provider evidence is implemented.');
  const b = brandConfig(brand), event = input.event;
  if (!event || event.verified !== true || event.status !== 'confirmed' || !['provider_webhook', 'provider_api'].includes(event.source) ||
    !clean(event.provider, 100) || !clean(event.eventId, 200) || !Number.isFinite(Date.parse(event.verifiedAt))) throw fail();
  const fields = appointment(event), joining = event.joiningDetails ? clean(event.joiningDetails, 2000) : 'Joining details are not included in this simulated example.';
  const rescheduling = event.reschedulingInstructions ? clean(event.reschedulingInstructions, 2000) : 'Coordinate any change with the team before the appointment.';
  const notice = 'SIMULATED CONFIRMATION EXAMPLE: this rendering does not establish a real appointment or send a calendar invitation.';
  return render(b, { subject: 'Your Fido demonstration appointment', preheader: 'Simulated example of an independently confirmed appointment.', heading: 'Your confirmed demo · simulated example',
    body: paragraph(notice) + details(fields) + paragraph('Joining details: ' + joining) + paragraph('Rescheduling: ' + rescheduling),
    text: [notice, ...fields.map(([k, v]) => `${k}: ${v}`), 'Joining details: ' + joining, 'Rescheduling: ' + rescheduling].join('\n\n') });
}
