/* Fido public product guide. Deterministic answers from approved landing copy.
 * No network calls, visitor persistence, client data intake, or model execution.
 * A governed server-backed assistant can replace this guide after separate approval.
 */
(function () {
  'use strict';
  const launch = document.getElementById('fido-guide-launch');
  const panel = document.getElementById('fido-guide');
  const close = document.getElementById('fido-guide-close');
  const log = document.getElementById('fido-guide-log');
  const form = document.getElementById('fido-guide-form');
  const input = document.getElementById('fido-guide-input');
  const suggestions = document.getElementById('fido-guide-suggestions');
  if (!launch || !panel || !close || !log || !form || !input || !suggestions) return;
  const topics = [
    { keys: /\b(demo|book|schedule|meeting|trial|try|contact|sales|signup|sign up)\b/i, answer: 'Fido is at pilot stage rather than generally available. You can request a demonstration and share your firm size and operational bottleneck; a meeting is scheduled only after separate confirmation.', link: ['/request-demo', 'Request a demo'] },
    { keys: /\b(price|pricing|cost|subscription|plan|free)\b/i, answer: 'Fido has not published standard pricing or general availability. Pricing and pilot eligibility are discussed with the Fido team during demo qualification.', link: ['/request-demo', 'Discuss your firm’s needs'] },
    { keys: /\b(migrat|import|clio|switch|csv|onboard)\b/i, answer: 'Fido supports universal CSV migration with dry runs and reconciliation. Each source-specific import and live cutover requires validation and human approval.', link: ['/request-demo', 'Discuss migration'] },
    { keys: /\b(practice(?:s)?|immigration|litigation|estate|probate|specialt(?:y|ies)|family law|criminal defense|personal injury|corporate|real estate)\b/i, answer: 'Fido is designed for practice-aware intake, matter fields, related objects, workflows and document checklists. Eight illustrative starter templates cover estate planning, immigration, civil litigation, family law, criminal defense, personal injury, corporate and real estate. Firm selection, independent review and publication are required; the initial pilot remains limited to one routine flat-fee workflow.', link: ['/tour', 'Explore workflows'] },
    { keys: /\b(ai|agent|automati|intelligen|chatbot)\b/i, answer: 'Fido agents can prepare drafts, summaries and proposed next actions with governed approvals. They cannot independently make legal or financial decisions, and live provider actions remain gated in the pilot.', link: ['/tour', 'See the product tour'] },
    { keys: /\b(secur|confiden|privacy|protect|access|audit|soc 2|compliance)\b/i, answer: 'Fido uses firm, role and matter access checks, restricted-matter controls, human approvals and audit records. Independent production assurance is not yet claimed. Please do not enter confidential matter information here.', link: ['/#security', 'Security and governance'] },
    { keys: /\b(task|deadline|calendar|priorit|dashboard|workload|command center)\b/i, answer: 'Fido provides task visibility, due-date and workload views, evidence-based workflow steps and candidate deadlines that must be confirmed by an authorized lawyer.', link: ['/tour', 'See how work flows'] },
    { keys: /\b(document|sign|billing|payment|trust|invoice)\b/i, answer: 'Fido connects matters, documents, approvals and billing review in a governed workflow. Live signing, payment and trust-provider effects remain simulated or gated in the pilot.', link: ['/tour', 'Explore the lifecycle'] },
    { keys: /\b(what|feature|how|tour|product|fido|work|matter|client)\b/i, answer: 'Fido is an AI-native legal practice workspace for small U.S. firms, bringing intake, conflict review, matter tasks, documents, billing and human-controlled AI together.', link: ['/tour', 'Take the product tour'] }
  ];
  const append = (who, message, link) => {
    const node = document.createElement('div');
    node.className = 'fido-guide-msg ' + who;
    node.textContent = message;
    if (link) {
      const a = document.createElement('a');
      a.href = link[0]; a.textContent = link[1];
      node.appendChild(document.createTextNode('\n'));
      node.appendChild(a);
    }
    log.appendChild(node);
    log.scrollTop = log.scrollHeight;
  };
  function answer(text) {
    const t = text.trim().slice(0, 240);
    if (!t) return;
    append('visitor', t);
    if (/\b(password|api key|secret|social security|ssn|case details|client file)\b/i.test(t)) {
      append('bot', 'Please do not share credentials, private client files or confidential case details here. This public guide can only answer general product questions.', ['/request-demo', 'Contact the Fido team']);
    } else {
      const topic = topics.find(x => x.keys.test(t));
      if (topic) append('bot', topic.answer, topic.link);
      else append('bot', 'I can help with Fido features, practice types, AI governance, security, migration, pricing availability and demo requests. For specific questions, contact the team.', ['/request-demo', 'Request a demo']);
    }
    input.value = '';
  }
  function open() {
    panel.hidden = false;
    launch.setAttribute('aria-expanded','true');
    input.focus();
  }
  function hide() {
    panel.hidden = true;
    launch.setAttribute('aria-expanded','false');
    launch.focus();
  }
  launch.addEventListener('click', () => panel.hidden ? open() : hide());
  close.addEventListener('click', hide);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) hide(); });
  form.addEventListener('submit', e => { e.preventDefault(); answer(input.value); });
  suggestions.addEventListener('click', e => { const button = e.target.closest('button[data-question]'); if (button) answer(button.getAttribute('data-question')); });
  append('bot', 'Welcome! I can guide you through Fido’s features, practice workflows, security and pilot demo process. What would you like to know?');
})();
