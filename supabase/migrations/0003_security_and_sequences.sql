-- ==============================================================================
-- GOLDEN ERP SYSTEM - SECURITY HARDENING, STOCK CONSTRAINTS & SEQUENCE RESYNC
-- File: supabase/migrations/0003_security_and_sequences.sql
-- ==============================================================================

-- 1. Harden `users` table (JWT Revocation + Fast Default-Password Flag)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS must_change_password SMALLINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE users
    ADD CONSTRAINT chk_users_must_change_pwd CHECK (must_change_password IN (0, 1));
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- Flag legacy non-PBKDF2 accounts so `getUsersList` does not burn CPU hashing every row
UPDATE users
SET must_change_password = 1
WHERE password_hash IS NOT NULL
  AND password_hash NOT LIKE 'pbkdf2$%';

-- 2. Enforce non-negative stock on `pos_items_master`
UPDATE pos_items_master
SET current_stock = 0
WHERE current_stock < 0;

DO $$
BEGIN
  ALTER TABLE pos_items_master
    ADD CONSTRAINT chk_pos_items_stock_nonneg CHECK (current_stock >= 0);
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

-- 3. Index `login_attempts` for fast cleanup
CREATE INDEX IF NOT EXISTS idx_login_attempts_last_at
  ON login_attempts(last_attempt_at);

-- 4. Atomic Sequence Resync Helper (Run after Backup Restore / Batch Import)
CREATE OR REPLACE FUNCTION fn_resync_doc_sequences()
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'bank', 'cash', 'office', 'kitchen', 'payroll',
    'ca_bank', 'ca_cash', 'ca_office', 'ca_kitchen', 'ca_payroll',
    'income', 'student_money', 'pm_cashier_book', 'canteen_book',
    'pos_cash_book', 'student', 'promotion'
  ];
BEGIN
  -- Resync per-FY `no` counters
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format($q$
      INSERT INTO doc_sequences (seq_key, last_val, updated_at)
      SELECT 'fy_no:' || %L || ':' || fy, COALESCE(MAX(no), 0), NOW()
      FROM %I
      WHERE fy IS NOT NULL AND fy <> ''
      GROUP BY fy
      ON CONFLICT (seq_key) DO UPDATE SET
        last_val = GREATEST(doc_sequences.last_val, EXCLUDED.last_val),
        updated_at = NOW();
    $q$, v_tbl, v_tbl);
  END LOOP;

  -- Resync staff ID sequences
  INSERT INTO doc_sequences (seq_key, last_val, updated_at)
  SELECT 'staff_id:staff_fulltime', COALESCE(MAX(staff_id), 0), NOW()
  FROM staff_fulltime
  ON CONFLICT (seq_key) DO UPDATE SET
    last_val = GREATEST(doc_sequences.last_val, EXCLUDED.last_val),
    updated_at = NOW();

  INSERT INTO doc_sequences (seq_key, last_val, updated_at)
  SELECT 'staff_id:staff_parttime', COALESCE(MAX(staff_id), 0), NOW()
  FROM staff_parttime
  ON CONFLICT (seq_key) DO UPDATE SET
    last_val = GREATEST(doc_sequences.last_val, EXCLUDED.last_val),
    updated_at = NOW();

  -- Resync POS purchase line counter
  INSERT INTO doc_sequences (seq_key, last_val, updated_at)
  SELECT 'pos_purchases:no', GREATEST(COALESCE(MAX(no), 0), COUNT(id)), NOW()
  FROM pos_purchases
  ON CONFLICT (seq_key) DO UPDATE SET
    last_val = GREATEST(doc_sequences.last_val, EXCLUDED.last_val),
    updated_at = NOW();

  -- Reset date-scoped vr_no & doc_no keys so next allocation re-seeds from restored MAX()
  DELETE FROM doc_sequences
  WHERE seq_key LIKE 'vr:%' OR seq_key LIKE 'doc:%';
END;
$$;

-- 5. Security & Audit Log Cleanup Helper (Safe to call from Cron or Maintenance)
CREATE OR REPLACE FUNCTION fn_cleanup_security_logs(p_audit_days INTEGER DEFAULT 180)
RETURNS TABLE(deleted_audits BIGINT, deleted_lockouts BIGINT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_audits BIGINT := 0;
  v_locks BIGINT := 0;
BEGIN
  DELETE FROM audit_logs
  WHERE created_at < NOW() - (GREATEST(30, COALESCE(p_audit_days, 180)) * INTERVAL '1 day');
  GET DIAGNOSTICS v_audits = ROW_COUNT;

  DELETE FROM login_attempts
  WHERE last_attempt_at < NOW() - INTERVAL '7 days';
  GET DIAGNOSTICS v_locks = ROW_COUNT;

  RETURN QUERY SELECT v_audits, v_locks;
END;
$$;

-- Update pg_cron schedule if extension is enabled
DO $cron_block$
BEGIN
  PERFORM cron.unschedule('purge-old-audit-logs');
EXCEPTION WHEN OTHERS THEN
  NULL;
END $cron_block$;

DO $cron_block2$
BEGIN
  PERFORM cron.schedule(
    'purge-old-audit-logs',
    '0 0 * * *',
    $$SELECT public.fn_cleanup_security_logs(180);$$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron schedule skipped (handled via API maintenance hook).';
END $cron_block2$;
