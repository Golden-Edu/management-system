// @ts-nocheck
/**
 * GOLDEN ERP SYSTEM - CENTRAL REPORTS BARREL RE-EXPORTER (V2.4 PRO)
 * File: supabase/functions/api/modules/reports.ts
 */

export {
  getDashboardData,
  getFinancialReportData,
  getIncomeReportData,
  getExpenseReportData,
  getCashFlowReportData
} from "./reports-dashboard.ts";

export {
  getIncomeDetailReportData,
  getMonthlyIncomeReportData,
  getStudentReportDetails,
  getHrSalaryReportData,
  getFundReportData,
  getIncomeStudentReportData
} from "./reports-matrix.ts";
