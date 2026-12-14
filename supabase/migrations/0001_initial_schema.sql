-- ==============================================================================
-- GOLDEN ERP SYSTEM - SUPABASE POSTGRESQL MASTER SCHEMA (V2.0)
-- File: supabase/migrations/0001_initial_schema.sql
-- ==============================================================================

-- Extensions (Trigram search for Burmese + English; pg_cron if available)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron extension skipped or managed via Supabase Dashboard.';
END $$;

-- ==============================================================================
-- MODULE 1: AUTHENTICATION, SECURITY & AUDIT TRAIL
-- ==============================================================================

CREATE TABLE IF NOT EXISTS users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Viewer',
  name TEXT,
  is_active SMALLINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS login_attempts (
  username TEXT PRIMARY KEY,
  fail_count INTEGER DEFAULT 0,
  locked_until TEXT,
  last_attempt_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username TEXT,
  role TEXT,
  action TEXT NOT NULL,
  record_id TEXT,
  detail TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_username ON audit_logs(username);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);

-- Starter Users (Plaintext auto-upgrades to PBKDF2 on first login — CHANGE PASSWORDS IMMEDIATELY via UI!)
INSERT INTO users (username, password_hash, role, name) VALUES
  ('Owner',           'Golden@2026', 'Owner',           'School Owner'),
  ('Admin',           'Golden@2026', 'Admin',           'System Admin'),
  ('Finance',         'Golden@2026', 'Finance',         'Finance Manager'),
  ('HR',              'Golden@2026', 'HR',              'HR Manager'),
  ('Accountant',      'Golden@2026', 'Accountant',      'Accountant'),
  ('Cashier',         'Golden@2026', 'Cashier',         'Cashier Operator'),
  ('Staff',           'Golden@2026', 'Staff',           'General Staff'),
  ('Viewer',          'Golden@2026', 'Viewer',          'Viewer'),
  ('canteen_admin',   'Golden@2026', 'canteen_admin',   'Canteen Manager'),
  ('canteen_cashier', 'Golden@2026', 'canteen_cashier', 'Canteen Cashier'),
  ('counter1',        'Golden@2026', 'counter1',        'Counter 1'),
  ('counter2',        'Golden@2026', 'counter2',        'Counter 2'),
  ('counter3',        'Golden@2026', 'counter3',        'Counter 3'),
  ('pm_cashier1',     'Golden@2026', 'pm_cashier1',     'PM Cashier 1'),
  ('pm_cashier2',     'Golden@2026', 'pm_cashier2',     'PM Cashier 2')
ON CONFLICT (username) DO NOTHING;


-- ==============================================================================
-- MODULE 2: CHART OF ACCOUNTS (COA — DYNAMIC CATEGORY & SUB-CATEGORY)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS coa_accounts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_code TEXT NOT NULL UNIQUE,
  account_type TEXT NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE', 'TRANSFER')),
  category TEXT NOT NULL,
  sub_category TEXT NOT NULL DEFAULT 'General',
  book_scope TEXT NOT NULL DEFAULT 'ALL',
  report_group TEXT NOT NULL DEFAULT '',
  is_pl_impact SMALLINT NOT NULL DEFAULT 1 CHECK (is_pl_impact IN (0, 1)),
  is_system_locked SMALLINT NOT NULL DEFAULT 0 CHECK (is_system_locked IN (0, 1)),
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by TEXT DEFAULT 'System',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_coa_unique_cat_sub
  ON coa_accounts (LOWER(TRIM(account_type)), LOWER(TRIM(category)), LOWER(TRIM(sub_category)));
CREATE INDEX IF NOT EXISTS idx_coa_scope_active
  ON coa_accounts (is_active, account_type, category);

INSERT INTO coa_accounts
  (account_code, account_type, category, sub_category, book_scope, report_group, is_pl_impact, is_system_locked)
