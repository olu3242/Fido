// Trust workspace (B03): accounts, client ledgers, proposals, approvals, posting, periods,
// controlled reopening, reconciliations, export. Synthetic funds only; the server re-checks everything.
import { html, raw, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';

const usd = (c: number) => (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'inl') => html`<form method="post" action="${action}" class="${cls}">${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const KIND: Record<string, string> = { deposit: 'Deposit', disbursement: 'Disbursement (expense)', earned_fee_transfer: 'Earned fee transfer', refund: 'Refund to client', reversal: 'Reversal' };

export function trustView(s: any, me: { id: string; roles: string[] }, csrf: string, msg?: string | null, err?: string | null): Html {
  const status = html`${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}`;
  const head = html`<header class="ph"><h1>Trust accounting</h1><p class="hint">Native ledger on <b>synthetic funds only</b>. Live client funds stay disabled until independent legal, accounting, operational and provider certification. Not legal or accounting advice.</p></header>${status}`;
  if (!s.policy) {
    return html`${head}<section class="card"><h2>Not configured</h2><p>Trust accounting is off for this firm.</p>
      ${me.roles.includes('owner') ? f('/app/trust/configure', csrf, html`<label>Jurisdiction label <input name="jurisdiction" required maxlength="120" placeholder="US-IL (sample policy)"></label>
        <label>Account name <input name="name" required maxlength="120" value="Sample IOLTA (synthetic)"></label>
        <label>Masked bank reference <input name="ref" required maxlength="40" value="SAMPLE-****-0001"></label>`, 'Configure with a native synthetic account', 'stack') : html`<p class="hint">A firm owner configures trust accounting.</p>`}</section>`;
  }
  const acct = (id: string) => s.accounts.find((a: any) => a.id === id)?.name ?? '';
  const accounts = html`<section class="card"><h2>Bank accounts</h2><table class="tbl"><thead><tr><th>Account</th><th>Authority</th><th>Funds</th><th></th></tr></thead><tbody>
    ${s.accounts.map((a: any) => html`<tr><td>${a.name}<br><span class="hint">${a.institution_ref} · ${a.currency}</span></td>
      <td>${a.authority === 'native' ? 'Fido native ledger' : 'External system (snapshots only)'}</td><td>${a.funds_mode}</td>
      <td>${a.authority === 'native' ? html`<a href="/app/trust/export.csv?account=${a.id}" download>Export CSV</a>` : ''}</td></tr>`)}</tbody></table></section>`;
  const ledgers = s.ledgers.map((l: any) => html`<section class="card"><h2>Client ledgers · ${acct(l.account)}</h2>
    <table class="tbl"><thead><tr><th>Matter</th><th class="num">Balance</th></tr></thead><tbody>
      ${l.clients.length ? l.clients.map((c: any) => html`<tr><td><a href="/app/matters/${c.matterId}">${c.number}</a></td><td class="num">${usd(c.balanceCents)}</td></tr>`) : html`<tr><td colspan="2">No client ledgers yet.</td></tr>`}
    </tbody><tfoot><tr><th>Sum of client ledgers</th><td class="num">${usd(l.clientSumCents)}</td></tr><tr><th>Control (bank) ledger</th><td class="num">${usd(l.controlCents)}</td></tr></tfoot></table>
    ${l.controlCents !== l.clientSumCents ? html`<p class="err" role="alert">Control ledger and client ledgers disagree.</p>` : html`<p class="hint">Control ledger equals the sum of client ledgers.</p>`}
    ${l.hiddenClientLedgers ? html`<p class="hint">${l.hiddenClientLedgers} client ledger(s) on matters you cannot open are included in the totals only.</p>` : ''}</section>`);
  const native = s.accounts.filter((a: any) => a.authority === 'native');
  const proposeForm = native.length ? html`<section class="card"><h2>Propose a transaction</h2>${f('/app/trust/propose', csrf, html`
    <label>Account <select name="account">${native.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
    <label>Kind <select name="kind">${['deposit', 'disbursement', 'earned_fee_transfer', 'refund'].map(x => html`<option value="${x}">${KIND[x]}</option>`)}</select></label>
    <label>Matter <select name="matter" required>${s.matters.map((m: any) => html`<option value="${m.id}">${m.number} · ${m.title}</option>`)}</select></label>
    <label>Amount (USD) <input name="amount" required inputmode="decimal" pattern="[0-9,]+(\\.[0-9]{2})?" placeholder="1,000.00"></label>
    <label>Effective date <input name="effective_on" type="date" required></label>
    <label>Memo <input name="memo" required maxlength="200"></label>
    <label>Payee (outflows) <input name="payee" maxlength="120"></label>
    <label>Invoice (earned fees) <select name="invoice"><option value="">None</option>${s.invoices.map((i: any) => html`<option value="${i.id}">${i.number} · ${i.matter}</option>`)}</select></label>
    <label>Reference <input name="reference" maxlength="80"></label>`, 'Propose', 'stack')}</section>` : '';
  const proposals = html`<section class="card"><h2>Awaiting approval or posting</h2>${s.proposals.length ? html`<table class="tbl"><thead><tr><th>Matter</th><th>Kind</th><th class="num">Amount</th><th>Proposed by</th><th>Status</th><th></th></tr></thead><tbody>
    ${s.proposals.map((p: any) => html`<tr><td>${p.number}</td><td>${KIND[p.kind] ?? p.kind}<br><span class="hint">${p.effective_on} · ${p.memo}${p.payee ? ` · to ${p.payee}` : ''}</span></td><td class="num">${usd(p.amount_cents)}</td>
      <td>${p.proposer ?? html`${p.proposed_by_agent} <span class="hint">(agent proposal)</span>`}</td><td>${p.status}</td>
      <td>${p.status === 'proposed' && p.proposed_by !== me.id ? html`${f('/app/trust/decide', csrf, html`<input type="hidden" name="tx" value="${p.id}"><input type="hidden" name="hash" value="${p.tx_hash}"><input type="hidden" name="decision" value="approve">`, 'Approve')}
        ${f('/app/trust/decide', csrf, html`<input type="hidden" name="tx" value="${p.id}"><input type="hidden" name="hash" value="${p.tx_hash}"><input type="hidden" name="decision" value="reject">`, 'Reject')}` : ''}
        ${f('/app/trust/post', csrf, html`<input type="hidden" name="tx" value="${p.id}">`, 'Post')}</td></tr>`)}</tbody></table>` : html`<p>Nothing pending.</p>`}
    <p class="hint">Posting re-checks the approval, the approver's current role and the exact transaction at effect time. Posted entries never change; corrections are reversals.</p></section>`;
  const periods = html`<section class="card"><h2>Periods</h2>${s.periods.length ? html`<table class="tbl"><thead><tr><th>Account</th><th>Period</th><th>Status</th><th></th></tr></thead><tbody>
    ${s.periods.map((p: any) => {
      const ro = s.reopenings.filter((r: any) => r.period_id === p.id);
      const open = ro.find((r: any) => ['requested', 'approved'].includes(r.status));
      const recons = s.recons.filter((r: any) => r.bank_account_id === p.bank_account_id && r.as_of === p.ends_on && r.status === 'balanced');
      return html`<tr><td>${acct(p.bank_account_id)}</td><td>${p.starts_on} – ${p.ends_on}</td><td>${p.closed_at ? 'Closed' : 'Open'}${ro.length ? html`<br><span class="hint">${ro.map((r: any) => `Reopening ${r.status} (requested by ${r.requester}${r.decider ? `, decided by ${r.decider}` : ''}): ${r.reason}`).join(' · ')}</span>` : ''}</td>
      <td>${!p.closed_at && recons.length ? f('/app/trust/period/close', csrf, html`<input type="hidden" name="period" value="${p.id}"><input type="hidden" name="recon" value="${recons[0].id}">`, 'Close on balanced reconciliation') : ''}
        ${p.closed_at && !open ? f('/app/trust/period/reopen', csrf, html`<input type="hidden" name="period" value="${p.id}"><label>Reason <input name="reason" required minlength="10" maxlength="500"></label>`, 'Request reopening') : ''}
        ${open?.status === 'requested' && open.requested_by !== me.id ? html`${me.roles.includes('owner') ? f('/app/trust/period/decide', csrf, html`<input type="hidden" name="reopening" value="${open.id}"><input type="hidden" name="decision" value="approved"><label>Note <input name="note" maxlength="300"></label>`, 'Approve reopening') : ''}
          ${f('/app/trust/period/decide', csrf, html`<input type="hidden" name="reopening" value="${open.id}"><input type="hidden" name="decision" value="rejected"><input type="hidden" name="note" value="">`, 'Reject')}` : ''}
        ${open?.status === 'approved' ? f('/app/trust/period/apply', csrf, html`<input type="hidden" name="reopening" value="${open.id}">`, 'Reopen period') : ''}</td></tr>`;
    })}</tbody></table>` : html`<p>No periods yet.</p>`}
    <p class="hint">A closed period reopens only after a trust approver requests it with a reason and a different person holding the owner role approves. Re-closing needs a new balanced three-way reconciliation.</p></section>`;
  const recon = html`<section class="card"><h2>Reconciliations</h2>${s.recons.length ? html`<ul class="plain">${s.recons.map((r: any) => html`<li>${acct(r.bank_account_id)} · as of ${r.as_of} · <b>${r.status}</b></li>`)}</ul>` : html`<p>No reconciliations yet. Statements are imported by finance (mock bank feed only).</p>`}</section>`;
  return html`${head}${accounts}${ledgers}${proposals}${proposeForm}${periods}${recon}${raw('')}`;
}
