/**
 * ==============================================================================
 * GOLDEN ERP SYSTEM - GLOBAL CONFIGURATION & SCHEMA CONSTANTS (V2.0)
 * File: js/core/config.js (Location: frontend/js/core/config.js)
 *
 * 💡 Features:
 *   1. Dynamic Environment API URL Detection (Localhost, Dev Workers, Production)
 *   2. Quota-Shield Defaults (`DEFAULT_PAGE_SIZE: 20`, Cache TTLs, 100k PBKDF2)
 *   3. Schema V2.0 Table Definitions (`sub_category`, `account_code`, `account_type`, `coa_accounts`)
 *   4. Book-Scope Mapping for Dynamic Chart of Accounts (`coa_accounts`)
 *   5. Non-Accounting Master Dropdown Lists (Grades, Education, Staff Positions) + Offline Fallbacks
 * ==============================================================================
 */

window.BOOK_MAP = {
  // Main Master Books
  "Bank Book": "bank",
  "Main Bank Book": "bank",
  "Cash Book": "cash",
  "Main Cash Book": "cash",
  "Office Exp Book": "office",
  "Kitchen Exp Book": "kitchen",
  "HR Payroll Exp Book": "payroll",
  "Office Book": "office",
  "Kitchen Book": "kitchen",
  "Salary Book": "payroll",
  "Student Money Book": "studentMoney",
  "Student Money": "studentMoney",
  "studentMoney": "studentMoney",
  "student-money": "studentMoney",
  "bank": "bank",
  "cash": "cash",
  "kitchen": "kitchen",
  "office": "office",
  "payroll": "payroll",
  "hr": "payroll",

  // Cashier Sub-Ledger Books
  "CABank": "caBank",
  "CACash": "caCash",
  "CAOffice": "caOffice",
  "CAKitchen": "caKitchen",
  "CAPayroll": "caPayroll",
  "caBank": "caBank",
  "caCash": "caCash",
  "caOffice": "caOffice",
  "caKitchen": "caKitchen",
  "caPayroll": "caPayroll",
  "cashier": "caCash"
};

window.MAGIC_NUMBERS = {
  DEFAULT_PAGE_SIZE: 20,
  EXPORT_CHUNK_SIZE: 5000,
  TRANSACTION_LOCK_DAYS: 7,
  FRIDAY_ADMIN_WINDOW_DAYS: 30,
  SESSION_EXPIRY_HOURS: 8,
  DASHBOARD_CACHE_TTL_SECONDS: 180,
  COA_CACHE_TTL_SECONDS: 600,
  PROMO_CACHE_TTL_SECONDS: 600,
  PASSWORD_HASH_ITERATIONS: 100000,
  LOCK_TIMEOUT_MS: 15000
};

// Dynamic COA Metadata Constants (V2.0)
window.COA_ACCOUNT_TYPES = ['REVENUE', 'EXPENSE', 'ASSET', 'LIABILITY', 'EQUITY', 'TRANSFER'];

window.COA_BOOK_SCOPE_MAP = {
  bank: 'BANK',
  cash: 'CASH',
  office: 'OFFICE',
  kitchen: 'KITCHEN',
  payroll: 'PAYROLL',
  hr: 'PAYROLL',
  income: 'INCOME',
  CABank: 'CA_BANK',
  CACash: 'CA_CASH',
  CAOffice: 'CA_OFFICE',
  CAKitchen: 'CA_KITCHEN',
  CAPayroll: 'CA_PAYROLL'
};

// Backend = Supabase Edge Function "api" (project ref: pikdntdxrewyuxamcjky)
const SUPABASE_API_URL = 'https://<YOUR-NEW-PROJECT-REF>.supabase.co/functions/v1/api';

function getApiUrl() {
  const hostname = window.location.hostname;

  // Local development: allow overriding with localStorage.setItem('dev_api_url', '...')
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return localStorage.getItem('dev_api_url') || SUPABASE_API_URL;
  }

  // Production (and every deployed hostname) always uses Supabase.
  return SUPABASE_API_URL;
}

// Remove stale overrides left over from the old Cloudflare Worker backend
try { localStorage.removeItem('prod_api_url'); } catch (e) { }