VALUES
  -- 1xxx ASSETS
  ('1101', 'ASSET', 'Adv Capital Snack Shop', 'General',                  'OFFICE',    'ADV_SNACK',   0, 1),
  ('1102', 'ASSET', 'Advance Uniform',        'General',                  'OFFICE',    'ADV_UNIFORM', 0, 1),
  ('1103', 'ASSET', 'Adv / Ref',              'Staff & Prior Advance',    'OFFICE',    'ADV_OTHER',   0, 0),

  -- 2xxx LIABILITIES
  ('2101', 'LIABILITY', 'Bank Loan',          'General',                  'BANK',           'BANK_LOAN',        0, 1),
  ('2102', 'LIABILITY', 'Cash Loan',          'General',                  'CASH',           'CASH_LOAN',        0, 1),
  ('2103', 'LIABILITY', 'Liabilities',        'Payables',                 'OFFICE,KITCHEN', 'OFFICE_LIABILITY', 0, 1),
  ('2104', 'LIABILITY', 'Unpaid Bonus',       'Staff Bonus Accrual',      'PAYROLL',        'HR_BONUS',         0, 1),
  ('2105', 'LIABILITY', 'Unpaid Fund',        'Staff Fund Accrual',       'PAYROLL',        'HR_FUND',          0, 1),

  -- 3xxx EQUITY & CAPITAL
  ('3101', 'EQUITY', 'Opening',               'Opening Balance',          'ALL',       'OPENING',   0, 1),
  ('3102', 'EQUITY', 'Closing',               'Closing Balance',          'ALL',       'CLOSING',   0, 1),
  ('3201', 'EQUITY', 'Drawing Account 1',     'Owner Drawing 1',          'OFFICE',    'DRAWING_1', 0, 1),
  ('3202', 'EQUITY', 'Drawing Account 2',     'Owner Drawing 2',          'OFFICE',    'DRAWING_2', 0, 1),

  -- 4xxx REVENUE
  ('4101', 'REVENUE', 'Boarder',              'Registration',             'INCOME',    'TUITION_REV', 1, 1),
  ('4102', 'REVENUE', 'Boarder',              'Services',                 'INCOME',    'TUITION_REV', 1, 1),
  ('4103', 'REVENUE', 'Boarder',              'Ferry',                    'INCOME',    'TUITION_REV', 1, 1),
  ('4104', 'REVENUE', 'Boarder',              'Night Study Fees',         'INCOME',    'TUITION_REV', 1, 1),
  ('4105', 'REVENUE', 'Boarder',              'Others',                   'INCOME',    'TUITION_REV', 1, 0),
  ('4111', 'REVENUE', 'Semi Boarder',         'Registration',             'INCOME',    'TUITION_REV', 1, 1),
  ('4112', 'REVENUE', 'Semi Boarder',         'Services',                 'INCOME',    'TUITION_REV', 1, 1),
  ('4113', 'REVENUE', 'Semi Boarder',         'Ferry',                    'INCOME',    'TUITION_REV', 1, 1),
  ('4114', 'REVENUE', 'Semi Boarder',         'Night Study Fees',         'INCOME',    'TUITION_REV', 1, 1),
  ('4115', 'REVENUE', 'Semi Boarder',         'Others',                   'INCOME',    'TUITION_REV', 1, 0),
  ('4121', 'REVENUE', 'Day Student',          'Registration',             'INCOME',    'TUITION_REV', 1, 1),
  ('4122', 'REVENUE', 'Day Student',          'Services',                 'INCOME',    'TUITION_REV', 1, 1),
  ('4123', 'REVENUE', 'Day Student',          'Ferry',                    'INCOME',    'TUITION_REV', 1, 1),
  ('4124', 'REVENUE', 'Day Student',          'Night Study Fees',         'INCOME',    'TUITION_REV', 1, 1),
  ('4125', 'REVENUE', 'Day Student',          'Others',                   'INCOME',    'TUITION_REV', 1, 0),
  ('4131', 'REVENUE', 'Others',               'Registration',             'INCOME',    'TUITION_REV', 1, 0),
  ('4132', 'REVENUE', 'Others',               'Services',                 'INCOME',    'TUITION_REV', 1, 0),
  ('4133', 'REVENUE', 'Others',               'Ferry',                    'INCOME',    'TUITION_REV', 1, 0),
  ('4134', 'REVENUE', 'Others',               'Night Study Fees',         'INCOME',    'TUITION_REV', 1, 0),
  ('4135', 'REVENUE', 'Others',               'Others',                   'INCOME',    'TUITION_REV', 1, 0),

  ('4201', 'REVENUE', 'Uniform Profit',       'Uniform Sales Profit',     'BANK,CASH', 'UNIFORM_PROFIT', 1, 1),
  ('4301', 'REVENUE', 'Other Income',         'General Other Income',     'BANK,CASH', 'OTHER_INCOME',   1, 0),
  ('4302', 'REVENUE', 'Bank Interest',        'Payroll Bank Interest',    'PAYROLL',   'HR_INTEREST',    1, 1),
  ('4303', 'REVENUE', 'Income',               'Direct Book Income',       'ALL',       'OTHER_INCOME',   1, 0),

  -- 5xxx EXPENSES
  ('5101', 'EXPENSE', 'Full Time Salary',     'Monthly Salary',           'PAYROLL',   'PAYROLL_FT_SAL', 1, 1),
  ('5102', 'EXPENSE', 'Part Time Salary',     'Monthly Salary',           'PAYROLL',   'PAYROLL_PT_SAL', 1, 1),
  ('5103', 'EXPENSE', 'Full Time Bonus',      'Bonus Payout',             'PAYROLL',   'PAYROLL_FT_BON', 1, 1),
  ('5104', 'EXPENSE', 'Full Time Fund',       'Fund Payout',              'PAYROLL',   'PAYROLL_FT_FND', 1, 1),
  ('5105', 'EXPENSE', 'HR Staff Benefit',     'Staff Benefit',            'OFFICE',    'OFFICE_BENEFIT', 1, 0),
  ('5106', 'EXPENSE', 'Other',                'Other Payroll Exp',        'PAYROLL',   'HR_OTHER',       1, 0),

  ('5201', 'EXPENSE', 'Rice & Oil',           'General',                  'KITCHEN',   'KIT_RICE',   1, 0),
  ('5202', 'EXPENSE', 'Fish & Meat',          'Fish & Poultry',           'KITCHEN',   'KIT_MEAT',   1, 0),
  ('5203', 'EXPENSE', 'Fish & Meat',          'Eggs',                     'KITCHEN',   'KIT_MEAT',   1, 0),
  ('5204', 'EXPENSE', 'Vegetables',           'Beans & Vegetables',       'KITCHEN',   'KIT_VEG',    1, 0),
  ('5205', 'EXPENSE', 'Others',               'Dry Goods & Spices',       'KITCHEN',   'KIT_OTHERS', 1, 0),
  ('5206', 'EXPENSE', 'Home 1 Exp',           'General',                  'KITCHEN',   'KIT_HOME1',  1, 0),
  ('5207', 'EXPENSE', 'Home 2 Exp',           'General',                  'KITCHEN',   'KIT_HOME2',  1, 0),

  ('5301', 'EXPENSE', 'Admin Exp',            'General Admin',            'OFFICE',    'OFFICE_ADMIN', 1, 0),
  ('5302', 'EXPENSE', 'Admin Exp',            'Teacher Snacks & Welfare', 'OFFICE',    'OFFICE_ADMIN', 1, 0),
  ('5303', 'EXPENSE', 'Admin Exp',            'Electrical & Hardware',    'OFFICE',    'OFFICE_ADMIN', 1, 0),
  ('5304', 'EXPENSE', 'Admin Exp',            'Repairs & Maintenance',    'OFFICE',    'OFFICE_ADMIN', 1, 0),
  ('5305', 'EXPENSE', 'Admin Exp',            'Home-1 Expenses',          'OFFICE',    'OFFICE_ADMIN', 1, 0),
  ('5401', 'EXPENSE', 'Vehicle Related Exp',  'Fuel (Diesel / Petrol)',   'OFFICE',    'OFFICE_VEHICLE', 1, 0),
  ('5402', 'EXPENSE', 'Vehicle Related Exp',  'Repair & Maintenance',     'OFFICE',    'OFFICE_VEHICLE', 1, 0),
  ('5403', 'EXPENSE', 'Ferry Payment',        'General',                  'OFFICE',    'OFFICE_FERRY',   1, 0),
  ('5501', 'EXPENSE', 'Construction',         'Labor & Materials',        'OFFICE',    'OFFICE_CONST',   1, 0),
  ('5502', 'EXPENSE', 'Assets Materials',     'Equipment & Materials',    'OFFICE',    'OFFICE_ASSETS',  1, 0),
  ('5601', 'EXPENSE', 'Donation & Social',    'Donations & Welfare',      'OFFICE',    'OFFICE_DONATION', 1, 0),
  ('5602', 'EXPENSE', 'Bank Fees',            'Bank Charges',             'BANK',      'BANK_FEES',       1, 0),
  ('5603', 'EXPENSE', 'Expense',              'General Expense',          'BANK,CASH', 'GENERAL_EXP',     1, 0),
  ('5701', 'EXPENSE', 'Student Refund',       'Tuition Refund',           'OFFICE',    'STUDENT_REFUND',  1, 1),

  -- 9xxx INTERNAL TRANSFERS & CLEARING
  ('9001', 'TRANSFER', 'Transfer',            'Inter-Book Transfer',      'ALL',       'INTERNAL_TRANSFER',      0, 1),
  ('9002', 'TRANSFER', 'Student Income',      'Daily Income Rollup',      'BANK,CASH', 'DAILY_INCOME_CLEARING',  0, 1),
  ('9003', 'TRANSFER', 'Student Refund',      'Income Refund Clearing',   'BANK,CASH', 'INCOME_REFUND_CLEARING', 0, 1),
  ('9004', 'TRANSFER', 'Income Uniform',      'Cashier Uniform Mirror',   'CASHIER',   'CASHIER_MIRROR',         0, 1)
