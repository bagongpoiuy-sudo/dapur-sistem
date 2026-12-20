ALTER TABLE cashier_receipts
  ADD COLUMN IF NOT EXISTS is_manual boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS manual_reason text
    CHECK (manual_reason IN ('power_outage', 'group', 'other'));
