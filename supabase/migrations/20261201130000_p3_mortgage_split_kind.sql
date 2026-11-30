-- P3 sub-task 1: a new proposal kind for the mortgage payment split (principal + interest).
-- Only the CHECK list on recon_proposals.kind changes. No new table or column, no existing row is touched.
-- NOT APPLIED YET: waits for the owner's approval.
alter table public.recon_proposals drop constraint if exists recon_proposals_kind_check;
alter table public.recon_proposals add constraint recon_proposals_kind_check
  check (kind in ('recurring_match','confirm_proposed','mismatch','transfer_pair',
                  'card_settlement','duplicate','missing_in_app','missing_in_bank','unknown_account','opening_anchor',
                  'mortgage_split'));