ON CONFLICT (account_code) DO NOTHING;


-- ==============================================================================
-- MODULE 3: MAIN FINANCIAL & EXPENSE BOOKS (NUMERIC(15,2) PRECISION)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS bank (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'Income',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Bank',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Main Bank Book',
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_bank_fy_date ON bank(fy, date);
CREATE INDEX IF NOT EXISTS idx_bank_fy_no_id ON bank(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_bank_date_vrno ON bank(date, vr_no);
CREATE INDEX IF NOT EXISTS idx_bank_coa ON bank(coa_id);

CREATE TABLE IF NOT EXISTS cash (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'Income',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Main Cash Book',
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_cash_fy_date ON cash(fy, date);
CREATE INDEX IF NOT EXISTS idx_cash_fy_no_id ON cash(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_cash_date_vrno ON cash(date, vr_no);
CREATE INDEX IF NOT EXISTS idx_cash_coa ON cash(coa_id);

CREATE TABLE IF NOT EXISTS office (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'Admin Exp',
  sub_category TEXT DEFAULT '',
  description TEXT,
  unit NUMERIC(15,2) DEFAULT 0,
  unit_price NUMERIC(15,2) DEFAULT 0,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  liabilities NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Office Exp Book',
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_office_fy_date ON office(fy, date);
CREATE INDEX IF NOT EXISTS idx_office_fy_no_id ON office(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_office_date_vrno ON office(date, vr_no);
CREATE INDEX IF NOT EXISTS idx_office_coa ON office(coa_id);

CREATE TABLE IF NOT EXISTS kitchen (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'Others',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Kitchen Exp Book',
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_kitchen_fy_date ON kitchen(fy, date);
CREATE INDEX IF NOT EXISTS idx_kitchen_fy_no_id ON kitchen(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_kitchen_date_vrno ON kitchen(date, vr_no);
CREATE INDEX IF NOT EXISTS idx_kitchen_coa ON kitchen(coa_id);

CREATE TABLE IF NOT EXISTS payroll (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'Full Time Salary',
  sub_category TEXT DEFAULT '',
  staff_id TEXT DEFAULT 'Normal',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  unpaid_bonus NUMERIC(15,2) DEFAULT 0,
  unpaid_fund NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'HR Payroll Exp Book',
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_payroll_fy_date ON payroll(fy, date);
CREATE INDEX IF NOT EXISTS idx_payroll_fy_no_id ON payroll(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_payroll_date_vrno ON payroll(date, vr_no);
CREATE INDEX IF NOT EXISTS idx_payroll_staff_id ON payroll(staff_id);
CREATE INDEX IF NOT EXISTS idx_payroll_coa ON payroll(coa_id);


-- ==============================================================================
-- MODULE 4: CASHIER SUB-LEDGERS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS ca_bank (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  responsibility_person TEXT DEFAULT '',
  category TEXT DEFAULT 'Income',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Bank',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Cashier Bank Book',
  created_by TEXT DEFAULT 'Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ca_bank_fy_date ON ca_bank(fy, date);
CREATE INDEX IF NOT EXISTS idx_ca_bank_fy_no_id ON ca_bank(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ca_bank_date_vrno ON ca_bank(date, vr_no);

CREATE TABLE IF NOT EXISTS ca_cash (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  responsibility_person TEXT DEFAULT '',
  category TEXT DEFAULT 'Income',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Cashier Cash Book',
  created_by TEXT DEFAULT 'Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ca_cash_fy_date ON ca_cash(fy, date);
CREATE INDEX IF NOT EXISTS idx_ca_cash_fy_no_id ON ca_cash(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ca_cash_date_vrno ON ca_cash(date, vr_no);

CREATE TABLE IF NOT EXISTS ca_office (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  responsibility_person TEXT DEFAULT '',
  category TEXT DEFAULT 'Admin Exp',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Cashier Office Book',
  created_by TEXT DEFAULT 'Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ca_office_fy_date ON ca_office(fy, date);
CREATE INDEX IF NOT EXISTS idx_ca_office_fy_no_id ON ca_office(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ca_office_date_vrno ON ca_office(date, vr_no);

CREATE TABLE IF NOT EXISTS ca_kitchen (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  responsibility_person TEXT DEFAULT '',
  category TEXT DEFAULT 'Others',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Cashier Kitchen Book',
  created_by TEXT DEFAULT 'Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ca_kitchen_fy_date ON ca_kitchen(fy, date);
CREATE INDEX IF NOT EXISTS idx_ca_kitchen_fy_no_id ON ca_kitchen(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ca_kitchen_date_vrno ON ca_kitchen(date, vr_no);

CREATE TABLE IF NOT EXISTS ca_payroll (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  responsibility_person TEXT DEFAULT '',
  category TEXT DEFAULT 'Full Time Salary',
  sub_category TEXT DEFAULT '',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  transfer TEXT DEFAULT '',
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  book_name TEXT DEFAULT 'Cashier Payroll Book',
  created_by TEXT DEFAULT 'Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT '',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ca_payroll_fy_date ON ca_payroll(fy, date);
CREATE INDEX IF NOT EXISTS idx_ca_payroll_fy_no_id ON ca_payroll(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_ca_payroll_date_vrno ON ca_payroll(date, vr_no);


-- ==============================================================================
-- MODULE 5: STUDENT MASTER, TUITION INCOME, PROMOTION & UNIFORM
-- ==============================================================================

CREATE TABLE IF NOT EXISTS student (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  stu_status TEXT DEFAULT 'New Student',
  date TEXT NOT NULL,
  fy TEXT DEFAULT '2026-2027',
  student_id INTEGER,
  fyid TEXT,
  name TEXT NOT NULL,
  fyid_name TEXT,
  class TEXT,
  category TEXT DEFAULT 'Boarder',
  promo TEXT DEFAULT 'Original price',
  transfer_date TEXT DEFAULT '',
  status TEXT DEFAULT 'Active',
  gender TEXT DEFAULT 'Male',
  nfc_tag_id TEXT,
  parents_name TEXT,
  phone_no TEXT,
  address TEXT,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_student_student_id ON student(student_id);
CREATE INDEX IF NOT EXISTS idx_student_fyid ON student(fyid);
CREATE INDEX IF NOT EXISTS idx_student_nfc ON student(nfc_tag_id);
CREATE INDEX IF NOT EXISTS idx_student_fy_status ON student(fy, status);
CREATE INDEX IF NOT EXISTS idx_student_dash_active ON student(fy, status, transfer_date);
CREATE INDEX IF NOT EXISTS idx_student_fy_no_id ON student(fy, no DESC, id DESC);

CREATE TABLE IF NOT EXISTS income (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  effect_date TEXT,
  date TEXT NOT NULL,
  fy TEXT DEFAULT 'FY 2026-2027',
  student_id INTEGER,
  fyid TEXT,
  fyid_name TEXT,
  class TEXT,
  category TEXT DEFAULT 'Boarder',
  sub_category TEXT DEFAULT 'Registration',
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  aut_amount NUMERIC(15,2) DEFAULT 0,
  promo TEXT DEFAULT 'Original price',
  my TEXT,
  vr_no TEXT,
  remark TEXT,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  coa_id INTEGER DEFAULT 0,
  account_code TEXT DEFAULT '',
  account_type TEXT DEFAULT 'REVENUE',
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_income_date ON income(date);
CREATE INDEX IF NOT EXISTS idx_income_fy_date ON income(fy, date);
CREATE INDEX IF NOT EXISTS idx_income_student_id ON income(student_id);
CREATE INDEX IF NOT EXISTS idx_income_fy_no_id ON income(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_income_no_id ON income(no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_income_fy_student ON income(fy, student_id, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_income_fy_vrno ON income(fy, vr_no);
CREATE INDEX IF NOT EXISTS idx_income_fy_fyid ON income(fy, fyid);
CREATE INDEX IF NOT EXISTS idx_income_date_vrno ON income(date, vr_no);
CREATE INDEX IF NOT EXISTS idx_income_vrno ON income(vr_no);
CREATE INDEX IF NOT EXISTS idx_income_fyid ON income(fyid);
CREATE INDEX IF NOT EXISTS idx_income_coa ON income(coa_id);

-- PostgreSQL pg_trgm GIN Index (Replaces SQLite FTS5 Trigram for Burmese & English ILIKE)
CREATE INDEX IF NOT EXISTS idx_income_trgm_search ON income USING GIN ((
  COALESCE(fyid_name,'') || ' ' || COALESCE(fyid,'') || ' ' || COALESCE(student_id::TEXT,'') || ' ' ||
  COALESCE(sub_category,'') || ' ' || COALESCE(category,'') || ' ' || COALESCE(class,'') || ' ' ||
  COALESCE(vr_no,'') || ' ' || COALESCE(remark,'')
) gin_trgm_ops);

CREATE TABLE IF NOT EXISTS promotion (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  fy TEXT DEFAULT '2026-2027',
  class TEXT,
  category TEXT,
  registration NUMERIC(15,2) DEFAULT 0,
  original_price NUMERIC(15,2) DEFAULT 0,
  pro_a NUMERIC(15,2) DEFAULT 0,
  pro_b NUMERIC(15,2) DEFAULT 0,
  pro_c NUMERIC(15,2) DEFAULT 0,
  pro_d NUMERIC(15,2) DEFAULT 0,
  pro_e NUMERIC(15,2) DEFAULT 0,
  half_scholar NUMERIC(15,2) DEFAULT 0,
  full_scholar NUMERIC(15,2) DEFAULT 0,
  remark TEXT,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_promotion_fy_class_cat ON promotion(fy, class, category);

CREATE TABLE IF NOT EXISTS uniform_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  product_id TEXT,
  product_name TEXT NOT NULL,
  type TEXT,
  size TEXT,
  opening_stock NUMERIC(15,2) DEFAULT 0,
  unit_price NUMERIC(15,2) DEFAULT 0,
  total_amount NUMERIC(15,2) DEFAULT 0,
  selling_price NUMERIC(15,2) DEFAULT 0,
  profit_amount NUMERIC(15,2) DEFAULT 0,
  selling_unit NUMERIC(15,2) DEFAULT 0,
  current_qty NUMERIC(15,2) DEFAULT 0,
  total_stock_value NUMERIC(15,2) DEFAULT 0,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_uniform_product_id ON uniform_ledger(product_id);


-- ==============================================================================
-- MODULE 6: HR & STAFF DIRECTORY
-- ==============================================================================

CREATE TABLE IF NOT EXISTS staff_fulltime (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  join_date TEXT NOT NULL,
  category TEXT DEFAULT 'Full Time',
  staff_id INTEGER,
  name TEXT NOT NULL,
  staff_idname TEXT,
  education TEXT,
  position TEXT,
  salary_grade TEXT DEFAULT 'Non',
  working_days NUMERIC(10,2) DEFAULT 26,
  basic_amt NUMERIC(15,2) DEFAULT 0,
  extra_amt NUMERIC(15,2) DEFAULT 0,
  total_salary NUMERIC(15,2) DEFAULT 0,
  bonus NUMERIC(15,2) DEFAULT 0,
  fund NUMERIC(15,2) DEFAULT 0,
  total_net_amt NUMERIC(15,2) DEFAULT 0,
  resigned_date TEXT DEFAULT '',
  status TEXT DEFAULT 'Active',
  gender TEXT DEFAULT 'Male',
  nrc_no TEXT,
  bank_account TEXT,
  phone_no TEXT,
  email TEXT,
  fund_date TEXT,
  unpaid_bonus NUMERIC(15,2) DEFAULT 0,
  unpaid_fund NUMERIC(15,2) DEFAULT 0,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_staff_ft_staff_id ON staff_fulltime(staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_ft_status ON staff_fulltime(status);
CREATE INDEX IF NOT EXISTS idx_staff_ft_active ON staff_fulltime(status, resigned_date);

CREATE TABLE IF NOT EXISTS staff_parttime (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  join_date TEXT NOT NULL,
  category TEXT DEFAULT 'Part Time',
  staff_id INTEGER,
  name TEXT NOT NULL,
  staff_idname TEXT,
  education TEXT,
  position TEXT,
  total_salary NUMERIC(15,2) DEFAULT 0,
  total_net_amt NUMERIC(15,2) DEFAULT 0,
  resigned_date TEXT DEFAULT '',
  status TEXT DEFAULT 'Active',
  gender TEXT DEFAULT 'Male',
  nrc_no TEXT,
  bank_account TEXT,
  phone_no TEXT,
  email TEXT,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_staff_pt_staff_id ON staff_parttime(staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_pt_active ON staff_parttime(status, resigned_date);

CREATE TABLE IF NOT EXISTS salary_grade_matrix (
  id INTEGER PRIMARY KEY,
  grade_a NUMERIC(15,2) DEFAULT 0,
  grade_b NUMERIC(15,2) DEFAULT 0,
  grade_c NUMERIC(15,2) DEFAULT 0,
  grade_d NUMERIC(15,2) DEFAULT 0,
  grade_e NUMERIC(15,2) DEFAULT 0,
  grade_f NUMERIC(15,2) DEFAULT 0,
  grade_g NUMERIC(15,2) DEFAULT 0,
  grade_h NUMERIC(15,2) DEFAULT 0,
  grade_i NUMERIC(15,2) DEFAULT 0,
  grade_j NUMERIC(15,2) DEFAULT 0,
  grade_k NUMERIC(15,2) DEFAULT 0,
  grade_l NUMERIC(15,2) DEFAULT 0,
  bonus_rate NUMERIC(15,2) DEFAULT 0,
  fund_rate NUMERIC(10,4) DEFAULT 0.05,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO salary_grade_matrix (
  id, grade_a, grade_b, grade_c, grade_d, grade_e, grade_f, grade_g, grade_h,
  grade_i, grade_j, grade_k, grade_l, bonus_rate, fund_rate, updated_at
) VALUES (
  1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.05, NOW()
) ON CONFLICT (id) DO NOTHING;


-- ==============================================================================
-- MODULE 7: SPMMS (STUDENT POCKET MONEY & PM CASHIERS)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS student_money (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  fy TEXT DEFAULT '2026-2027',
  student_id INTEGER,
  fyid TEXT,
  fyid_name TEXT,
  class TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  remark TEXT,
  created_by TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_student_money_fy_date ON student_money(fy, date);
CREATE INDEX IF NOT EXISTS idx_student_money_student_id ON student_money(student_id, date);
CREATE INDEX IF NOT EXISTS idx_sm_fy_student ON student_money(fy, student_id);
CREATE INDEX IF NOT EXISTS idx_sm_fy_no_id ON student_money(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_sm_fy_stu_no_id ON student_money(fy, student_id, no ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_sm_fy_stu_no_desc ON student_money(fy, student_id, no DESC, id DESC);

CREATE TABLE IF NOT EXISTS pm_cashier_book (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  responsibility_person TEXT DEFAULT '',
  category TEXT DEFAULT 'Float Receive',
  description TEXT,
  method TEXT DEFAULT 'Cash',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  created_by TEXT DEFAULT 'PM Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_pm_cashier_fy_date ON pm_cashier_book(fy, date);
CREATE INDEX IF NOT EXISTS idx_pm_cashier_resp_date ON pm_cashier_book(responsibility_person, date);
CREATE INDEX IF NOT EXISTS idx_pm_fy_no_id ON pm_cashier_book(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_pm_fy_resp_no_id ON pm_cashier_book(fy, responsibility_person, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_pm_date_vrno ON pm_cashier_book(date, vr_no);

CREATE TABLE IF NOT EXISTS student_wallet_balances (
  fy TEXT NOT NULL,
  student_id INTEGER NOT NULL,
  fyid TEXT DEFAULT '',
  fyid_name TEXT DEFAULT '',
  class TEXT DEFAULT '',
  total_deposit NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_withdraw NUMERIC(15,2) NOT NULL DEFAULT 0,
  net_balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (fy, student_id)
);
CREATE INDEX IF NOT EXISTS idx_swb_fy_bal ON student_wallet_balances(fy, net_balance DESC, student_id ASC);


-- ==============================================================================
-- MODULE 8: CANTEEN POS CORE, INVENTORY, SALES & SETTLEMENTS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS pos_cash_book (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'POS Sales',
  description TEXT,
  method TEXT DEFAULT 'Cash' CHECK (method IN ('Cash', 'Bank')),
  debit NUMERIC(15,2) DEFAULT 0 CHECK (debit >= 0),
  credit NUMERIC(15,2) DEFAULT 0 CHECK (credit >= 0),
  balances NUMERIC(15,2) DEFAULT 0,
  ref TEXT DEFAULT '',
  ref_no TEXT DEFAULT '',
  surplus_deficit NUMERIC(15,2) DEFAULT 0,
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  created_by TEXT DEFAULT 'Cashier',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_pos_cb_date ON pos_cash_book(date);
CREATE INDEX IF NOT EXISTS idx_pos_cb_fy_date ON pos_cash_book(fy, date);
CREATE INDEX IF NOT EXISTS idx_pos_cb_method_date ON pos_cash_book(method, date);

CREATE TABLE IF NOT EXISTS pos_items_master (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  barcode TEXT UNIQUE NOT NULL,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Snack',
  cost_price NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
  markup_percent NUMERIC(10,2) NOT NULL DEFAULT 8 CHECK (markup_percent >= 0),
  selling_price NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  wholesale_markup NUMERIC(10,2) NOT NULL DEFAULT 5 CHECK (wholesale_markup >= 0),
  wholesale_price NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
  current_stock NUMERIC(15,2) NOT NULL DEFAULT 0,
  surplus_stock NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (surplus_stock >= 0),
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pos_items_barcode ON pos_items_master(barcode);
CREATE INDEX IF NOT EXISTS idx_pos_items_active ON pos_items_master(is_active);

CREATE TABLE IF NOT EXISTS pos_suppliers (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_name TEXT UNIQUE NOT NULL,
  shop_name TEXT DEFAULT '',
  contact_person TEXT,
  phone_no TEXT,
  address TEXT,
  is_active SMALLINT NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pos_purchases (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  purchase_no TEXT UNIQUE NOT NULL,
  voucher_no TEXT DEFAULT '',
  vr_no TEXT DEFAULT '',
  ref TEXT DEFAULT '',
  ref_no TEXT DEFAULT '',
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'Cash',
  supplier_id BIGINT REFERENCES pos_suppliers(id) ON DELETE SET NULL,
  supplier_name TEXT DEFAULT '',
  shop_name TEXT DEFAULT '',
  phone_no TEXT DEFAULT '',
  address TEXT DEFAULT '',
  category TEXT DEFAULT 'Snack',
  item_barcode TEXT NOT NULL,
  item_name TEXT DEFAULT '',
  qty NUMERIC(15,2) NOT NULL CHECK (qty > 0),
  cost_price NUMERIC(15,2) NOT NULL CHECK (cost_price >= 0),
  markup_percent NUMERIC(10,2) NOT NULL DEFAULT 8,
  selling_price NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  wholesale_markup NUMERIC(10,2) NOT NULL DEFAULT 5,
  wholesale_price NUMERIC(15,2) NOT NULL DEFAULT 0 CHECK (wholesale_price >= 0),
  total_cost NUMERIC(15,2) NOT NULL CHECK (total_cost >= 0),
  voucher_amount NUMERIC(15,2) DEFAULT 0,
  actual_voucher_amount NUMERIC(15,2) DEFAULT 0,
  surplus_deficit NUMERIC(15,2) DEFAULT 0,
  remark TEXT,
  created_by TEXT NOT NULL DEFAULT 'Admin',
  uniqueid TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pos_purchases_date ON pos_purchases(date);
CREATE INDEX IF NOT EXISTS idx_pos_purchases_barcode ON pos_purchases(item_barcode);
CREATE INDEX IF NOT EXISTS idx_pos_purchases_voucher ON pos_purchases(voucher_no);

CREATE TABLE IF NOT EXISTS pos_sales_orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  invoice_no TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('Cash', 'Student Pocket Money')),
  student_id INTEGER,
  total_amount NUMERIC(15,2) NOT NULL CHECK (total_amount >= 0),
  total_cost NUMERIC(15,2) NOT NULL CHECK (total_cost >= 0),
  net_profit NUMERIC(15,2) NOT NULL,
  items_summary TEXT NOT NULL,
  canteen_vr_no TEXT,
  uniqueid TEXT UNIQUE NOT NULL,
  created_by TEXT NOT NULL DEFAULT 'Cashier',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pos_sales_date ON pos_sales_orders(date);
CREATE INDEX IF NOT EXISTS idx_pos_sales_stu_date ON pos_sales_orders(student_id, date);
CREATE INDEX IF NOT EXISTS idx_pos_sales_uniqueid ON pos_sales_orders(uniqueid);
CREATE INDEX IF NOT EXISTS idx_pos_orders_snap ON pos_sales_orders(date, payment_method, student_id);

CREATE TABLE IF NOT EXISTS canteen_book (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  no INTEGER DEFAULT 1,
  date TEXT NOT NULL,
  category TEXT DEFAULT 'POS Sales',
  description TEXT,
  method TEXT DEFAULT 'Transfer',
  debit NUMERIC(15,2) DEFAULT 0,
  credit NUMERIC(15,2) DEFAULT 0,
  balances NUMERIC(15,2) DEFAULT 0,
  vr_no TEXT,
  my TEXT,
  fy TEXT DEFAULT 'FY 2026-2027',
  created_by TEXT DEFAULT 'System',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  uniqueid TEXT UNIQUE,
  is_locked SMALLINT DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_canteen_book_fy_date ON canteen_book(fy, date);
CREATE INDEX IF NOT EXISTS idx_canteen_fy_no_id ON canteen_book(fy, no DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_canteen_date_vrno ON canteen_book(date, vr_no);

CREATE TABLE IF NOT EXISTS canteen_settlements (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  settlement_no TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL,
  settlement_type TEXT NOT NULL DEFAULT 'Evening Cash Out',
  total_sales_amount NUMERIC(15,2) NOT NULL CHECK (total_sales_amount >= 0),
  pocket_money_share NUMERIC(15,2) NOT NULL CHECK (pocket_money_share >= 0),
  cash_sales_share NUMERIC(15,2) NOT NULL CHECK (cash_sales_share >= 0),
  net_payout_amount NUMERIC(15,2) NOT NULL CHECK (net_payout_amount >= 0),
  handed_over_by TEXT NOT NULL,
  received_by TEXT NOT NULL,
  remark TEXT,
  uniqueid TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_canteen_settle_date ON canteen_settlements(date);
CREATE INDEX IF NOT EXISTS idx_canteen_settle_uid ON canteen_settlements(uniqueid);

CREATE TABLE IF NOT EXISTS canteen_day_closures (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  date TEXT UNIQUE NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_by TEXT NOT NULL,
  total_sales NUMERIC(15,2) NOT NULL DEFAULT 0,
  cash_sales NUMERIC(15,2) NOT NULL DEFAULT 0,
  wallet_sales NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_orders INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'CLOSED',
  remark TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_canteen_closure_date ON canteen_day_closures(date);

CREATE TABLE IF NOT EXISTS pos_waste_records (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  waste_no TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL,
  reason TEXT NOT NULL,
  total_loss_cost NUMERIC(15,2) NOT NULL CHECK (total_loss_cost >= 0),
  total_items_qty NUMERIC(15,2) NOT NULL CHECK (total_items_qty > 0),
  items_summary TEXT NOT NULL,
  items_json TEXT,
  remark TEXT,
  reported_by TEXT NOT NULL DEFAULT 'Cashier',
  uniqueid TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pos_waste_date ON pos_waste_records(date);

CREATE TABLE IF NOT EXISTS pos_surplus_records (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  surplus_no TEXT UNIQUE NOT NULL,
  date TEXT NOT NULL,
  reason TEXT NOT NULL,
  total_surplus_value NUMERIC(15,2) NOT NULL CHECK (total_surplus_value >= 0),
  total_items_qty NUMERIC(15,2) NOT NULL CHECK (total_items_qty > 0),
  items_summary TEXT NOT NULL,
  items_json TEXT,
  remark TEXT,
  reported_by TEXT NOT NULL DEFAULT 'Cashier',
  uniqueid TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pos_surplus_date ON pos_surplus_records(date);

CREATE TABLE IF NOT EXISTS pos_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO pos_settings (setting_key, setting_value, description)
VALUES ('daily_spending_cap', '10000', 'Daily Student Spending Cap (MMK)')
ON CONFLICT (setting_key) DO NOTHING;


-- ==============================================================================
-- MODULE 9: MATERIALIZED SUMMARY TABLES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS ledger_meta_stats (
  table_name TEXT NOT NULL,
  fy TEXT NOT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0,
  total_debit NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_credit NUMERIC(15,2) NOT NULL DEFAULT 0,
  last_balance NUMERIC(15,2) NOT NULL DEFAULT 0,
  max_no INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (table_name, fy)
);

CREATE TABLE IF NOT EXISTS daily_coa_summary (
  date TEXT NOT NULL,
  fy TEXT NOT NULL,
  book_code TEXT NOT NULL,
  coa_id INTEGER NOT NULL DEFAULT 0,
  tx_count INTEGER NOT NULL DEFAULT 0,
  total_debit NUMERIC(15,2) NOT NULL DEFAULT 0,
  total_credit NUMERIC(15,2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (date, fy, book_code, coa_id)
);
CREATE INDEX IF NOT EXISTS idx_dcs_date_fy ON daily_coa_summary(date DESC, fy);
CREATE INDEX IF NOT EXISTS idx_dcs_fy_book_coa ON daily_coa_summary(fy, book_code, coa_id);


-- ==============================================================================
-- MODULE 10: POSTGRESQL AUTO-SYNC TRIGGERS (ZERO EXTRA WRITES ON `balances`/`no`)
-- ==============================================================================

-- 10.1 Shared Trigger Function for Main Books + Income -> ledger_meta_stats + daily_coa_summary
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
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, updated_at)
    VALUES (v_table, NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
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

DROP TRIGGER IF EXISTS trg_bank_stats ON bank;
CREATE TRIGGER trg_bank_stats AFTER INSERT OR UPDATE OR DELETE ON bank
FOR EACH ROW EXECUTE FUNCTION fn_sync_main_ledger_stats('BANK');

DROP TRIGGER IF EXISTS trg_cash_stats ON cash;
CREATE TRIGGER trg_cash_stats AFTER INSERT OR UPDATE OR DELETE ON cash
FOR EACH ROW EXECUTE FUNCTION fn_sync_main_ledger_stats('CASH');

DROP TRIGGER IF EXISTS trg_office_stats ON office;
CREATE TRIGGER trg_office_stats AFTER INSERT OR UPDATE OR DELETE ON office
FOR EACH ROW EXECUTE FUNCTION fn_sync_main_ledger_stats('OFFICE');

DROP TRIGGER IF EXISTS trg_kitchen_stats ON kitchen;
CREATE TRIGGER trg_kitchen_stats AFTER INSERT OR UPDATE OR DELETE ON kitchen
FOR EACH ROW EXECUTE FUNCTION fn_sync_main_ledger_stats('KITCHEN');

DROP TRIGGER IF EXISTS trg_payroll_stats ON payroll;
CREATE TRIGGER trg_payroll_stats AFTER INSERT OR UPDATE OR DELETE ON payroll
FOR EACH ROW EXECUTE FUNCTION fn_sync_main_ledger_stats('PAYROLL');

DROP TRIGGER IF EXISTS trg_income_stats ON income;
CREATE TRIGGER trg_income_stats AFTER INSERT OR UPDATE OR DELETE ON income
FOR EACH ROW EXECUTE FUNCTION fn_sync_main_ledger_stats('INCOME');


-- 10.2 Shared Trigger Function for Cashier 5 Books -> ledger_meta_stats ONLY
CREATE OR REPLACE FUNCTION fn_sync_cashier_meta_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_table TEXT := TG_TABLE_NAME;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.fy IS NOT DISTINCT FROM NEW.fy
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
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, updated_at)
    VALUES (v_table, NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      updated_at = NOW();
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_ca_bank_stats ON ca_bank;
CREATE TRIGGER trg_ca_bank_stats AFTER INSERT OR UPDATE OR DELETE ON ca_bank
FOR EACH ROW EXECUTE FUNCTION fn_sync_cashier_meta_stats();

DROP TRIGGER IF EXISTS trg_ca_cash_stats ON ca_cash;
CREATE TRIGGER trg_ca_cash_stats AFTER INSERT OR UPDATE OR DELETE ON ca_cash
FOR EACH ROW EXECUTE FUNCTION fn_sync_cashier_meta_stats();

DROP TRIGGER IF EXISTS trg_ca_office_stats ON ca_office;
CREATE TRIGGER trg_ca_office_stats AFTER INSERT OR UPDATE OR DELETE ON ca_office
FOR EACH ROW EXECUTE FUNCTION fn_sync_cashier_meta_stats();

DROP TRIGGER IF EXISTS trg_ca_kitchen_stats ON ca_kitchen;
CREATE TRIGGER trg_ca_kitchen_stats AFTER INSERT OR UPDATE OR DELETE ON ca_kitchen
FOR EACH ROW EXECUTE FUNCTION fn_sync_cashier_meta_stats();

DROP TRIGGER IF EXISTS trg_ca_payroll_stats ON ca_payroll;
CREATE TRIGGER trg_ca_payroll_stats AFTER INSERT OR UPDATE OR DELETE ON ca_payroll
FOR EACH ROW EXECUTE FUNCTION fn_sync_cashier_meta_stats();


-- 10.3 Student Money -> student_wallet_balances + ledger_meta_stats
CREATE OR REPLACE FUNCTION fn_sync_student_money_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.fy IS NOT DISTINCT FROM NEW.fy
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
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, updated_at)
    VALUES (
      'student_money', NEW.fy, 1,
      CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.debit, 0) ELSE 0 END,
      CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.credit, 0) ELSE 0 END,
      NOW()
    )
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.debit, 0) ELSE 0 END, 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + CASE WHEN COALESCE(NEW.student_id, 0) > 0 THEN COALESCE(NEW.credit, 0) ELSE 0 END, 2),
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

DROP TRIGGER IF EXISTS trg_student_money_stats ON student_money;
CREATE TRIGGER trg_student_money_stats AFTER INSERT OR UPDATE OR DELETE ON student_money
FOR EACH ROW EXECUTE FUNCTION fn_sync_student_money_stats();


-- 10.4 PM Cashier Book -> ledger_meta_stats (Aggregate + Per-Cashier)
CREATE OR REPLACE FUNCTION fn_sync_pm_cashier_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.fy IS NOT DISTINCT FROM NEW.fy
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
    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, updated_at)
    VALUES ('pm_cashier_book', NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      updated_at = NOW();

    INSERT INTO ledger_meta_stats (table_name, fy, total_rows, total_debit, total_credit, updated_at)
    VALUES ('pm_cashier_book:' || COALESCE(NEW.responsibility_person, ''), NEW.fy, 1, COALESCE(NEW.debit, 0), COALESCE(NEW.credit, 0), NOW())
    ON CONFLICT (table_name, fy) DO UPDATE SET
      total_rows = ledger_meta_stats.total_rows + 1,
      total_debit = ROUND(ledger_meta_stats.total_debit + COALESCE(NEW.debit, 0), 2),
      total_credit = ROUND(ledger_meta_stats.total_credit + COALESCE(NEW.credit, 0), 2),
      updated_at = NOW();
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_pm_cashier_stats ON pm_cashier_book;
CREATE TRIGGER trg_pm_cashier_stats AFTER INSERT OR UPDATE OR DELETE ON pm_cashier_book
FOR EACH ROW EXECUTE FUNCTION fn_sync_pm_cashier_stats();


-- ==============================================================================
-- MODULE 11: STRICT ROW LEVEL SECURITY (RLS) & SCHEDULED LOG PURGE
-- Blocks all direct public/anon PostgREST access; only Edge Function accesses DB.
-- ==============================================================================

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users', 'login_attempts', 'audit_logs', 'coa_accounts',
    'bank', 'cash', 'office', 'kitchen', 'payroll',
    'ca_bank', 'ca_cash', 'ca_office', 'ca_kitchen', 'ca_payroll',
    'student', 'income', 'promotion', 'uniform_ledger',
    'staff_fulltime', 'staff_parttime', 'salary_grade_matrix',
    'student_money', 'pm_cashier_book', 'student_wallet_balances',
    'pos_cash_book', 'pos_items_master', 'pos_suppliers', 'pos_purchases',
    'pos_sales_orders', 'canteen_book', 'canteen_settlements', 'canteen_day_closures',
    'pos_waste_records', 'pos_surplus_records', 'pos_settings',
    'ledger_meta_stats', 'daily_coa_summary'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- Schedule daily 180-day audit_logs purge at 00:00 UTC if pg_cron is active
DO $cron_block$
BEGIN
  PERFORM cron.schedule(
    'purge-old-audit-logs',
    '0 0 * * *',
    $$DELETE FROM public.audit_logs WHERE created_at < NOW() - INTERVAL '180 days';$$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron schedule skipped (can be enabled later in Supabase Dashboard -> Extensions).';
END $cron_block$;