window.CONFIG = {
  API_URL: getApiUrl(),
  API_BASE_URL: getApiUrl(),
  STORAGE_KEY_TOKEN: "golden_auth_token",
  STORAGE_KEY_USER: "golden_user_name",
  STORAGE_KEY_ROLE: "golden_user_role",

  TITLE_MAP: {
    'dashboard': 'Home Dashboard',
    'bank': 'Main Bank Book',
    'cash': 'Main Cash Book',
    'income': 'Main Income Book',
    'office': 'Office Exp Book',
    'kitchen': 'Kitchen Exp Book',
    'payroll': 'HR Payroll Exp Book',
    'hr': 'HR Payroll Exp Book',
    'cashier': 'Cashier Cash Book',
    'staff': 'Staff Lists',
    'fulltime': 'Full Time Staff List (FID)',
    'parttime': 'Part Time Staff List (PID)',
    'student': 'Student Directory List',
    'student-money': 'Student Money Ledger & Wallet',
    'uniform': 'Uniform Inventory Ledger',
    'promotion': 'Promotion Fee Rate Matrix',
    'report-financial': 'Financial Statement Report',
    'report-in-detail': 'Income Detail Report (InDetail)',
    'report-in-rep': 'Monthly Income Report (InRep)',
    'report-staff-fund': 'Staff Bonus & Fund Report',
    'report-student': 'Student Demographics Report',
    'settings': 'System Settings & Controls',
    'coa': 'Chart of Accounts (COA)'
  },

  sheets: {
    bank: {
      bookName: "Main Bank Book", prefix: "BNK", sheetName: "bank",
      requiredHeaders: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    cash: {
      bookName: "Main Cash Book", prefix: "CAH", sheetName: "cash",
      requiredHeaders: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    kitchen: {
      bookName: "Kitchen Exp Book", prefix: "KIT", sheetName: "kitchen",
      requiredHeaders: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    office: {
      bookName: "Office Exp Book", prefix: "OFF", sheetName: "office",
      requiredHeaders: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "UNIT", "UNIT PRICE", "METHOD", "DEBIT", "CREDIT", "BALANCES", "LIABILITIES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    payroll: {
      bookName: "HR Payroll Exp Book", prefix: "SAL", sheetName: "payroll",
      requiredHeaders: ["NO", "DATE", "CATEGORY", "SUB CATEGORY", "STAFF ID", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "UNPAID BONUS", "UNPAID FUND", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },

    // Cashier Sub-Ledger Sheets
    caBank: {
      bookName: "Cashier Bank Book", prefix: "CAB", sheetName: "ca_bank",
      requiredHeaders: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    caCash: {
      bookName: "Cashier Cash Book", prefix: "CAC", sheetName: "ca_cash",
      requiredHeaders: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    caOffice: {
      bookName: "Cashier Office Book", prefix: "CAO", sheetName: "ca_office",
      requiredHeaders: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    caKitchen: {
      bookName: "Cashier Kitchen Book", prefix: "CAK", sheetName: "ca_kitchen",
      requiredHeaders: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    caPayroll: {
      bookName: "Cashier Payroll Book", prefix: "CAP", sheetName: "ca_payroll",
      requiredHeaders: ["NO", "DATE", "RESPONSIBILITY PERSON", "CATEGORY", "SUB CATEGORY", "DESCRIPTION", "METHOD", "DEBIT", "CREDIT", "BALANCES", "TRANSFER", "VR NO", "MY", "FY", "BOOK NAME", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },

    // Directory, Income & COA Masters
    income: {
      bookName: "Main Income Book", prefix: "INC", sheetName: "income",
      requiredHeaders: ["NO", "EFFECT DATE", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "CATEGORY", "SUB CATEGORY", "METHOD", "DEBIT", "CREDIT", "AUT AMOUNT", "PROMO", "MY", "VR NO", "REMARK", "ACCOUNT CODE", "ACCOUNT TYPE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    student: {
      bookName: "Student List", prefix: "STU", sheetName: "student",
      requiredHeaders: ["NO", "STU STATUS", "DATE", "FY", "ID", "FYID", "NAME", "GENDER", "CLASS", "CATEGORY", "PROMO", "STATUS", "TRANSFER DATE", "NFC TAG ID", "PARENTS NAME", "PHONE NO", "ADDRESS", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    studentMoney: {
      bookName: "Student Money Ledger", prefix: "STM", sheetName: "student_money",
      requiredHeaders: ["NO", "DATE", "FY", "ID", "FYID", "FYID NAME", "CLASS", "METHOD", "DEBIT", "CREDIT", "BALANCES", "REMARK", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    promotion: {
      bookName: "Promotion Fee Rate Matrix", prefix: "PRO", sheetName: "promotion",
      requiredHeaders: ["NO", "FY", "CLASS", "CATEGORY", "Registration", "Original price", "Pro A", "Pro B", "Pro C", "Pro D", "Pro E", "Half scholar", "Full scholar", "Remark", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    uniformLedger: {
      bookName: "Uniform Inventory Ledger", prefix: "UNI", sheetName: "uniform_ledger",
      requiredHeaders: ["NO", "PRODUCT ID", "PRODUCT NAME", "TYPE", "SIZE", "OPENING STOCK", "UNIT PRICE", "TOTAL AMOUNT", "SELLING PRICE", "PROFIT AMOUNT", "SELLING UNIT", "CURRENT QTY", "TOTAL STOCK VALUE", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    staffFullTime: {
      bookName: "Full Time Staff List", prefix: "FID", sheetName: "staff_fulltime",
      requiredHeaders: ["NO", "JOIN DATE", "CATEGORY", "STAFF ID", "NAME", "STAFF IDNAME", "EDUCATION", "POSITION", "SALARY GRADE", "WORKING DAYS", "BASIC AMT", "EXTRA AMT", "TOTAL SALARY", "BONUS", "FUND", "TOTAL NET AMT", "RESIGNED DATE", "STATUS", "GENDER", "NRC NO", "BANK ACCOUNT", "PHONE NO", "EMAIL", "FUND DATE", "UNPAID BONUS", "UNPAID FUND", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    staffPartTime: {
      bookName: "Part Time Staff List", prefix: "PID", sheetName: "staff_parttime",
      requiredHeaders: ["NO", "JOIN DATE", "CATEGORY", "STAFF ID", "NAME", "STAFF IDNAME", "EDUCATION", "POSITION", "TOTAL SALARY", "TOTAL NET AMT", "RESIGNED DATE", "STATUS", "GENDER", "NRC NO", "BANK ACCOUNT", "PHONE NO", "EMAIL", "CREATED BY", "CREATED AT", "UNIQUEID"]
    },
    salaryGradeMatrix: {
      bookName: "Salary Grade Matrix", prefix: "GRD", sheetName: "salary_grade_matrix",
      requiredHeaders: ["ID", "GRADE A", "GRADE B", "GRADE C", "GRADE D", "GRADE E", "GRADE F", "GRADE G", "GRADE H", "GRADE I", "GRADE J", "GRADE K", "GRADE L", "BONUS RATE", "FUND RATE", "UPDATED AT"]
    },
    coaAccounts: {
      bookName: "Chart of Accounts", prefix: "COA", sheetName: "coa_accounts",
      requiredHeaders: ["ID", "ACCOUNT CODE", "ACCOUNT TYPE", "CATEGORY", "SUB CATEGORY", "BOOK SCOPE", "REPORT GROUP", "IS PL IMPACT", "IS SYSTEM LOCKED", "IS ACTIVE", "CREATED BY", "CREATED AT"]
    },
    fundReport: {
      bookName: "Staff Fund Report", prefix: "FND", sheetName: "fundreport",
      requiredHeaders: ["NO", "FUND DATE", "STAFF ID", "NAME", "BONUS BALANCE", "FUND BALANCE", "TOTAL BALANCES", "STATUS"]
    }
  }
};

window.CONFIG.books = window.CONFIG.sheets;
window.APP_CONFIG = window.CONFIG;
var CONFIG = window.CONFIG;
var APP_CONFIG = window.APP_CONFIG;

// Non-Accounting Master Dropdowns + Offline Fallback Lists for COA-Driven Books
window.DROPDOWNS = {
  bankBook: {
    category: ["Opening", "Transfer", "Bank Loan", "Bank Fees", "Other Income", "Student Income", "Uniform Profit", "Closing"],
    method: ["Bank", "Cash"],
    transfer: ["Main Cash Book", "Office Exp Book", "Kitchen Exp Book", "HR Payroll Exp Book"]
  },
  cashBook: {
    category: ["Opening", "Transfer", "Cash Loan", "Other Income", "Student Income", "Uniform Profit", "Closing"],
    method: ["Cash", "Bank"],
    transfer: ["Main Bank Book", "Office Exp Book", "Kitchen Exp Book", "HR Payroll Exp Book"]
  },
  officeExpBook: {
    category: ["Adv / Ref", "Liabilities", "Admin Exp", "Vehicle Related Exp", "Assets Materials", "Donation & Social", "HR Staff Benefit", "Construction", "Student Refund", "Drawing Account 1", "Drawing Account 2", "Adv Capital Snack Shop", "Ferry Payment", "Advance Uniform", "Opening", "Income", "Closing", "Transfer"],
    method: ["Cash", "Bank"],
    transfer: ["Main Bank Book", "Main Cash Book"]
  },
  kitchenExpBook: {
    category: ["Rice & Oil", "Fish & Meat", "Vegetables", "Others", "Home 1 Exp", "Home 2 Exp", "Liabilities", "Income", "Opening", "Closing", "Transfer"],
    method: ["Cash", "Bank"],
    transfer: ["Main Bank Book", "Main Cash Book"]
  },
  hrPayrollExpBook: {
    category: ["Full Time Salary", "Part Time Salary", "Full Time Bonus", "Full Time Fund", "Bank Interest", "Other", "Opening", "Closing", "Transfer"],
    method: ["Cash", "Bank"],
    transfer: ["Main Bank Book", "Main Cash Book"]
  },

  // Cashier Sub-Ledger Fallbacks
  caBankBook: {
    category: ["Opening", "Transfer", "Bank Loan", "Bank Fees", "Other Income", "Income", "Uniform Profit", "Closing"],
    method: ["Bank", "Cash"],
    transfer: ["CACash", "CAOffice", "CAKitchen", "CAPayroll"]
  },
  caCashBook: {
    category: ["Opening", "Transfer", "Cash Loan", "Other Income", "Income", "Uniform Profit", "Closing"],
    method: ["Cash", "Bank"],
    transfer: ["CABank", "CAOffice", "CAKitchen", "CAPayroll"]
  },
  caOfficeBook: {
    category: ["Adv / Ref", "Liabilities", "Admin Exp", "Vehicle Related Exp", "Assets Materials", "Donation & Social", "HR Staff Benefit", "Construction", "Student Refund", "Drawing Account 1", "Drawing Account 2", "Adv Capital Snack Shop", "Ferry Payment", "Advance Uniform", "Opening", "Income", "Closing", "Transfer"],
    method: ["Cash", "Bank"],
    transfer: ["CABank", "CACash"]
  },
  caKitchenBook: {
    category: ["Rice & Oil", "Fish & Meat", "Vegetables", "Others", "Home 1 Exp", "Home 2 Exp", "Opening", "Closing", "Transfer"],
    method: ["Cash", "Bank"],
    transfer: ["CABank", "CACash"]
  },
  caPayrollBook: {
    category: ["Full Time Salary", "Part Time Salary", "Full Time Bonus", "Full Time Fund", "Opening", "Closing", "Bank Interest", "Other", "Transfer"],
    method: ["Cash", "Bank"],
    transfer: ["CABank", "CACash"]
  },

  // Directory Masters (Non-COA Static Lists)
  student: {
    class: ["Non", "Pre School", "KG Student", "Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9", "Grade 10", "Grade 11", "Grade 12"],
    category: ["Boarder", "Semi Boarder", "Day Student"],
    promo: ["Original price", "Pro A", "Pro B", "Pro C", "Pro D", "Pro E", "Half scholar", "Full scholar"]
  },
  studentMoney: {
    method: ["Cash", "Bank"]
  },
  incomeBook: {
    category: ["Boarder", "Semi Boarder", "Day Student", "Others"],
    subCategory: ["Registration", "Services", "Ferry", "Night Study Fees", "Others"],
    accountName: ["Registration", "Services", "Ferry", "Night Study Fees", "Others"],
    method: ["Cash", "Bank"]
  },
  staffCommon: {
    education: ["Non", "Phd", "Master", "Degree", "High Graduate", "Middle", "Primary", "High School"],
    fullTimePositions: ["Non", "Admin", "Teacher", "Finance", "Computer", "Log & Support", "Assistant Teacher", "Office", "Chef", "Assistant Chef", "Home Chef", "General"],
    partTimePositions: ["Non", "သင်ကြားရေး", "အခြား နည်းပြဆရာ", "Zumba Instructor", "တိုက်ကွမ်ဒိုနည်းပြ", "ဓမ္မစကူးလ်နည်းပြ", "ပန်းချီဆရာ", "အားကစားနည်းပြ", "အလုပ်သင်"],
    salaryGrades: ["Non", "Grade A", "Grade B", "Grade C", "Grade D", "Grade E", "Grade F", "Grade G", "Grade H", "Grade I", "Grade J", "Grade K", "Grade L"]
  }
};

var DROPDOWNS = window.DROPDOWNS;
