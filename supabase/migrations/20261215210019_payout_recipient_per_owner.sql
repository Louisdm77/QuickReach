-- One bank account can belong to more than one Deliverr payout owner.
--
-- Paystack returns the same transfer recipient code whenever the same bank
-- account is registered again, so a business and its branch (or a rider and a
-- business run by the same family) that use one bank account get the same
-- code. The old rule allowed each code only once across the whole platform,
-- and saving the second owner's bank account updated the first owner's record
-- instead. Uniqueness is now per owner: each owner keeps its own record.
--
-- The recipient code is only ever used to send money to the owner whose
-- record it is (see payments/withdrawals.ts), never to look an owner up.

alter table finance.payout_accounts
  drop constraint payout_accounts_provider_provider_recipient_code_key;

create unique index payout_accounts_owner_recipient_key
  on finance.payout_accounts (provider, provider_recipient_code, owner_type, organization_id, branch_id, driver_id)
  nulls not distinct;

-- "One default bank account per business" also counted branch accounts,
-- because a branch's record carries its business's id too. So once a business
-- had a default account, none of its branches could save one, and no two
-- branches could both have one. It now covers the business's own account only;
-- payout_accounts_one_default_branch already covers each branch.
drop index finance.payout_accounts_one_default_org;

create unique index payout_accounts_one_default_org
  on finance.payout_accounts (organization_id)
  where is_default and owner_type = 'organization';
