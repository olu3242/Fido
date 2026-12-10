-- B18 finding (high): when a person accepted an agent's trust proposal, only the agent was recorded as
-- proposer, so the same person could also approve and post it: one human moving client funds alone.
-- The accepting person is now recorded and can never approve; the database enforces independence too.
alter table trust_transactions add column accepted_by uuid references persons(id);
alter table trust_transactions add constraint trust_accepted_by_agent_only check (accepted_by is null or proposed_by_agent is not null);

create or replace function trust_accepted_by_immutable() returns trigger language plpgsql as $$
begin
  if new.accepted_by is distinct from old.accepted_by then raise exception 'trust: the accepting person is immutable'; end if;
  return new;
end $$;
create trigger trust_accepted_by_immutable before update on trust_transactions for each row execute function trust_accepted_by_immutable();

-- Defense in depth: an approval is never by the person who proposed or accepted the transaction.
create or replace function trust_approval_independent() returns trigger language plpgsql as $$
declare t record;
begin
  select proposed_by, accepted_by into t from trust_transactions where id = new.transaction_id;
  if new.decision = 'approve' and (new.approver_id = t.proposed_by or new.approver_id = t.accepted_by) then
    raise exception 'trust: an approval must be independent of the person who proposed or accepted the transaction';
  end if;
  return new;
end $$;
create trigger trust_approval_independent before insert on trust_approvals for each row execute function trust_approval_independent();
