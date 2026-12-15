-- ==============================================================================
-- GOLDEN ERP SYSTEM - HARDENING, CONCURRENCY, SEARCH INDEXES & DOUBLE-ENTRY JOURNAL
-- File: supabase/migrations/0002_hardening_and_journal.sql
-- ==============================================================================

-- 1. Formalize app_role_permissions with RLS enabled (removes runtime DDL)
CREATE TABLE IF NOT EXISTS app_role_permissions (
  role_key TEXT PRIMARY KEY,
  pages_json TEXT NOT NULL,
  can_edit INTEGER NOT NULL DEFAULT 1,
  can_delete INTEGER NOT NULL DEFAULT 1,
  can_export INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT DEFAULT 'Admin',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE app_role_permissions ENABLE ROW LEVEL SECURITY;

-- 2. Atomic Document & Ledger Sequence Table (prevents concurrent duplicate vr_no/no)
CREATE TABLE IF NOT EXISTS doc_sequences (
  seq_key TEXT PRIMARY KEY,
  last_val BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
ALTER TABLE doc_sequences ENABLE ROW LEVEL SECURITY;

-- 3. Double-Entry Accounting Core (Journal Headers + Balanced Journal Lines)
CREATE TABLE IF NOT EXISTS journal_entries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_no TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  fy TEXT NOT NULL,
  source_book TEXT NOT NULL,
  source_uniqueid TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  created_by TEXT DEFAULT 'System',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_je_fy_date ON journal_entries(fy, entry_date);
CREATE INDEX IF NOT EXISTS idx_je_source_uid ON journal_entries(source_uniqueid);
ALTER TABLE journal_entries ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS journal_lines (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  journal_entry_id BIGINT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL DEFAULT 1,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT NOT NULL DEFAULT '',
  account_type TEXT NOT NULL DEFAULT 'EXPENSE',
  debit NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  memo TEXT DEFAULT '',
  CHECK (NOT (debit > 0 AND credit > 0))
);
CREATE INDEX IF NOT EXISTS idx_jl_entry ON journal_lines(journal_entry_id);
CREATE INDEX IF NOT EXISTS idx_jl_coa ON journal_lines(coa_id, account_code);
ALTER TABLE journal_lines ENABLE ROW LEVEL SECURITY;

-- 4. Fix Trigger Functions to Keep ledger_meta_stats.max_no Always Synchronized
CREATE OR REPLACE FUNCTION fn_sync_main_ledger_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_table TEXT := TG_TABLE_NAME;
  v_book_code TEXT := TG_ARGV[0];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.date IS NOT DISTINCT FROM NEW.date
       AND OLD.fy IS NOT DISTINCT FROM NEW.fy
       AND COALESCE(OLD.no, 0) = COALESCE(NEW.no, 0)
       AND COALESCE(OLD.coa_id, 0) = COALESCE(NEW.coa_id, 0)
       AND COALESCE(OLD.debit, 0) = COALESCE(NEW.debit, 0)
       AND COALESCE(OLD.credit, 0) = COALESCE(NEW.credit, 0) THEN
      RETURN NULL;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    UPDATE ledger_meta_stats
    SET total_rows = GREATEST(0, total_rows - 1),
        total_debit = ROUND(total_debit - COALESCE(OLD.debit, 0), 2),
        total_credit = ROUND(total_credit - COALESCE(OLD.credit, 0), 2),
        updated_at = NOW()
    WHERE table_name = v_table AND fy = OLD.fy;

    UPDATE daily_coa_summary
    SET tx_count = GREATEST(0, tx_count - 1),
        total_debit = ROUND(total_debit - COALESCE(OLD.debit, 0), 2),
        total_credit = ROUND(total_credit - COALESCE(OLD.credit, 0), 2),
        updated_at = NOW()
    WHERE date = OLD.date AND fy = OLD.fy AND book_code = v_book_code AND coa_id = COALESCE(OLD.coa_id, 0);

    DELETE FROM daily_coa_summary
    WHERE date = OLD.date AND fy = OLD.fy AND book_code = v_book_code AND coa_id = COALESCE(OLD.coa_id, 0) AND tx_count <= 0;
  END IF;

  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, max_no, updated_at)
    VALUES (v_table, NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), COALESCE(NEW.no, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      max_no = GREATEST(COALESCE(ledger_meta_stats.max_no, 0), COALESCE(NEW.no, 0)),
      updated_at = NOW();

    INSERT INTO daily_coa_summary (date, fy, book_code, coa_id, tx_count, total_debit, total_credit, updated_at)
    VALUES (NEW.date, NEW.fy, v_book_code, COALESCE(NEW.coa_id, 0), 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), NOW())
    ON CONFLICT (date, fy, book_code, coa_id) DO UPDATE SET
      tx_count = daily_coa_summary.tx_count + 1,
      total_debit = ROUND(daily_coa_summary.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(daily_coa_summary.total_credit + COALESCE(NEW.credit, 0), 2),
      updated_at = NOW();
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fn_sync_cashier_meta_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_table TEXT := TG_TABLE_NAME;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.fy IS NOT DISTINCT FROM NEW.fy
       AND COALESCE(OLD.no, 0) = COALESCE(NEW.no, 0)
       AND COALESCE(OLD.debit, 0) = COALESCE(NEW.debit, 0)
       AND COALESCE(OLD.credit, 0) = COALESCE(NEW.credit, 0) THEN
      RETURN NULL;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    UPDATE ledger_meta_stats
    SET total_rows = GREATEST(0, total_rows - 1),
        total_debit = ROUND(total_debit - COALESCE(OLD.debit, 0), 2),
        total_credit = ROUND(total_credit - COALESCE(OLD.credit, 0), 2),
        updated_at = NOW()
    WHERE table_name = v_table AND fy = OLD.fy;
  END IF;

  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, max_no, updated_at)
    VALUES (v_table, NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), COALESCE(NEW.no, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      max_no = GREATEST(COALESCE(ledger_meta_stats.max_no, 0), COALESCE(NEW.no, 0)),
      updated_at = NOW();
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fn_sync_student_money_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.fy IS NOT DISTINCT FROM NEW.fy
       AND COALESCE(OLD.no, 0) = COALESCE(NEW.no, 0)
       AND COALESCE(OLD.student_id, 0) = COALESCE(NEW.student_id, 0)
       AND COALESCE(OLD.debit, 0) = COALESCE(NEW.debit, 0)
       AND COALESCE(OLD.credit, 0) = COALESCE(NEW.credit, 0)
       AND COALESCE(OLD.fyid, '') = COALESCE(NEW.fyid, '')
       AND COALESCE(OLD.fyid_name, '') = COALESCE(NEW.fyid_name, '')
       AND COALESCE(OLD.class, '') = COALESCE(NEW.class, '') THEN
      RETURN NULL;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    UPDATE ledger_meta_stats
    SET total_rows = GREATEST(0, total_rows - 1),
        total_debit = ROUND(total_debit - CASE WHEN COALESCE(OLD.student_id, 0) > 0 THEN COALESCE(OLD.debit, 0) ELSE 0 END, 2),
        total_credit = ROUND(total_credit - CASE WHEN COALESCE(OLD.student_id, 0) > 0 THEN COALESCE(OLD.credit, 0) ELSE 0 END, 2),
        updated_at = NOW()
    WHERE table_name = 'student_money' AND fy = OLD.fy;

    IF COALESCE(OLD.student_id, 0) > 0 THEN
      UPDATE student_wallet_balances
      SET total_deposit  = ROUND(total_deposit - COALESCE(OLD.debit, 0), 2),
          total_withdraw = ROUND(total_withdraw - COALESCE(OLD.credit, 0), 2),
          net_balance    = ROUND(net_balance - COALESCE(OLD.debit, 0) + COALESCE(OLD.credit, 0), 2),
          tx_count       = GREATEST(0, tx_count - 1),
          updated_at     = NOW()
      WHERE fy = OLD.fy AND student_id = OLD.student_id;

      DELETE FROM student_wallet_balances
      WHERE fy = OLD.fy AND student_id = OLD.student_id AND tx_count <= 0;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, max_no, updated_at)
    VALUES (
      'student_money', NEW.fy, 1,
      CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.debit, 0) ELSE 0 END,
      CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.credit, 0) ELSE 0 END,
      COALESCE(NEW.no, 0),
      NOW()
    )
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.debit, 0) ELSE 0 END, 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.credit, 0) ELSE 0 END, 2),
      max_no = GREATEST(COALESCE(ledger_meta_stats.max_no, 0), COALESCE(NEW.no, 0)),
      updated_at = NOW();

    IF COALESCE(NEW.student_id, 0) > 0 THEN
      INSERT INTO student_wallet_balances (
        fy, student_id, fyid, fyid_name, class, total_deposit, total_withdraw, net_balance, tx_count, updated_at
      ) VALUES (
        NEW.fy, NEW.student_id, COALESCE(NEW.fyid, ''), COALESCE(NEW.fyid_name, ''), COALESCE(NEW.class, ''),
        ROUND(COALESCE(NEW.debit, 0), 2), ROUND(COALESCE(NEW.credit, 0), 2),
        ROUND(COALESCE(NEW.debit, 0) - COALESCE(NEW.credit, 0), 2), 1, NOW()
      )
      ON CONFLICT (fy, student_id) DO UPDATE SET
        fyid           = CASE WHEN COALESCE(NEW.fyid, '') <> '' THEN NEW.fyid ELSE student_wallet_balances.fyid END,
        fyid_name      = CASE WHEN COALESCE(NEW.fyid_name, '') <> '' THEN NEW.fyid_name ELSE student_wallet_balances.fyid_name END,
        class          = CASE WHEN COALESCE(NEW.class, '') <> '' THEN NEW.class ELSE student_wallet_balances.class END,
        total_deposit  = ROUND(student_wallet_balances.total_deposit + COALESCE(NEW.debit, 0), 2),
        total_withdraw = ROUND(student_wallet_balances.total_withdraw + COALESCE(NEW.credit, 0), 2),
        net_balance    = ROUND(student_wallet_balances.net_balance + COALESCE(NEW.debit, 0) - COALESCE(NEW.credit, 0), 2),
        tx_count       = student_wallet_balances.tx_count + 1,
        updated_at     = NOW();
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fn_sync_pm_cashier_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.fy IS NOT DISTINCT FROM NEW.fy
       AND COALESCE(OLD.no, 0) = COALESCE(NEW.no, 0)
       AND COALESCE(OLD.responsibility_person, '') = COALESCE(NEW.responsibility_person, '')
       AND COALESCE(OLD.debit, 0) = COALESCE(NEW.debit, 0)
       AND COALESCE(OLD.credit, 0) = COALESCE(NEW.credit, 0) THEN
      RETURN NULL;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    UPDATE ledger_meta_stats
    SET total_rows = GREATEST(0, total_rows - 1),
        total_debit = ROUND(total_debit - COALESCE(OLD.debit, 0), 2),
        total_credit = ROUND(total_credit - COALESCE(OLD.credit, 0), 2),
        updated_at = NOW()
    WHERE table_name = 'pm_cashier_book' AND fy = OLD.fy;

    UPDATE ledger_meta_stats
    SET total_rows = GREATEST(0, total_rows - 1),
        total_debit = ROUND(total_debit - COALESCE(OLD.debit, 0), 2),
        total_credit = ROUND(total_credit - COALESCE(OLD.credit, 0), 2),
        updated_at = NOW()
    WHERE table_name = ('pm_cashier_book:' || COALESCE(OLD.responsibility_person, '')) AND fy = OLD.fy;
  END IF;

  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, max_no, updated_at)
    VALUES ('pm_cashier_book', NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), COALESCE(NEW.no, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      max_no = GREATEST(COALESCE(ledger_meta_stats.max_no, 0), COALESCE(NEW.no, 0)),
      updated_at = NOW();

    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, max_no, updated_at)
    VALUES ('pm_cashier_book:' || COALESCE(NEW.responsibility_person, ''), NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), COALESCE(NEW.no, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      max_no = GREATEST(COALESCE(ledger_meta_stats.max_no, 0), COALESCE(NEW.no, 0)),
      updated_at = NOW();
  END IF;

  RETURN NULL;
END;
$$;

-- 5. Long-Term Search Performance Indexes (pg_trgm GIN across high-volume tables)
CREATE INDEX IF NOT EXISTS idx_student_trgm_search ON student USING GIN ((
  COALESCE(name,'') || ' ' || COALESCE(fyid,'') || ' ' || COALESCE(fyid_name,'') || ' ' ||
  COALESCE(class,'') || ' ' || COALESCE(phone_no,'') || ' ' || COALESCE(nfc_tag_id,'')
) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_bank_trgm_search ON bank USING GIN ((
  COALESCE(description,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(sub_category,'') || ' ' ||
  COALESCE(account_code,'') || ' ' || COALESCE(vr_no,'')
) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_cash_trgm_search ON cash USING GIN ((
  COALESCE(description,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(sub_category,'') || ' ' ||
  COALESCE(account_code,'') || ' ' || COALESCE(vr_no,'')
) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_office_trgm_search ON office USING GIN ((
  COALESCE(description,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(sub_category,'') || ' ' ||
  COALESCE(account_code,'') || ' ' || COALESCE(vr_no,'')
) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_kitchen_trgm_search ON kitchen USING GIN ((
  COALESCE(description,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(sub_category,'') || ' ' ||
  COALESCE(account_code,'') || ' ' || COALESCE(vr_no,'')
) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_payroll_trgm_search ON payroll USING GIN ((
  COALESCE(description,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(sub_category,'') || ' ' ||
  COALESCE(staff_id,'') || ' ' || COALESCE(account_code,'') || ' ' || COALESCE(vr_no,'')
) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_student_money_trgm_search ON student_money USING GIN ((
  COALESCE(fyid_name,'') || ' ' || COALESCE(fyid,'') || ' ' || COALESCE(class,'') || ' ' || COALESCE(remark,'')
) gin_trgm_ops);
