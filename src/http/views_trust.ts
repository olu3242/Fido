// Trust workspace on the shared display system (ui.ts): one place to run the whole trust cycle on synthetic
// funds: propose → independent approval → post → statement import → three-way reconciliation → exceptions →
// period close, plus a per-matter client ledger and reversals. The server re-checks every action; these pages
// only offer what the caller may try.
import { html, raw, type Html } from './html.ts';
import { randomUUID } from 'node:crypto';
import { facts, head, kpi, kpiRow, tag, type Tone } from './ui.ts';

export const usd = (c: number) => (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const k = (csrf: string) => html`<input type="hidden" name="_csrf" value="${csrf}"><input type="hidden" name="_idem" value="${randomUUID()}">`;
const f = (action: string, csrf: string, body: Html, button: string, cls = 'inl', multipart = false) =>
  html`<form method="post" action="${action}" class="${cls}" ${multipart ? raw('enctype="multipart/form-data"') : ''}>${k(csrf)}${body}<button class="btn">${button}</button></form>`;
const KIND: Record<string, string> = { deposit: 'Deposit', disbursement: 'Disbursement (expense)', earned_fee_transfer: 'Earned fee transfer', refund: 'Refund to client', reversal: 'Reversal', opening_balance: 'Opening balance' };
const RECON_TONE: Record<string, Tone> = { balanced: 'ok', exceptions: 'bad' };
const n = (xs: unknown[]) => html`<span class="hint">${xs.length}</span>`;
const status = (msg?: string | null, err?: string | null) => html`${msg ? html`<p class="okmsg" role="status">${msg}</p>` : ''}${err ? html`<p class="err" role="alert">${err}</p>` : ''}`;
const SYNTH = html`<p class="hint">Native ledger on <b>synthetic funds only</b>. Live client funds stay disabled until independent legal, accounting, operational and provider certification. Not legal or accounting advice.</p>`;

export function trustView(s: any, me: { id: string; roles: string[] }, csrf: string, msg?: string | null, err?: string | null): Html {
  if (!s.policy) {
    return html`<header class="ph"><h1>Trust accounting</h1>${SYNTH}</header>${status(msg, err)}<section class="card">${head('Not configured', tag('Off', 'mute'))}<p>Trust accounting is off for this firm.</p>
      ${me.roles.includes('owner') ? f('/app/trust/configure', csrf, html`<label>Jurisdiction label <input name="jurisdiction" required maxlength="120" placeholder="US-IL (sample policy)"></label>
        <label>Account name <input name="name" required maxlength="120" value="Sample IOLTA (synthetic)"></label>
        <label>Masked bank reference <input name="ref" required maxlength="40" value="SAMPLE-****-0001"></label>`, 'Configure with a native synthetic account', 'stack') : html`<p class="hint">A firm owner configures trust accounting.</p>`}</section>`;
  }
  const acct = (id: string) => s.accounts.find((a: any) => a.id === id)?.name ?? '';
  const native = s.accounts.filter((a: any) => a.authority === 'native');
  const control = s.ledgers.reduce((a: number, l: any) => a + l.controlCents, 0), clients = s.ledgers.reduce((a: number, l: any) => a + l.clientSumCents, 0);
  const lastRecon = s.recons[0];
  const openEx = s.recons.filter((r: any) => s.recons.find((x: any) => x.statement_id === r.statement_id) === r).reduce((a: number, r: any) => a + r.open_exceptions, 0);
  const awaiting = s.proposals.filter((p: any) => p.status === 'proposed').length, toPost = s.proposals.filter((p: any) => p.status === 'approved').length;

  const header = html`<header class="ph"><h1>Trust accounting</h1>
    <p class="pa-meta">${tag('Synthetic funds only', 'warn')}${tag(s.policy.jurisdiction, 'info')}<span>Deposit hold: ${s.policy.deposit_hold_days ? `${s.policy.deposit_hold_days} days` : 'none'}</span><span>Policy v${s.policy.policy_version}</span><span>Approvers: ${s.policy.approver_roles.join(', ')}</span></p>${SYNTH}</header>`;
  const kpis = kpiRow([
    kpi('Control ledger', usd(control), `${native.length} native account${native.length === 1 ? '' : 's'}`),
    kpi('Client ledgers', usd(clients), control === clients ? 'equals the control ledger' : 'differs from control', control === clients ? 'ok' : 'bad'),
    kpi('Awaiting approval', awaiting, toPost ? `${toPost} approved, ready to post` : 'none ready to post', awaiting ? 'warn' : undefined),
    kpi('Last reconciliation', lastRecon ? (lastRecon.status === 'balanced' ? 'Balanced' : 'Exceptions') : 'None', lastRecon ? `as of ${lastRecon.as_of}` : 'import a statement', lastRecon ? RECON_TONE[lastRecon.status] : 'warn'),
    kpi('Open exceptions', openEx, openEx ? 'block period close' : 'nothing to explain', openEx ? 'bad' : 'ok'),
  ]);

  const ledgers = s.ledgers.map((l: any) => html`<section class="card">${head(`Client ledgers · ${acct(l.account)}`, n(l.clients))}
    <table class="tbl rt"><thead><tr><th>Matter</th><th class="num">Balance</th><th class="num">Available</th></tr></thead><tbody>
      ${l.clients.length ? l.clients.map((c: any) => html`<tr><td data-label="Matter"><a href="/app/trust/matter/${c.matterId}">${c.number}</a></td><td data-label="Balance" class="num">${usd(c.balanceCents)}</td>
        <td data-label="Available" class="num">${usd(c.availableCents)}${c.unclearedCents ? html`<small>${usd(c.unclearedCents)} clearing</small>` : ''}</td></tr>`) : html`<tr><td colspan="3">No client ledgers yet.</td></tr>`}
    </tbody></table>
    ${facts([['Sum of client ledgers', usd(l.clientSumCents)], ['Control (bank) ledger', usd(l.controlCents)]])}
    ${l.controlCents !== l.clientSumCents ? html`<p class="err" role="alert">Control ledger and client ledgers disagree.</p>` : html`<p class="hint">Control ledger equals the sum of client ledgers.</p>`}
    ${l.hiddenClientLedgers ? html`<p class="hint">${l.hiddenClientLedgers} client ledger(s) on matters you cannot open are included in the totals only.</p>` : ''}</section>`);

  const proposals = html`<section class="card">${head('Awaiting approval or posting', n(s.proposals))}${s.proposals.length ? html`<table class="tbl rt"><thead><tr><th>Matter</th><th>Kind</th><th class="num">Amount</th><th>Proposed by</th><th>Status</th><th>Action</th></tr></thead><tbody>
    ${s.proposals.map((p: any) => html`<tr><td data-label="Matter"><a href="/app/trust/matter/${p.matter_id ?? ''}">${p.number}</a></td><td data-label="Kind">${KIND[p.kind] ?? p.kind}<small>${p.effective_on} · ${p.memo}${p.payee ? ` · to ${p.payee}` : ''}</small></td>
      <td data-label="Amount" class="num">${usd(p.amount_cents)}</td>
      <td data-label="Proposed by">${p.proposer ?? html`${p.proposed_by_agent} <small>agent proposal</small>`}</td><td data-label="Status">${tag(p.status === 'approved' ? 'Approved' : 'Awaiting approval', p.status === 'approved' ? 'ok' : 'warn')}</td>
      <td data-label="Action"><div class="tr-acts">${p.status === 'proposed' && p.proposed_by !== me.id ? html`${f('/app/trust/decide', csrf, html`<input type="hidden" name="tx" value="${p.id}"><input type="hidden" name="hash" value="${p.tx_hash}"><input type="hidden" name="decision" value="approve">`, 'Approve')}
        ${f('/app/trust/decide', csrf, html`<input type="hidden" name="tx" value="${p.id}"><input type="hidden" name="hash" value="${p.tx_hash}"><input type="hidden" name="decision" value="reject">`, 'Reject')}` : ''}
        ${f('/app/trust/post', csrf, html`<input type="hidden" name="tx" value="${p.id}">`, 'Post')}</div></td></tr>`)}</tbody></table>` : html`<p class="empty">Nothing pending.</p>`}
    <p class="hint">Posting re-checks the approval, the approver's current role and the exact transaction at effect time. Posted entries never change; corrections are reversals.</p></section>`;

  const proposeForm = native.length ? html`<section class="card">${head('Propose a transaction')}${f('/app/trust/propose', csrf, html`
    <label>Account <select name="account">${native.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
    <label>Kind <select name="kind">${['deposit', 'disbursement', 'earned_fee_transfer', 'refund'].map(x => html`<option value="${x}">${KIND[x]}</option>`)}</select></label>
    <label>Matter <select name="matter" required>${s.matters.map((m: any) => html`<option value="${m.id}">${m.number} · ${m.title}</option>`)}</select></label>
    <label>Amount (USD) <input name="amount" required inputmode="decimal" pattern="[0-9,]+(\\.[0-9]{2})?" placeholder="1,000.00"></label>
    <label>Effective date <input name="effective_on" type="date" required></label>
    <label>Funds clear on <small>deposits only; blank uses the firm's hold${s.policy?.deposit_hold_days ? ` (${s.policy.deposit_hold_days} days)` : ' (none)'}</small><input name="clears_on" type="date"></label>
    <label>Memo <input name="memo" required maxlength="200"></label>
    <label>Payee (outflows) <input name="payee" maxlength="120"></label>
    <label>Invoice (earned fees) <select name="invoice"><option value="">None</option>${s.invoices.map((i: any) => html`<option value="${i.id}">${i.number} · ${i.matter}</option>`)}</select></label>
    <label>Reference <input name="reference" maxlength="80"></label>`, 'Propose', 'stack')}</section>` : '';

  const latestByStmt = (id: string) => s.recons.find((r: any) => r.statement_id === id);
  const statements = html`<section class="card" id="statements">${head('Bank statements and reconciliation', n(s.statements))}
    ${s.statements.length ? html`<table class="tbl rt"><thead><tr><th>Account</th><th>Period end</th><th class="num">Closing balance</th><th class="num">Lines</th><th>Reconciliation</th><th>Action</th></tr></thead><tbody>
      ${s.statements.map((st: any) => { const r = latestByStmt(st.id); return html`<tr><td data-label="Account">${acct(st.bank_account_id)}</td><td data-label="Period end">${st.period_end}</td>
        <td data-label="Closing balance" class="num">${usd(st.closing_cents)}</td><td data-label="Lines" class="num">${st.lines}</td>
        <td data-label="Reconciliation">${r ? html`<a href="/app/trust/recon/${r.id}">${tag(r.status === 'balanced' ? 'Balanced' : `${r.open_exceptions} exception${r.open_exceptions === 1 ? '' : 's'}`, RECON_TONE[r.status])}</a>` : tag('Not reconciled', 'warn')}</td>
        <td data-label="Action">${r?.status === 'balanced' ? html`<span class="muted">—</span>` : f('/app/trust/reconcile', csrf, html`<input type="hidden" name="statement" value="${st.id}">`, r ? 'Reconcile again' : 'Reconcile')}</td></tr>`; })}
    </tbody></table>` : html`<p class="empty">No statements imported yet.</p>`}
    ${native.length ? html`<details class="tr-import" ${s.statements.length ? '' : raw('open')}><summary>Import a bank statement (CSV, OFX/QFX or BAI2)</summary>
      ${f('/app/trust/statement', csrf, html`<label>Account <select name="account">${native.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
        <label>Period end <input name="period_end" type="date" required></label>
        <label>Closing balance on the statement (USD) <input name="closing" required inputmode="decimal" placeholder="12,500.00"></label>
        <label>Statement file <input name="file" type="file" accept=".csv,.ofx,.qfx,.bai,.bai2,.txt,text/csv,text/plain,application/x-ofx"></label>
        <label>or paste the file's text <textarea name="csv" rows="4" placeholder="Date,Description,Amount,Reference"></textarea></label>
        <p class="hint">Needs Date, Description, and either Amount or Debit and Credit columns; Reference and Balance are optional. Every row must be exact to the cent, or the whole file is refused. If the file has a running balance, it must agree with the closing balance you enter. OFX/QFX bank statements (one account per file) are read the same way, using the ledger balance. BAI2 files are checked against their control totals and use the closing ledger balance (type 015).</p>`, 'Import statement', 'stack', true)}</details>` : ''}
    <p class="hint">Reconciliation matches bank lines to ledger entries (reference first, then equal amount within five days), then compares the adjusted bank balance, the control ledger and the sum of client ledgers.</p></section>`;

  const periods = html`<section class="card" id="periods">${head('Periods', n(s.periods))}${s.periods.length ? html`<table class="tbl rt"><thead><tr><th>Account</th><th>Period</th><th>Status</th><th>Action</th></tr></thead><tbody>
    ${s.periods.map((p: any) => {
      const ro = s.reopenings.filter((r: any) => r.period_id === p.id);
      const open = ro.find((r: any) => ['requested', 'approved'].includes(r.status));
      const recons = s.recons.filter((r: any) => r.bank_account_id === p.bank_account_id && r.as_of === p.ends_on && r.status === 'balanced');
      return html`<tr><td data-label="Account">${acct(p.bank_account_id)}</td><td data-label="Period">${p.starts_on} – ${p.ends_on}</td>
      <td data-label="Status">${p.closed_at ? tag('Closed', 'mute') : tag('Open', 'info')}${ro.length ? html`<small>${ro.map((r: any) => `Reopening ${r.status} (requested by ${r.requester}${r.decider ? `, decided by ${r.decider}` : ''})`).join('; ')}</small>` : ''}</td>
      <td data-label="Action"><div class="tr-acts">${!p.closed_at && recons.length ? f('/app/trust/period/close', csrf, html`<input type="hidden" name="period" value="${p.id}"><input type="hidden" name="recon" value="${recons[0].id}">`, 'Close on balanced reconciliation') : ''}
        ${!p.closed_at && !recons.length ? html`<span class="muted">Needs a balanced reconciliation as of ${p.ends_on}</span>` : ''}
        ${p.closed_at && !open ? f('/app/trust/period/reopen', csrf, html`<input type="hidden" name="period" value="${p.id}"><label>Reason <input name="reason" required minlength="10" maxlength="500"></label>`, 'Request reopening') : ''}
        ${open?.status === 'requested' && open.requested_by !== me.id && me.roles.includes('owner') ? html`${f('/app/trust/period/decide', csrf, html`<input type="hidden" name="reopening" value="${open.id}"><input type="hidden" name="decision" value="approved"><input type="hidden" name="note" value="">`, 'Approve reopening')}
          ${f('/app/trust/period/decide', csrf, html`<input type="hidden" name="reopening" value="${open.id}"><input type="hidden" name="decision" value="rejected"><input type="hidden" name="note" value="">`, 'Reject')}` : ''}
        ${open?.status === 'approved' ? f('/app/trust/period/apply', csrf, html`<input type="hidden" name="reopening" value="${open.id}">`, 'Reopen period') : ''}</div></td></tr>`;
    })}</tbody></table>` : html`<p class="empty">No periods yet.</p>`}
    ${native.length ? html`<details class="tr-import"><summary>Open a period</summary>${f('/app/trust/period/open', csrf, html`<label>Account <select name="account">${native.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
      <label>Starts <input name="starts_on" type="date" required></label><label>Ends <input name="ends_on" type="date" required></label>`, 'Open period', 'stack')}</details>` : ''}
    <p class="hint">A period closes only on a balanced three-way reconciliation as of its last day; after that, no entry can be dated inside it. A closed period reopens only after a trust approver requests it with a reason and a different person holding the owner role approves.</p></section>`;

  const accounts = html`<section class="card">${head('Bank accounts', n(s.accounts))}<table class="tbl rt"><thead><tr><th>Account</th><th>Authority</th><th>Funds</th><th>Export</th></tr></thead><tbody>
    ${s.accounts.map((a: any) => html`<tr><td data-label="Account">${a.name}<small>${a.institution_ref} · ${a.currency}</small></td>
      <td data-label="Authority">${a.authority === 'native' ? tag('Fido native ledger', 'info') : tag('External (snapshots only)', 'mute')}</td><td data-label="Funds">${tag(a.funds_mode, a.funds_mode === 'synthetic' ? 'warn' : 'bad')}</td>
      <td data-label="Export">${a.authority === 'native' ? html`<a href="/app/trust/export.csv?account=${a.id}" download>Export CSV</a>` : html`<span class="muted">—</span>`}</td></tr>`)}</tbody></table>${me.roles.includes('owner') ? html`<details class="tr-import"><summary>Deposit hold</summary>${f('/app/trust/hold', csrf, html`<label>Days before deposited funds can be paid out <input name="days" type="number" min="0" max="30" step="1" required value="${s.policy.deposit_hold_days ?? 0}"></label>
      <p class="hint">Funds also clear when a reconciliation matches the deposit to the bank statement. A bounced deposit is undone with a reversal.</p>`, 'Save hold', 'stack')}</details>` : ''}</section>`;

  const op = s.openings ?? { posted: [], pending: [], closedAccounts: [], projects: [] };
  const openings = native.length ? html`<section class="card" id="openings">${head('Opening balances', html`<span class="hint">moving from another system</span>`)}
    <table class="tbl rt"><thead><tr><th>Account</th><th class="num">Posted</th><th class="num">Awaiting approval</th><th>Cutover</th></tr></thead><tbody>
      ${native.map((a: any) => { const po = op.posted.find((x: any) => x.account === a.id), pe = op.pending.find((x: any) => x.account === a.id);
        return html`<tr><td data-label="Account">${a.name}</td><td data-label="Posted" class="num">${po ? html`${usd(po.totalCents)}<small>${po.count} client ledger${po.count === 1 ? '' : 's'}</small>` : '—'}</td>
          <td data-label="Awaiting approval" class="num">${pe ? html`${usd(pe.totalCents)}<small>${pe.count}</small>` : '—'}</td>
          <td data-label="Cutover">${po ? po.cutover : op.closedAccounts.includes(a.id) ? tag('Closed period: no openings', 'mute') : tag('Not set', 'mute')}</td></tr>`; })}
    </tbody></table>
    <details class="tr-import"><summary>Propose an opening balance</summary>${f('/app/trust/opening', csrf, html`
      <label>Account <select name="account">${native.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
      <label>Matter <select name="matter" required>${s.matters.map((m: any) => html`<option value="${m.id}">${m.number} · ${m.title}</option>`)}</select></label>
      <label>Client balance at cutover (USD) <input name="amount" required inputmode="decimal" pattern="[0-9,]+(\\.[0-9]{2})?" placeholder="1,000.00"></label>
      <label>Cutover date <input name="effective_on" type="date" required></label>
      <label>Source <small>prior system and its client ledger report</small><input name="reference" required minlength="3" maxlength="200" placeholder="PriorSystem client ledger report, 2026-11-30"></label>`, 'Propose opening balance', 'stack')}</details>
    ${op.projects.length ? html`<details class="tr-import"><summary>Prefill from a migration project</summary>${f('/app/trust/opening/migration', csrf, html`
      <label>Project <select name="project">${op.projects.map((p: any) => html`<option value="${p.id}">${p.name} · ${p.rows} balance${p.rows === 1 ? '' : 's'} · ${usd(p.totalCents)}</option>`)}</select></label>
      <label>Account <select name="account">${native.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>
      <p class="hint">One proposal per source balance, dated its as-of day and citing the source row. Rows whose matter was not imported, with a zero or negative balance, or dated after the account's first activity are listed and skipped.</p>`, 'Prefill proposals', 'stack')}</details>` : ''}
    <p class="hint">An opening balance carries a client's trust balance over from the firm's previous system. It always needs an approver other than the proposer, agents cannot propose one, and each client ledger has one. It is dated on or before the account's first other activity and before any closed period. The money was already in the bank, so reconciliation never lists it as outstanding; the first reconciliation shows whether the openings add up to the bank's balance.</p></section>` : '';

  const feeds: any[] = s.feeds ?? [];
  const unfed = native.filter((a: any) => !feeds.some(x => x.bankAccountId === a.id));
  const feedCard = native.length ? html`<section class="card" id="feeds">${head('Bank feed', tag('Mock mode: synthetic lines', 'warn'))}
    <p class="hint">Recent bank activity between statements, so unrecorded items show early. Feed lines are evidence only: they post nothing, never clear held deposits, and never replace a statement. Only an imported statement reconciles and closes a period. No live bank-feed provider is selected; this feed's lines are synthetic, not bank data.</p>
    ${feeds.map(fd => html`<div class="tr-feed">
      <p class="pa-meta">${tag(fd.account, 'info')}${tag(fd.status === 'active' ? 'Active' : 'Paused', fd.status === 'active' ? 'ok' : 'mute')}${fd.lastStatus ? tag(fd.lastStatus === 'ok' ? 'Last sync ok' : 'Last sync failed', fd.lastStatus === 'ok' ? 'ok' : 'bad') : tag('Never synced', 'mute')}
        <span>${fd.lastSyncedAt ? `Synced ${new Date(fd.lastSyncedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}</span>${fd.unrecorded ? tag(`${fd.unrecorded} not in the ledger`, 'warn') : ''}</p>
      ${fd.lastStatus === 'failed' ? html`<p class="err" role="alert">The last sync failed and applied nothing: ${fd.lastError}</p>` : ''}
      ${fd.lines.length ? html`<table class="tbl rt"><thead><tr><th>Date</th><th>Description</th><th class="num">Amount</th><th>Ledger</th></tr></thead><tbody>
        ${fd.lines.map((l: any) => html`<tr><td data-label="Date">${l.postedOn}</td><td data-label="Description">${l.description}${l.mode === 'mock' ? html`<small>mock line</small>` : ''}</td><td data-label="Amount" class="num">${usd(l.amountCents)}</td>
          <td data-label="Ledger">${l.pending ? tag('Pending at bank', 'mute') : l.recorded ? tag(l.matter ? `Likely recorded · ${l.matter}` : 'Likely recorded', 'ok') : tag('Not in the ledger', 'warn')}</td></tr>`)}</tbody></table>`
        : html`<p class="empty">No lines yet. Sync to pull recent activity.</p>`}
      <div class="tr-acts">${fd.status === 'active' ? f('/app/trust/feed/sync', csrf, html`<input type="hidden" name="feed" value="${fd.id}">`, 'Sync now') : ''}
        ${me.roles.includes('owner') ? f('/app/trust/feed/pause', csrf, html`<input type="hidden" name="feed" value="${fd.id}"><input type="hidden" name="paused" value="${fd.status === 'active' ? '1' : '0'}">`, fd.status === 'active' ? 'Pause feed' : 'Resume feed') : ''}</div></div>`)}
    ${unfed.length && me.roles.includes('owner') ? f('/app/trust/feed/connect', csrf, html`<label>Account <select name="account">${unfed.map((a: any) => html`<option value="${a.id}">${a.name}</option>`)}</select></label>`, 'Connect a mock feed', 'stack') : ''}
    <p class="hint">"Likely recorded" means a ledger entry of the same amount, by reference or within five days; it is a hint for review, not a match. Matches that count are made by reconciliation against a statement.</p></section>` : '';

  return html`${header}${status(msg, err)}${kpis}
    ${proposals}<div class="pa-grid tr-grid"><div class="tr-col">${ledgers}${accounts}</div><div class="tr-col">${proposeForm}</div></div>
    ${feedCard}${openings}
    ${statements}${periods}`;
}

export function reconView(d: any, csrf: string, msg?: string | null, err?: string | null): Html {
  const open = d.exceptions.filter((e: any) => !e.resolution && e.kind !== 'difference');
  const diffs = d.exceptions.filter((e: any) => e.kind === 'difference');
  const bankVsControl = d.adjustedBankCents - d.controlCents, controlVsClients = d.controlCents - d.clientSumCents;
  const line = (label: string, v: number, note?: string, strong = false) => html`<tr class="${strong ? 'tr-total' : ''}"><th scope="row">${label}${note ? html`<small>${note}</small>` : ''}</th><td class="num">${usd(v)}</td></tr>`;
  return html`<header class="ph"><p class="crumb"><a href="/app/trust">Trust accounting</a> · <a href="/app/trust#statements">Statements</a></p>
    <h1 class="pa-title">Reconciliation as of ${d.asOf}</h1>
    <p class="pa-meta">${tag(d.status === 'balanced' ? 'Balanced' : 'Exceptions', RECON_TONE[d.status])}${d.superseded ? tag('Superseded by a later run', 'mute') : ''}${tag('Synthetic funds only', 'warn')}<span>${d.account}</span><span>By ${d.performedBy}</span></p>${SYNTH}</header>
    ${status(msg, err)}
    ${kpiRow([
      kpi('Adjusted bank balance', usd(d.adjustedBankCents), 'statement − bank errors + outstanding'),
      kpi('Control ledger', usd(d.controlCents), bankVsControl ? `differs by ${usd(bankVsControl)}` : 'agrees with the bank', bankVsControl ? 'bad' : 'ok'),
      kpi('Client ledgers', usd(d.clientSumCents), controlVsClients ? `differs by ${usd(controlVsClients)}` : 'agrees with control', controlVsClients ? 'bad' : 'ok'),
      kpi('Open exceptions', open.length + diffs.filter((e: any) => !e.resolution).length, open.length ? 'explain or record each' : 'none unexplained', open.length ? 'bad' : 'ok'),
    ])}
    <div class="pa-grid">
      <section class="card">${head('Three-way reconciliation', tag(d.status === 'balanced' ? 'Balanced' : 'Not balanced', RECON_TONE[d.status]))}
        <table class="tbl tr-three"><tbody>
          ${line('Bank statement closing balance', d.statementCents, `period ending ${d.statement.periodEnd}`)}
          ${line('Less bank errors explained', -d.bankErrorCents, 'the bank will correct these')}
          ${line('Plus outstanding book items', d.outstandingNetCents, 'deposits in transit minus uncleared disbursements')}
          ${line('Adjusted bank balance', d.adjustedBankCents, undefined, true)}
          ${line('Trust control ledger', d.controlCents)}
          ${line('Sum of client ledgers', d.clientSumCents)}
        </tbody></table>
        ${facts([['Bank vs control', bankVsControl ? html`${tag(usd(bankVsControl), 'bad')}` : tag('Agree', 'ok')], ['Control vs clients', controlVsClients ? html`${tag(usd(controlVsClients), 'bad')}` : tag('Agree', 'ok')]])}
        ${d.status === 'balanced' ? html`<p class="hint">Balanced. A period ending ${d.asOf} can now close on this reconciliation.</p>` : f('/app/trust/reconcile', csrf, html`<input type="hidden" name="statement" value="${d.statement.id}"><input type="hidden" name="back" value="recon">`, 'Reconcile again')}
      </section>
      <section class="card">${head('Exceptions', html`<span class="hint">${d.exceptions.length}</span>`)}
        ${d.exceptions.length ? html`<ul class="list tr-ex">${d.exceptions.map((e: any) => html`<li><div class="tr-ex-h">${tag(e.kind === 'difference' ? 'Difference' : 'Unrecorded bank item', e.resolution ? 'mute' : 'bad')}<b class="num">${usd(e.amountCents)}</b></div>
          <p>${e.detail}</p>
          ${e.resolution ? html`<p class="hint">Explained as a bank error.</p>` : e.kind === 'unrecorded_bank_item' && !d.superseded ? f(`/app/trust/exception`, csrf, html`<input type="hidden" name="exception" value="${e.id}"><input type="hidden" name="recon" value="${d.id}"><label>Bank error explanation <input name="note" required maxlength="300" placeholder="Bank posted a duplicate; correction expected"></label>`, 'Explain as bank error', 'stack') : ''}</li>`)}</ul>` : html`<p class="empty">No exceptions.</p>`}
        <p class="hint">If the bank is right (a fee, interest, or a deposit nobody recorded), record it as a trust transaction on the right matter, post it, then reconcile again. Differences clear on their own once the balances agree.</p>
      </section>
    </div>
    <section class="card">${head('Outstanding book items', html`<span class="hint">${d.outstanding.length}</span>`)}
      ${d.outstanding.length ? html`<table class="tbl rt"><thead><tr><th>Date</th><th>Matter</th><th>Kind</th><th>Memo</th><th class="num">Bank effect</th></tr></thead><tbody>
        ${d.outstanding.map((o: any) => html`<tr><td data-label="Date">${o.effectiveOn}</td><td data-label="Matter">${o.matter}</td><td data-label="Kind">${KIND[o.kind] ?? o.kind}</td><td data-label="Memo">${o.memo}</td><td data-label="Bank effect" class="num">${usd(o.amountCents)}</td></tr>`)}</tbody></table>` : html`<p class="empty">Every ledger entry up to ${d.asOf} cleared the bank.</p>`}
      ${d.hiddenOutstandingCents ? html`<p class="hint">Plus ${usd(d.hiddenOutstandingCents)} outstanding on matters you cannot open (included in the totals only).</p>` : ''}
    </section>
    <section class="card">${head('Statement')}${facts([['Period end', d.statement.periodEnd], ['Closing balance', usd(d.statement.closingCents)], ['Lines', String(d.statement.lines)], ['Matched to ledger', String(d.statement.matched)], ['File fingerprint', html`<code>${d.statement.sha256.slice(0, 16)}…</code>`]])}</section>`;
}

export function matterLedgerView(d: any, csrf: string, msg?: string | null, err?: string | null): Html {
  const total = d.accounts.reduce((a: number, x: any) => a + x.balanceCents, 0), uncl = d.accounts.reduce((a: number, x: any) => a + x.unclearedCents, 0);
  return html`<header class="ph"><p class="crumb"><a href="/app/matters/${d.matter.id}">${d.matter.number}</a>${d.trustStaff ? html` · <a href="/app/trust">Trust accounting</a>` : ''}</p>
    <h1 class="pa-title">Client trust ledger</h1><p class="pa-meta"><span>${d.matter.number} · ${d.matter.title}</span>${tag('Synthetic funds only', 'warn')}</p>${SYNTH}</header>
    ${status(msg, err)}
    ${kpiRow([kpi('Trust balance', usd(total), d.accounts.length ? `${d.accounts.length} account${d.accounts.length === 1 ? '' : 's'}` : 'no trust activity', total ? 'info' : undefined),
      kpi('Available to pay out', usd(d.accounts.reduce((a: number, x: any) => a + x.availableCents, 0)), uncl ? `${usd(uncl)} still clearing` : 'all funds cleared', uncl ? 'warn' : undefined),
      kpi('Pending', d.pending.length, d.pending.length ? 'awaiting approval or posting' : 'nothing pending', d.pending.length ? 'warn' : undefined)])}
    ${d.accounts.length ? d.accounts.map((a: any) => html`<section class="card">${head(a.name, tag(`Balance ${usd(a.balanceCents)}`, 'info'))}
      <table class="tbl rt"><thead><tr><th>Date</th><th>Kind</th><th>Memo</th><th class="num">Change</th><th class="num">Balance</th><th>Correction</th></tr></thead><tbody>
      ${a.entries.map((e: any) => html`<tr><td data-label="Date">${e.effectiveOn}</td><td data-label="Kind">${KIND[e.kind] ?? e.kind}${e.held ? html` ${tag(`Clears ${e.clearsOn}`, 'warn')}` : ''}</td>
        <td data-label="Memo">${e.memo}${e.payee || e.reference ? html`<small>${[e.payee ? `to ${e.payee}` : '', e.reference ? `ref ${e.reference}` : ''].filter(Boolean).join(' · ')}</small>` : ''}</td>
        <td data-label="Change" class="num">${usd(e.changeCents)}</td><td data-label="Balance" class="num">${usd(e.balanceCents)}</td>
        <td data-label="Correction">${e.reversed ? tag('Reversed', 'mute') : e.reversalPending ? tag('Reversal pending', 'warn') : e.reversible
          ? html`<details class="tr-rev"><summary>Reverse…</summary>${f('/app/trust/reverse', csrf, html`<input type="hidden" name="entry" value="${e.id}"><input type="hidden" name="matter" value="${d.matter.id}"><label>Why <input name="memo" required maxlength="200"></label>`, 'Propose reversal', 'stack')}</details>`
          : html`<span class="muted">—</span>`}</td></tr>`)}</tbody></table></section>`)
      : html`<section class="card"><p class="empty">No trust activity on this matter.</p></section>`}
    ${d.pending.length ? html`<section class="card">${head('Pending', html`<span class="hint">${d.pending.length}</span>`)}<ul class="list">${d.pending.map((p: any) => html`<li class="cl-row"><span>${KIND[p.kind] ?? p.kind} · ${usd(p.amount_cents)}<small>${p.effective_on} · ${p.memo} · ${p.account}</small></span>${tag(p.status === 'approved' ? 'Approved' : 'Awaiting approval', p.status === 'approved' ? 'ok' : 'warn')}</li>`)}</ul></section>` : ''}
    <p class="hint">Posted entries never change. A correction is a reversal of the whole entry, proposed here and approved and posted by a trust approver; then the right transaction is entered fresh.</p>`;
}
