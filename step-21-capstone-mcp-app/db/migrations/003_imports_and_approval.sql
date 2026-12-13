-- Stock import bookkeeping and purchase-order approval wiring.
-- Run as the database owner (node db/migrate.mjs), after 001 and 002.

-- Why each column exists:
--   refusal_reason   a job stopped because its user was removed mid-run;
--                    get_import_status shows this instead of a bare "failed".
--   updated_at       lets an operator see when a job last progressed.
--   raw_row          the original CSV line, so a failed row can be fixed and
--                    re-sent without re-uploading the whole file.
--   approval_instance_id
--                    the Cloudflare Workflow run waiting on this order, so
--                    decide_purchase_order can dispatch the approval event
--                    to exactly that run.

ALTER TABLE import_jobs    ADD COLUMN refusal_reason text;
ALTER TABLE import_jobs    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE import_errors  ADD COLUMN raw_row text;
ALTER TABLE purchase_orders ADD COLUMN approval_instance_id text;
