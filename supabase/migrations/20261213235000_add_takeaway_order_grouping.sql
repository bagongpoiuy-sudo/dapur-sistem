ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'dine_in'
    CHECK (order_type IN ('dine_in', 'takeaway')),
  ADD COLUMN IF NOT EXISTS order_batch_id uuid;

ALTER TABLE cashier_receipts
  ADD COLUMN IF NOT EXISTS order_type text NOT NULL DEFAULT 'dine_in'
    CHECK (order_type IN ('dine_in', 'takeaway'));

UPDATE orders
SET order_type = 'takeaway'
WHERE table_number = 'Bawa Pulang';

UPDATE cashier_receipts
SET order_type = 'takeaway'
WHERE table_number = 'Bawa Pulang';
